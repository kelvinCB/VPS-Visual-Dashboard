// Minecraft service status and control
const express = require('express');
const si = require('systeminformation');
const { requireApiTokenIfConfigured } = require('../lib/api-token');
const {
    DEFAULT_MC_PORT,
    getMinecraftListenHost,
    sleep,
    isPortListening,
    tailFile,
    runCommandDetached,
    getPidListeningOnPort,
    detectMinecraftProcess
} = require('../lib/minecraft');
const { clearProcessListCache } = require('../lib/process-list');

const router = express.Router();

// API: Minecraft status
router.get('/api/services/minecraft/status', async (req, res) => {
    try {
        const processes = await si.processes();
        const port = Number(process.env.MC_PORT || DEFAULT_MC_PORT);
        const host = getMinecraftListenHost();
        const listening = await isPortListening(port, host);
        const proc = detectMinecraftProcess(processes.list);

        // Avoid false-positives: a port listener alone is not enough to claim "running".
        const running = Boolean(listening && proc.matched);

        // If we are listening but couldn't identify the process, try to resolve the PID via the socket owner.
        const listeningPid = listening && !proc.matched ? await getPidListeningOnPort(port) : null;

        res.json({
            success: true,
            running,
            listening,
            host,
            port,
            pid: proc.pid || listeningPid || null,
            processMatched: proc.matched,
            reasons: {
                running: running ? 'listening+process-match' : (!listening && proc.matched ? 'process-match-but-not-listening' : (listening ? 'listening-without-process-match' : 'not-listening')),
                process: proc.reason
            },
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting Minecraft status:', error);
        res.status(500).json({ error: 'Failed to get Minecraft status' });
    }
});

// API: Start Minecraft Server (with verification)
router.post('/api/services/minecraft/start', requireApiTokenIfConfigured, async (req, res) => {
    const startCommand = process.env.MC_START_COMMAND || 'echo "MC_START_COMMAND not configured" >> /tmp/mc_start_log.txt';
    const port = Number(process.env.MC_PORT || DEFAULT_MC_PORT);
    const host = getMinecraftListenHost();
    const logPath = process.env.MC_LOG_PATH || '/home/beto/minecraft_n/server-start.log';

    try {
        // If already running, do nothing.
        const processes = await si.processes();
        const listening = await isPortListening(port, host);
        const proc = detectMinecraftProcess(processes.list);

        if (listening && proc.matched) {
            return res.json({
                success: true,
                message: `Minecraft already running (host ${host} port ${port} listening + process matched)`,
                running: true,
                listening,
                processMatched: true,
                pid: proc.pid
            });
        }

        console.log(`Starting Minecraft with command: ${startCommand}`);
        await runCommandDetached(startCommand);
        clearProcessListCache();

        // Verify startup (don't lie)
        const maxWaitMs = Number(
            process.env.MC_START_VERIFY_TIMEOUT_MS ?? (process.env.NODE_ENV === 'test' ? 0 : 15000)
        );

        if (maxWaitMs > 0) {
            const intervalMs = 1000;
            const startedAt = Date.now();
            while ((Date.now() - startedAt) < maxWaitMs) {
                const nowListening = await isPortListening(port, host);
                if (nowListening) {
                    const nowProcs = await si.processes();
                    const nowProc = detectMinecraftProcess(nowProcs.list);
                    if (nowProc.matched) {
                        return res.json({
                            success: true,
                            message: `Minecraft started (host ${host} port ${port} listening + process matched)`,
                            running: true,
                            listening: true,
                            processMatched: true,
                            pid: nowProc.pid
                        });
                    }
                }
                await sleep(intervalMs);

            }

            const tail = tailFile(logPath, 120);
            const lastProcs = await si.processes().catch(() => ({ list: [] }));
            const lastProc = detectMinecraftProcess(lastProcs.list);

            return res.status(500).json({
                error: `Minecraft did not start (host ${host} port ${port} listening + process match) after ${maxWaitMs}ms`,
                host,
                port,
                listening: false,
                processMatched: lastProc.matched,
                pid: lastProc.pid,
                reasons: { process: lastProc.reason },
                logTail: tail
            });
        }

        return res.json({ success: true, message: 'Minecraft start command executed' });
    } catch (error) {
        console.error('Error starting Minecraft:', error);
        const tail = tailFile(process.env.MC_LOG_PATH || '/home/beto/minecraft_n/server-start.log', 120);
        res.status(500).json({ error: `Failed to start Minecraft: ${error.message}`, logTail: tail });
    }
});

// API: Restart Minecraft Server
router.post('/api/services/minecraft/restart', requireApiTokenIfConfigured, async (req, res) => {
    try {
        // 1. Find and kill
        const processes = await si.processes();
        const mcProcs = processes.list.filter(p =>
            (p.name.includes('java') && (p.command || '').includes('minecraft')) ||
            p.name.includes('minecraft')
        );

        for (const proc of mcProcs) {
            try {
                process.kill(proc.pid, 'SIGKILL');
            } catch (e) { /* ignore */ }
        }

        clearProcessListCache();

        // 2. Wait and Start
        setTimeout(async () => {
            const startCommand = process.env.MC_START_COMMAND || 'echo "MC_START_COMMAND not configured"';
            await runCommandDetached(startCommand).catch(err => console.error('Restart-Start error:', err));
        }, 2000);

        res.json({ success: true, message: 'Minecraft restart sequence initiated' });
    } catch (error) {
        console.error('Error restarting Minecraft:', error);
        res.status(500).json({ error: 'Failed to restart Minecraft' });
    }
});

module.exports = router;
