const path = require('node:path');
const crypto = require('node:crypto');

try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* .env is optional */ }

const express = require('express');
const db = require('./db');
const mailer = require('./mailer');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const IS_PROD = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY !== undefined) {
  const v = process.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v);
} else if (IS_PROD) {
  app.set('trust proxy', 1);
}

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
  });
  next();
});

app.use('/api', express.json({ limit: '64kb', type: ['application/json', 'text/plain'] }));
app.use('/api', express.urlencoded({ extended: false, limit: '64kb' }));

/* ---------- Helpers ---------- */

function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    let h = hits.get(req.ip);
    if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(req.ip, h); }
    if (++h.count > max) {
      return res.status(429).json({ ok: false, error: 'Too many requests. Please try again in a few minutes.' });
    }
    next();
  };
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BOT_RE = /bot|crawl|spider|slurp|headless|lighthouse|preview/i;

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/* ---------- Click analytics ---------- */

const EVENT_TYPES = new Set(['pageview', 'click', 'section_view']);

app.post('/api/events', rateLimit({ windowMs: 60_000, max: 120 }), (req, res) => {
  const ua = str(req.get('user-agent'), 300);
  const list = Array.isArray(req.body?.events) ? req.body.events.slice(0, 50) : [];
  if (BOT_RE.test(ua) || !list.length) return res.status(204).end();

  const ctx = req.body;
  const rows = list
    .filter((e) => e && EVENT_TYPES.has(e.type))
    .map((e) => ({
      visitor_id: str(ctx.vid, 64),
      session_id: str(ctx.sid, 64),
      type: e.type,
      label: str(e.label, 120),
      target: str(e.target, 300),
      section: str(e.section, 60),
      path: str(e.path || ctx.path, 200),
      referrer: hostOf(str(ctx.referrer, 500)),
      utm_source: str(ctx.utm?.source, 80),
      utm_medium: str(ctx.utm?.medium, 80),
      utm_campaign: str(ctx.utm?.campaign, 120),
      viewport: str(ctx.viewport, 20),
      user_agent: ua
    }));

  if (rows.length) db.saveEvents(rows);
  res.status(204).end();
});

/* ---------- Forms: contact, FAQ queries, careers ---------- */

const FORMS = {
  contact: { required: ['name', 'email'] },
  query: { required: ['email', 'message'] },
  careers: { required: ['name', 'email', 'role', 'message'] }
};

const formLimiter = rateLimit({ windowMs: 10 * 60_000, max: 8 });

function handleForm(kind) {
  const { required } = FORMS[kind];
  return async (req, res) => {
    const b = req.body || {};
    const wantsJson = req.is('application/json') || req.is('text/plain');
    const reply = (status, body) => {
      if (wantsJson) return res.status(status).json(body);
      const back = str(b.path, 200).startsWith('/') ? str(b.path, 200) : '/';
      return res.redirect(303, `${back}?sent=${body.ok ? 1 : 0}`);
    };

    // Honeypot: real visitors never fill this hidden field.
    if (str(b.website, 200)) return reply(200, { ok: true });

    const data = {
      name: str(b.name, 120),
      email: str(b.email, 254).toLowerCase(),
      phone: str(b.phone, 30),
      company: str(b.company, 160),
      topic: str(b.topic, 60),
      role: str(b.role, 120),
      link: str(b.link, 300),
      plan: str(b.plan, 120),
      message: str(b.message, 4000)
    };

    const missing = required.filter((f) => !data[f]);
    if (missing.length) return reply(400, { ok: false, error: `Please fill in: ${missing.join(', ')}.` });
    if (!EMAIL_RE.test(data.email)) return reply(400, { ok: false, error: 'Please enter a valid email address.' });
    if (data.link && !/^https?:\/\//i.test(data.link)) data.link = `https://${data.link}`;

    const id = db.saveSubmission({
      kind,
      name: data.name,
      email: data.email,
      phone: data.phone,
      company: data.company,
      topic: data.topic,
      message: data.message,
      extra: JSON.stringify({ role: data.role, link: data.link, plan: data.plan }),
      visitor_id: str(b.vid, 64),
      path: str(b.path, 200)
    });

    reply(200, { ok: true, id });

    try {
      if (await mailer.notify(kind, data)) db.markEmailed(id);
    } catch (err) {
      console.error(`[mail] Could not send ${kind} #${id}:`, err.message);
    }
  };
}

app.post('/api/contact', formLimiter, handleForm('contact'));
app.post('/api/queries', formLimiter, handleForm('query'));
app.post('/api/careers', formLimiter, handleForm('careers'));

/* ---------- Admin ---------- */

function requireAdmin(req, res, next) {
  const token = process.env.ADMIN_TOKEN || '';
  if (token.length < 12) {
    return res.status(503).json({ ok: false, error: 'Set ADMIN_TOKEN (12+ characters) in .env to enable the dashboard.' });
  }
  const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(token).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ ok: false, error: 'Wrong token.' });
  next();
}

const clampDays = (v) => Math.min(365, Math.max(1, parseInt(v, 10) || 30));

app.use('/api/admin', rateLimit({ windowMs: 60_000, max: 60 }), requireAdmin);

app.get('/api/admin/summary', (req, res) => {
  res.json({ ok: true, mailEnabled: mailer.enabled, ...db.summary(clampDays(req.query.days)) });
});

app.get('/api/admin/submissions', (req, res) => {
  const kind = FORMS[req.query.kind] ? req.query.kind : '';
  const rows = db.listSubmissions(kind, Math.min(500, parseInt(req.query.limit, 10) || 100));
  res.json({ ok: true, rows: rows.map((r) => ({ ...r, extra: safeJson(r.extra) })) });
});

app.get('/api/admin/export', (req, res) => {
  const type = req.query.type === 'events' ? 'events' : 'submissions';
  const rows = type === 'events' ? db.listEvents(clampDays(req.query.days)) : db.listSubmissions('', 100000);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="leadplane-${type}-${new Date().toISOString().slice(0, 10)}.csv"`
  });
  res.send(toCsv(rows));
});

function safeJson(s) {
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}

function toCsv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}

/* ---------- Runtime config (env-driven for Railway) ---------- */

app.get('/health', (req, res) => {
  res.status(200).json({ ok: true, service: 'leadplane-site' });
});

app.get('/assets/config.js', (req, res) => {
  const signupUrl = process.env.SIGNUP_URL || 'http://localhost:3005';
  const calendlyUrl = process.env.CALENDLY_URL || '';
  res.type('application/javascript').set('Cache-Control', 'no-cache');
  res.send(
    `window.LEADPLANE = {\n` +
    `  signupUrl: ${JSON.stringify(signupUrl)},\n` +
    `  calendlyUrl: ${JSON.stringify(calendlyUrl)}\n` +
    `};\n`
  );
});

/* ---------- Static site ---------- */

app.use(express.static(PUBLIC_DIR, {
  extensions: ['html'],
  setHeaders: (res, filePath) => {
    const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
    const isHtml = filePath.endsWith('.html');
    if (IS_PROD && isAsset) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (!isHtml && isAsset) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Not found' }));
app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, 'index.html')));

app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ ok: false, error: 'Bad request.' });
  }
  console.error(err);
  res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Leadplane running on port ${PORT} (${IS_PROD ? 'production' : 'development'})`);
  if (IS_PROD && !process.env.ADMIN_TOKEN) {
    console.warn('[config] ADMIN_TOKEN is not set; /admin.html API will stay disabled.');
  }
});

function shutdown(signal) {
  console.log(`${signal}: shutting down`);
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
