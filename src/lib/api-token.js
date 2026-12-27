// Optional auth for sensitive endpoints

// ===== Optional API Auth (Bearer token)
// If DASHBOARD_API_TOKEN is not set, all endpoints behave as they do today.
// If set, sensitive endpoints must provide:
//   Authorization: Bearer <token>
// or
//   X-API-KEY: <token>
function getProvidedApiToken(req) {
    const auth = req.headers['authorization'];
    if (auth && typeof auth === 'string') {
        const m = auth.match(/^Bearer\s+(.+)$/i);
        if (m) return m[1];
    }

    const xApiKey = req.headers['x-api-key'];
    if (typeof xApiKey === 'string' && xApiKey.trim()) return xApiKey.trim();

    return null;
}

function requireApiTokenIfConfigured(req, res, next) {
    const required = process.env.DASHBOARD_API_TOKEN;
    if (!required) return next();

    const provided = getProvidedApiToken(req);
    if (!provided || provided !== required) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    return next();
}

module.exports = { requireApiTokenIfConfigured };
