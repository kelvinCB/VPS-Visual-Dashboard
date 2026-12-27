// Read-only server metrics
const express = require('express');
const os = require('os');
const si = require('systeminformation');
const { formatBytes, formatUptime, getUsedMemoryBytes } = require('../lib/format');
const { updateMonthlyBandwidth } = require('../lib/bandwidth');
const { getDiskUsageBreakdown } = require('../lib/disk-usage');
const { getCachedProcessList } = require('../lib/process-list');

const router = express.Router();

// Cache for metrics to avoid excessive system calls
let metricsCache = null;
let metricsCacheTime = 0;
const METRICS_CACHE_TTL = 5000; // 5 seconds

// API: Get system metrics (CPU, Memory, Disk, Network)
router.get('/api/metrics', async (req, res) => {
    try {
        const now = Date.now();

        // Return cached data if still valid
        if (metricsCache && (now - metricsCacheTime) < METRICS_CACHE_TTL) {
            return res.json(metricsCache);
        }

        // Gather all metrics in parallel
        const [cpu, mem, disk, network] = await Promise.all([
            si.currentLoad(),
            si.mem(),
            si.fsSize(),
            si.networkStats()
        ]);

        const usedMemory = getUsedMemoryBytes(mem);

        // Calculate disk usage (main partition)
        const mainDisk = disk.find(d => d.mount === '/') || disk[0] || {};

        // Calculate network stats (primary interface)
        const primaryNetwork = network[0] || {};

        const monthly = updateMonthlyBandwidth({
            rxBytes: primaryNetwork.rx_bytes || 0,
            txBytes: primaryNetwork.tx_bytes || 0,
            now: new Date()
        });

        const metrics = {
            cpu: {
                usage: Math.round(cpu.currentLoad * 10) / 10,
                cores: os.cpus().length
            },
            memory: {
                usage: Math.round((usedMemory / mem.total) * 100 * 10) / 10,
                used: formatBytes(usedMemory),
                total: formatBytes(mem.total),
                usedBytes: usedMemory,
                totalBytes: mem.total
            },
            disk: {
                usage: Math.round((mainDisk.used / mainDisk.size) * 100 * 10) / 10 || 0,
                used: formatBytes(mainDisk.used || 0),
                total: formatBytes(mainDisk.size || 0),
                usedBytes: mainDisk.used || 0,
                totalBytes: mainDisk.size || 0
            },
            network: {
                rxBytes: primaryNetwork.rx_bytes || 0,
                txBytes: primaryNetwork.tx_bytes || 0,
                rxFormatted: formatBytes(primaryNetwork.rx_bytes || 0),
                txFormatted: formatBytes(primaryNetwork.tx_bytes || 0),
                month: monthly.month,
                monthBytes: monthly.monthBytes,
                monthFormatted: formatBytes(monthly.monthBytes)
            },
            timestamp: new Date().toISOString()
        };

        // Update cache
        metricsCache = metrics;
        metricsCacheTime = now;

        res.json(metrics);
    } catch (error) {
        console.error('Error getting metrics:', error);
        res.status(500).json({ error: 'Failed to get system metrics' });
    }
});

// API: Get CPU details (per-core + load averages + top processes)
router.get('/api/cpu/details', async (req, res) => {
    try {
        const [load, proc] = await Promise.all([
            si.currentLoad(),
            getCachedProcessList()
        ]);

        const perCore = Array.isArray(load?.cpus)
            ? load.cpus.map((c, idx) => ({
                core: idx,
                load: Math.round(Number(c.load || 0) * 10) / 10
            }))
            : [];

        const topProcesses = Array.isArray(proc?.list)
            ? proc.list
                .map(p => ({
                    pid: p.pid,
                    name: p.name || p.command || 'unknown',
                    cpu: Math.round(Number(p.cpu || 0) * 10) / 10,
                    mem: Math.round(Number(p.mem || 0) * 10) / 10
                }))
                .sort((a, b) => b.cpu - a.cpu)
                .slice(0, 10)
            : [];

        const [l1, l5, l15] = os.loadavg();

        res.json({
            breakdown: {
                overall: Math.round(Number(load?.currentLoad || 0) * 10) / 10,
                cores: os.cpus().length,
                loadAvg1m: Math.round(Number(l1 || 0) * 100) / 100,
                loadAvg5m: Math.round(Number(l5 || 0) * 100) / 100,
                loadAvg15m: Math.round(Number(l15 || 0) * 100) / 100
            },
            perCore,
            topProcesses,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting CPU details:', error);
        res.status(500).json({ error: 'Failed to get CPU details' });
    }
});

// API: Get Disk details (filesystem list)
router.get('/api/disk/details', async (req, res) => {
    try {
        const disks = await si.fsSize();

        const filesystems = (Array.isArray(disks) ? disks : []).map(d => {
            const size = Number(d.size || 0);
            const used = Number(d.used || 0);
            const avail = Math.max(0, size - used);

            return {
                fs: d.fs,
                mount: d.mount,
                type: d.type,
                sizeBytes: size,
                usedBytes: used,
                availBytes: avail,
                usePercent: Math.round(Number(d.use || 0) * 10) / 10,
                size: formatBytes(size),
                used: formatBytes(used),
                avail: formatBytes(avail)
            };
        });

        res.json({
            filesystems,
            note: 'Top-path disk scans are intentionally disabled by default to keep the dashboard fast. Use /api/disk/breakdown for a lightweight directory breakdown.',
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error getting disk details:', error);
        res.status(500).json({ error: 'Failed to get disk details' });
    }
});

// API: Get Disk usage breakdown (default: /). For safety, only '/' is supported.
router.get('/api/disk/breakdown', async (req, res) => {
    try {
        const mount = typeof req.query.mount === 'string' ? req.query.mount : '/';
        const depth = req.query.depth;
        const limit = req.query.limit;

        const payload = await getDiskUsageBreakdown({ mount, depth, limit });
        res.json(payload);
    } catch (error) {
        const status = Number(error?.statusCode) || 500;

        // Do not leak raw filesystem errors to clients.
        if (status !== 500) {
            return res.status(status).json({ error: error.message || 'Invalid request' });
        }

        // Timeout/kill
        if (error?.killed || error?.signal === 'SIGTERM' || error?.signal === 'SIGKILL') {
            return res.status(504).json({ error: 'Disk breakdown timed out' });
        }

        console.error('Error getting disk breakdown:', error);
        res.status(500).json({ error: 'Failed to get disk breakdown' });
    }
});

// API: Get system information
router.get('/api/system', async (req, res) => {
    try {
        const [osInfo, system] = await Promise.all([
            si.osInfo(),
            si.system()
        ]);

        const systemInfo = {
            hostname: os.hostname(),
            platform: osInfo.platform,
            distro: osInfo.distro,
            release: osInfo.release,
            kernel: osInfo.kernel,
            arch: osInfo.arch,
            uptime: formatUptime(os.uptime()),
            uptimeSeconds: os.uptime(),
            manufacturer: system.manufacturer,
            model: system.model,
            // Server location - can be configured via env or detected
            location: process.env.SERVER_LOCATION || 'Local Server'
        };

        res.json(systemInfo);
    } catch (error) {
        console.error('Error getting system info:', error);
        res.status(500).json({ error: 'Failed to get system information' });
    }
});

// Health check endpoint
router.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

module.exports = router;
