import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import worker from './worker/index.js';

const dataDir = process.env.DATA_DIR || './data';
mkdirSync(dataDir, { recursive: true });
const sqlite = new DatabaseSync(path.join(dataDir, 'workshop.sqlite'));
sqlite.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS participants (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS checkins (participant_id TEXT NOT NULL REFERENCES participants(id), task INTEGER NOT NULL CHECK(task BETWEEN 0 AND 2), created_at TEXT NOT NULL, PRIMARY KEY(participant_id,task));`);
const DB = {
  prepare(sql) {
    return { args: [], bind(...args) { this.args = args; return this; },
      async all() { return { results: sqlite.prepare(sql).all(...this.args) }; },
      async first() { return sqlite.prepare(sql).get(...this.args); },
      async run() { return sqlite.prepare(sql).run(...this.args); }
    };
  },
  async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const result = []; for (const statement of statements) result.push(await statement.run()); sqlite.exec('COMMIT'); return result; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  }
};
if (!process.env.ADMIN_PASSWORD) throw new Error('ADMIN_PASSWORD must be configured before startup');
const env = { DB, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
    let body = Buffer.alloc(0);
    for await (const chunk of req) { body = Buffer.concat([body, chunk]); if (body.length > 65536) { res.writeHead(413); res.end(); return; } }
    const forwarded = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const origin = process.env.PUBLIC_ORIGIN || `${forwarded}://${req.headers.host}`;
    const request = new Request(new URL(req.url, origin), { method: req.method, headers: req.headers, ...(body.length ? { body } : {}) });
    const response = await worker.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) { console.error('Request failed:', error.message); res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: '服务暂不可用，请重试' })); }
});
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Workshop service ready'));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { sqlite.close(); process.exit(0); }));
