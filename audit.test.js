const path = require('path');
const express = require('express');
const cors = require('cors');
const { auditUrl, AuditError } = require('./audit');

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.post('/api/audit', async (req, res) => {
  const { url } = req.body || {};

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'invalid_url', message: 'Please provide a "url" field.' });
  }

  try {
    const report = await auditUrl(url.trim());
    return res.json(report);
  } catch (err) {
    if (err instanceof AuditError) {
      return res.status(err.statusCode).json({ error: err.type, message: err.message });
    }
    // Never let an unexpected error crash the process or leak internals.
    console.error('Unexpected audit error:', err);
    return res.status(500).json({ error: 'internal_error', message: 'Something went wrong auditing that page.' });
  }
});

// Only start listening when run directly (not when required by tests).
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Page Pulse running on http://localhost:${PORT}`));
}

module.exports = app;
