const fs = require('fs');
const cp = require('child_process');
const net = require('net');

// ===== Process helpers (Minecraft)
const DEFAULT_MC_PORT = Number(process.env.MC_PORT || 25565);

function getMinecraftListenHost() {
    // Default remains loopback-only for safety.
    // Override when the Minecraft server is bound to a different interface.
    return process.env.MC_LISTEN_HOST || process.env.MC_BIND_HOST || '127.0.0.1';
}

function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
}

async function isPortListening(port = DEFAULT_MC_PORT, host, SocketCtor = net.Socket) {
    const resolvedHost = host || getMinecraftListenHost();

    // Portable check: attempt a TCP connection.
    // Note: this only confirms a listener is accepting connections on that host/port.
    return await new Promise((resolve) => {
        const socket = new SocketCtor();
        const timeoutMs = 350;

        const done = (ok) => {
            try { socket.destroy(); } catch { /* ignore */ }
            resolve(ok);
        };

        socket.setTimeout(timeoutMs);
        socket.once('connect', () => done(true));
        socket.once('timeout', () => done(false));
        socket.once('error', () => done(false));

        try {
            socket.connect(port, resolvedHost);
        } catch {
            done(false);
        }
    });
}

function tailFile(filePath, lines = 120) {
    try {
        if (!filePath) return null;
        if (!fs.existsSync(filePath)) return null;
        const out = cp.execFileSync('sh', ['-lc', `tail -n ${Number(lines)} ${JSON.stringify(filePath)}`], {
            encoding: 'utf8'
        });
        return out;
    } catch {
        return null;
    }
}

// Helper to run shell command (detached/spawn). IMPORTANT:
// - A detached process can still fail shortly after start.
// - For services like Minecraft, you should verify it actually started (e.g. port listening).
const runCommandDetached = (command) => {
    return new Promise((resolve, reject) => {
        const child = cp.spawn('sh', ['-c', command], {
            detached: true,
            stdio: 'ignore'
        });

        child.on('error', (err) => {
            console.error(`Spawn error: ${err}`);
            reject(err);
        });

        // Monitor for immediate failure (e.g., command not found, syntax error).
        // If it survives for a moment, we assume it started successfully as a background service.
        const STARTUP_CHECK_MS = 750;

        const timeoutId = setTimeout(() => {
            child.unref();
            resolve('Command started in background');
        }, STARTUP_CHECK_MS);

        child.on('exit', (code) => {
            clearTimeout(timeoutId);
            if (code !== 0) {
                reject(new Error(`Command failed immediately with exit code ${code}`));
            } else {
                resolve('Command completed successfully');
            }
        });
    });
};

function isMinecraftProcess(p) {
    const name = (p?.name || '').toLowerCase();
    const cmd = (p?.command || '').toLowerCase();

    return (
        (name.includes('java') && cmd.includes('minecraft')) ||
        name.includes('minecraft') ||
        cmd.includes('/home/beto/minecraft_n')
    );
}

async function getPidListeningOnPort(port) {
    const p = Number(port);
    if (!Number.isInteger(p) || p <= 0) return null;

    // Prefer lsof if available.
    // Example: lsof -nP -iTCP:25565 -sTCP:LISTEN -t
    const lsofCmd = `lsof -nP -iTCP:${p} -sTCP:LISTEN -t`;

    const execCmd = (cmd) => new Promise((resolve, reject) => {
        cp.exec(cmd, { timeout: 2000 }, (err, stdout) => {
            if (err) return reject(err);
            resolve(String(stdout || '').trim());
        });
    });

    try {
        const out = await execCmd(lsofCmd);
        const first = String(out).split(/s+/).filter(Boolean)[0];
        const pid = Number(first);
        if (Number.isInteger(pid) && pid > 0) return pid;
    } catch {
        // fall through
    }

    // Fallback: ss (Linux)
    // Example line contains: users:(("java",pid=1234,fd=...))
    const ssCmd = `ss -ltnp '( sport = :${p} )'`;
    try {
        const out = await execCmd(ssCmd);
        const m = String(out).match(/pid=(d+)/);
        if (m) {
            const pid = Number(m[1]);
            if (Number.isInteger(pid) && pid > 0) return pid;
        }
    } catch {
        // ignore
    }

    return null;
}

function parseMinecraftProcessMatchers(raw) {
    // Optional override for Minecraft detection used by status/start verification.
    // Format: comma-separated substrings.
    // Example: MC_PROCESS_MATCH="java,minecraft,forge"
    if (!raw) return [];
    return String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

function detectMinecraftProcess(processList = []) {
    const matchers = parseMinecraftProcessMatchers(process.env.MC_PROCESS_MATCH);

    if (matchers.length > 0) {
        const mcProc = processList.find((p) => {
            const haystack = `${p?.name || ''} ${p?.command || ''}`.toLowerCase();
            return matchers.some((m) => haystack.includes(String(m).toLowerCase()));
        });

        return {
            matched: Boolean(mcProc),
            pid: mcProc ? mcProc.pid : null,
            reason: mcProc ? 'env:MC_PROCESS_MATCH' : 'env:MC_PROCESS_MATCH:no-match'
        };
    }

    const mcProc = processList.find(isMinecraftProcess);
    return {
        matched: Boolean(mcProc),
        pid: mcProc ? mcProc.pid : null,
        reason: mcProc ? 'default' : 'default:no-match'
    };
}

module.exports = {
    DEFAULT_MC_PORT,
    getMinecraftListenHost,
    sleep,
    isPortListening,
    tailFile,
    runCommandDetached,
    isMinecraftProcess,
    getPidListeningOnPort,
    parseMinecraftProcessMatchers,
    detectMinecraftProcess
};
