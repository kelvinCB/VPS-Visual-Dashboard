require('dotenv').config();
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const path = require('path');

const authRoutes = require('./src/routes/auth');
const metricsRoutes = require('./src/routes/metrics');
const processRoutes = require('./src/routes/processes');
const minecraftRoutes = require('./src/routes/minecraft');
const { formatBytes, formatUptime } = require('./src/lib/format');
const { monthKey, updateMonthlyBandwidth } = require('./src/lib/bandwidth');
const { parseDuBytesOutput, getDiskUsageBreakdown } = require('./src/lib/disk-usage');
const {
    getMinecraftListenHost,
    isPortListening,
    getPidListeningOnPort,
    detectMinecraftProcess,
    parseMinecraftProcessMatchers,
    isMinecraftProcess
} = require('./src/lib/minecraft');

const app = express();
const PORT = process.env.PORT || 7847;

// Middleware
app.use(cors());
app.use(compression());
app.use(express.json());

// Explicit page routes must come before the static files and the catch-all.
app.use(authRoutes);
app.use(express.static(path.join(__dirname, 'public')));
app.use(metricsRoutes);
app.use(processRoutes);
app.use(minecraftRoutes);

// Serve frontend for all other routes
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`🚀 VPS Dashboard running at http://localhost:${PORT}`);
    });
}

// Export for testing
module.exports = {
    app,
    formatBytes,
    formatUptime,
    monthKey,
    updateMonthlyBandwidth,
    // Exported for testing
    getMinecraftListenHost,
    isPortListening,
    getPidListeningOnPort,
    detectMinecraftProcess,
    parseMinecraftProcessMatchers,
    isMinecraftProcess,
    // Disk breakdown (exported for testing)
    parseDuBytesOutput,
    getDiskUsageBreakdown
};
