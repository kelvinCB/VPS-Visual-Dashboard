const si = require('systeminformation');
const { DEFAULT_MC_PORT, isMinecraftProcess, getPidListeningOnPort } = require('./minecraft');

// ===== Kill allowlist (safety)
// By default, we only allow killing the detected Minecraft process (if any).
// Optionally allow additional PIDs or process matches via env.
function parseAllowedKillPids(raw) {
    if (!raw) return [];
    return String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => Number(s))
        .filter((n) => Number.isInteger(n) && n > 0);
}

function parseAllowedKillProcessMatch(raw) {
    if (!raw) return [];
    return String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

async function getDetectedMinecraftPid() {
    try {
        const processes = await si.processes();
        const mcProc = processes.list.find(isMinecraftProcess);
        if (mcProc?.pid) return mcProc.pid;
    } catch {
        // ignore
    }

    // Fallback: if port is listening but process list heuristics didn't match,
    // find the PID that owns the listening socket.
    try {
        const port = Number(process.env.MC_PORT || DEFAULT_MC_PORT);
        const pid = await getPidListeningOnPort(port);
        return pid || null;
    } catch {
        return null;
    }
}

async function isKillPidAllowed(pid) {
    // 1) Always allow the detected Minecraft PID (if found)
    const mcPid = await getDetectedMinecraftPid();
    if (mcPid && pid === mcPid) return { allowed: true, reason: 'minecraft' };

    // 2) Explicit allowlist PIDs
    const allowedPids = parseAllowedKillPids(process.env.ALLOWED_KILL_PIDS);
    if (allowedPids.includes(pid)) return { allowed: true, reason: 'env:ALLOWED_KILL_PIDS' };

    // 3) Optional allowlist by substring match (name/command)
    const matchers = parseAllowedKillProcessMatch(process.env.ALLOWED_KILL_PROCESS_MATCH);
    if (matchers.length > 0) {
        try {
            const processes = await si.processes();
            const proc = processes.list.find((p) => p?.pid === pid);
            const haystack = `${proc?.name || ''} ${(proc?.command || '')}`.toLowerCase();
            const ok = matchers.some((m) => haystack.includes(String(m).toLowerCase()));
            if (ok) return { allowed: true, reason: 'env:ALLOWED_KILL_PROCESS_MATCH' };
        } catch {
            // fall through
        }
    }

    return { allowed: false, reason: 'not-allowlisted' };
}

module.exports = { isKillPidAllowed };
