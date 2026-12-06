const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function resolveDbPath() {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (mount) return path.join(mount, 'leadplane.db');
  if (process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production') {
    return '/data/leadplane.db';
  }
  return path.join(__dirname, '..', 'data', 'leadplane.db');
}

const file = resolveDbPath();
fs.mkdirSync(path.dirname(file), { recursive: true });

const db = new DatabaseSync(file);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;

  CREATE TABLE IF NOT EXISTS events (
    id           INTEGER PRIMARY KEY,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    visitor_id   TEXT,
    session_id   TEXT,
    type         TEXT NOT NULL,
    label        TEXT,
    target       TEXT,
    section      TEXT,
    path         TEXT,
    referrer     TEXT,
    utm_source   TEXT,
    utm_medium   TEXT,
    utm_campaign TEXT,
    viewport     TEXT,
    user_agent   TEXT
  );
  CREATE INDEX IF NOT EXISTS events_created ON events (created_at);
  CREATE INDEX IF NOT EXISTS events_type ON events (type, created_at);

  CREATE TABLE IF NOT EXISTS submissions (
    id         INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    kind       TEXT NOT NULL,
    name       TEXT,
    email      TEXT NOT NULL,
    phone      TEXT,
    company    TEXT,
    topic      TEXT,
    message    TEXT,
    extra      TEXT,
    visitor_id TEXT,
    path       TEXT,
    emailed    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS submissions_kind ON submissions (kind, created_at);
`);

const insertEvent = db.prepare(`
  INSERT INTO events (visitor_id, session_id, type, label, target, section, path, referrer,
                      utm_source, utm_medium, utm_campaign, viewport, user_agent)
  VALUES (:visitor_id, :session_id, :type, :label, :target, :section, :path, :referrer,
          :utm_source, :utm_medium, :utm_campaign, :viewport, :user_agent)
`);

const insertSubmission = db.prepare(`
  INSERT INTO submissions (kind, name, email, phone, company, topic, message, extra, visitor_id, path)
  VALUES (:kind, :name, :email, :phone, :company, :topic, :message, :extra, :visitor_id, :path)
`);

const markEmailed = db.prepare('UPDATE submissions SET emailed = 1 WHERE id = ?');

function saveEvents(rows) {
  db.exec('BEGIN');
  try {
    for (const r of rows) insertEvent.run(r);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function saveSubmission(row) {
  return Number(insertSubmission.run(row).lastInsertRowid);
}

function summary(days) {
  const since = `-${days} days`;
  const one = (sql) => db.prepare(sql).get(since);
  const many = (sql) => db.prepare(sql).all(since);

  return {
    days,
    totals: {
      ...one(`
        SELECT SUM(type = 'pageview')                                        AS pageviews,
               COUNT(DISTINCT CASE WHEN type = 'pageview' THEN visitor_id END) AS visitors,
               COUNT(DISTINCT session_id)                                    AS sessions,
               SUM(type = 'click')                                           AS clicks
        FROM events WHERE created_at >= datetime('now', ?)`),
      submissions: one(`SELECT COUNT(*) AS n FROM submissions WHERE created_at >= datetime('now', ?)`).n
    },
    daily: many(`
      SELECT date(created_at) AS day,
             SUM(type = 'pageview')     AS pageviews,
             COUNT(DISTINCT visitor_id) AS visitors,
             SUM(type = 'click')        AS clicks
      FROM events WHERE created_at >= datetime('now', ?)
      GROUP BY day ORDER BY day`),
    topClicks: many(`
      SELECT label, section, target, COUNT(*) AS clicks, COUNT(DISTINCT visitor_id) AS visitors
      FROM events WHERE type = 'click' AND created_at >= datetime('now', ?)
      GROUP BY label, section, target ORDER BY clicks DESC LIMIT 30`),
    sections: many(`
      SELECT section, COUNT(DISTINCT visitor_id) AS visitors
      FROM events WHERE type = 'section_view' AND created_at >= datetime('now', ?)
      GROUP BY section ORDER BY visitors DESC`),
    pages: many(`
      SELECT path, COUNT(*) AS pageviews, COUNT(DISTINCT visitor_id) AS visitors
      FROM events WHERE type = 'pageview' AND created_at >= datetime('now', ?)
      GROUP BY path ORDER BY pageviews DESC LIMIT 20`),
    referrers: many(`
      SELECT COALESCE(NULLIF(utm_source, ''), NULLIF(referrer, ''), 'Direct') AS source,
             COUNT(DISTINCT visitor_id) AS visitors
      FROM events WHERE type = 'pageview' AND created_at >= datetime('now', ?)
      GROUP BY source ORDER BY visitors DESC LIMIT 15`),
    submissionsByKind: many(`
      SELECT kind, COUNT(*) AS n FROM submissions
      WHERE created_at >= datetime('now', ?) GROUP BY kind ORDER BY n DESC`)
  };
}

function listSubmissions(kind, limit) {
  if (kind) {
    return db.prepare('SELECT * FROM submissions WHERE kind = ? ORDER BY id DESC LIMIT ?').all(kind, limit);
  }
  return db.prepare('SELECT * FROM submissions ORDER BY id DESC LIMIT ?').all(limit);
}

function listEvents(days) {
  return db.prepare(`SELECT * FROM events WHERE created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 100000`)
    .all(`-${days} days`);
}

function close() {
  db.close();
}

module.exports = {
  saveEvents,
  saveSubmission,
  markEmailed: (id) => markEmailed.run(id),
  summary,
  listSubmissions,
  listEvents,
  close
};
