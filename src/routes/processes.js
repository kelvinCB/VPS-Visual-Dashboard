// Process list and process control
const express = require('express');
const si = require('systeminformation');
const { requireApiTokenIfConfigured } = require('../lib/api-token');
const { formatBytes, getUsedMemoryBytes } = require('../lib/format');
const { isKillPidAllowed } = require('../lib/kill-allowlist');
const { DEFAULT_MC_PORT, getPidListeningOnPort } = require('../lib/minecraft');
const { getCachedProcessList, clearProcessListCache } = require('../lib/process-list');

const router = express.Router();

// API: Get top processes by memory usage
router.get('/api/processes', async (req, res) => {
    try {
        const [processes, mem] = await Promise.all([
            getCachedProcessList(),
            si.mem()
        ]);

        // Sort by memory usage and take top 15
        const topProcesses = processes.list
            .filter(proc => proc.mem > 0)
            .sort((a, b) => b.mem - a.mem)
            .slice(0, 15)
            .map(proc => ({
                name: proc.name,
                pid: proc.pid,
                // Resident memory (RAM actually occupied); systeminformation reports it in KB.
                memoryBytes: (proc.memRss || 0) * 1024,
                memoryFormatted: formatBytes((proc.memRss || 0) * 1024),
                memoryPercent: Math.round(proc.mem * 100) / 100,
                cpu: Math.round(proc.cpu * 10) / 10,
                command: proc.command ? proc.command.substring(0, 50) : proc.name
            }));

        // Memory breakdown categories
        const memoryBreakdown = {
            total: formatBytes(mem.total),
            totalBytes: mem.total,
            used: formatBytes(getUsedMemoryBytes(mem)),
            usedBytes: getUsedMemoryBytes(mem),
            free: formatBytes(mem.free),
            freeBytes: mem.free,
            active: formatBytes(mem.active),
            activeBytes: mem.active,
            available: formatBytes(mem.available),
            availableBytes: mem.available,
            buffers: formatBytes(mem.buffers || 0),
            buffersBytes: mem.buffers || 0,
            cached: formatBytes(mem.cached || 0),
            cachedBytes: mem.cached || 0,
            swapTotal: formatBytes(mem.swaptotal || 0),
            swapUsed: formatBytes(mem.swapused || 0),
            swapFree: formatBytes(mem.swapfree || 0)
        };

        // Check if Minecraft is running and get its PID (heuristics + port fallback)
        const mcProc = processes.list.find(p =>
            p.name.includes('java') && (p.command || '').includes('minecraft') ||
            p.name.includes('minecraft')
        );

        const port = Number(process.env.MC_PORT || DEFAULT_MC_PORT);
        // The port lookup runs external commands, so only do it when the process list has no match.
        const listeningPid = mcProc ? null : await getPidListeningOnPort(port);
        const minecraftPid = mcProc?.pid || listeningPid || null;

        res.json({
            breakdown: memoryBreakdown,
            processes: topProcesses,
            isMinecraftRunning: Boolean(mcProc) || Boolean(listeningPid),
            minecraftPid, // EXPOSE PID HERE
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting processes:', error);
        res.status(500).json({ error: 'Failed to get process information' });
    }
});

// API: Kill process by PID
router.post('/api/processes/:pid/kill', requireApiTokenIfConfigured, async (req, res) => {
    const pid = parseInt(req.params.pid);

    // Block invalid, 0, or negative PIDs (which target process groups)
    if (!pid || pid <= 0) {
        return res.status(400).json({ error: 'Invalid PID' });
    }

    try {
        const allow = await isKillPidAllowed(pid);
        if (!allow.allowed) {
            return res.status(403).json({ error: 'PID not allowed', pid });
        }

        process.kill(pid, 'SIGTERM');
        clearProcessListCache();
        res.json({ success: true, message: `Process ${pid} termination signal sent` });
    } catch (error) {
        console.error(`Error killing process ${pid}:`, error);
        res.status(500).json({ error: `Failed to kill process: ${error.message}` });
    }
});

module.exports = router;
