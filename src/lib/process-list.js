const si = require('systeminformation');

// ===== Process list cache (read-only views)
// Reading the process list is the slowest call on the VPS, so the detail views share it briefly.
// Never use it to decide what to kill or whether a service is running: those need fresh data.
let processListCache = null;

function getCachedProcessList() {
    const ttl = Number(process.env.PROCESS_CACHE_TTL_MS ?? (process.env.NODE_ENV === 'test' ? 0 : 5000));
    if (processListCache && (Date.now() - processListCache.at) < ttl) return processListCache.promise;

    const entry = { at: Date.now(), promise: Promise.resolve(si.processes()) };
    entry.promise.catch(() => {
        if (processListCache === entry) processListCache = null;
    });
    processListCache = entry;
    return entry.promise;
}

function clearProcessListCache() {
    processListCache = null;
}

module.exports = { getCachedProcessList, clearProcessListCache };
