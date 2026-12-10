const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const directory = process.env.SURVEY_DATA || path.join(__dirname, 'data');
fs.mkdirSync(directory, { recursive: true });
const secretPath = path.join(directory, 'teacher-password.txt');
if (!process.env.ADMIN_PASSWORD && !fs.existsSync(secretPath)) {
  fs.writeFileSync(secretPath, crypto.randomBytes(18).toString('base64url'), { flag: 'wx', mode: 0o600 });
}
const secret = process.env.ADMIN_PASSWORD || fs.readFileSync(secretPath, 'utf8').trim();
const db = new DatabaseSync(path.join(directory, 'survey.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS versions (
    id INTEGER PRIMARY KEY, phase TEXT NOT NULL, form TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS responses (
    phase TEXT NOT NULL, code TEXT NOT NULL, version INTEGER NOT NULL,
    created TEXT NOT NULL, answers TEXT NOT NULL, PRIMARY KEY (phase, code)
  );
`);
const initial = require('./survey.json');
const current = db.prepare('SELECT * FROM versions WHERE phase = ? ORDER BY id DESC LIMIT 1');
const addVersion = db.prepare('INSERT INTO versions (phase, form) VALUES (?, ?)');
if (!current.get('pre')) addVersion.run('pre', JSON.stringify(initial));
const findVersion = db.prepare('SELECT * FROM versions WHERE id = ?');
const insert = db.prepare('INSERT OR IGNORE INTO responses VALUES (?, ?, ?, ?, ?)');
const hash = value => crypto.createHash('sha256').update(value).digest();
const attempts = new Map();

function teacher(req) {
  const key = req.socket.remoteAddress;
  let attempt = attempts.get(key);
  if (!attempt || attempt.until <= Date.now()) {
    attempts.delete(key);
    attempt = { count: 0, until: Date.now() + 60_000 };
  }
  if (attempt.count >= 20) return false;
  const valid = crypto.timingSafeEqual(hash(req.headers.authorization || ''), hash('Bearer ' + secret));
  if (valid) attempts.delete(key);
  else {
    if (attempts.size >= 1000) attempts.delete(attempts.keys().next().value);
    attempt.count++;
    attempts.set(key, attempt);
  }
  return valid;
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128_000) throw new Error('内容超过 128 KB');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function checkForm(form) {
  const label = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;
  if (!form || !label(form.title, 120) || !label(form.intro, 1200) ||
      !Array.isArray(form.items) || form.items.length < 2 || form.items.length > 40) return false;
  const ids = new Set();
  for (const q of form.items) {
    if (!q || !/^[a-z][a-z0-9_]{0,30}$/.test(q.id || '') || ids.has(q.id) ||
        !label(q.label, 1500) || !['code', 'text', 'single', 'multi'].includes(q.type)) return false;
    ids.add(q.id);
    if ((q.type === 'code') !== (q.id === 'code')) return false;
    if (['single', 'multi'].includes(q.type) &&
        (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 30 ||
         q.options.some(v => !label(v, 120)) || new Set(q.options).size !== q.options.length)) return false;
  }
  return ids.has('code');
}

function answersFor(form, input) {
  const result = Object.create(null);
  for (const q of form.items) {
    const v = input?.[q.id];
    if (q.type === 'code' || q.type === 'text') {
      if (typeof v !== 'string' || v.length > 1800) return null;
      result[q.id] = v.trim();
      if (q.type === 'code' && !/^[\p{L}\p{N}_-]{1,40}$/u.test(result.code)) return null;
      if (q.type === 'text' && q.id !== 'recent' && !result[q.id]) return null;
    }
    if (q.type === 'single') {
      if (!q.options.includes(v)) return null;
      result[q.id] = v;
    }
    if (q.type === 'multi') {
      const exclusive = ['未使用', '没用过'];
      if (!Array.isArray(v) || !v.length || v.length > q.options.length ||
          v.some(x => !q.options.includes(x)) || (v.length > 1 && v.some(x => exclusive.includes(x)))) return null;
      result[q.id] = [...new Set(v)];
    }
  }
  return result;
}

function csvCell(value) {
  const v = String(value ?? '');
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(v) ? "'" + v : v;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function sendCsv(res, rows, forms) {
  const keys = [...new Set(forms.flatMap(x => JSON.parse(x.form).items.map(q => q.id)))].filter(x => x !== 'code');
  const content = [
    ['阶段','学习编号','问卷版本','提交时间（UTC）', ...keys],
    ...rows.map(row => {
      const answers = JSON.parse(row.answers);
      return [row.phase, row.code, row.version, row.created, ...keys.map(k =>
        Array.isArray(answers[k]) ? answers[k].join(' / ') : answers[k])];
    }),
  ].map(row => row.map(csvCell).join(',')).join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="ai-survey-responses.csv"',
  });
  res.end('\ufeff' + content);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname;
    const phase = url.searchParams.get('phase') || 'pre';
    if (req.method === 'GET' && ['/', '/teacher', '/app.js', '/style.css'].includes(route)) {
      const file = route === '/' || route === '/teacher' ? 'index.html' : route.slice(1);
      const mime = { 'index.html': 'text/html', 'app.js': 'text/javascript', 'style.css': 'text/css' };
      res.writeHead(200, { 'Content-Type': mime[file] + '; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, file)));
    }
    if (!['pre','post'].includes(phase)) return send(res, 400, { error: '测量阶段无效' });
    if (route.startsWith('/api/teacher/') && !teacher(req)) return send(res, 401, { error: '教师口令有误或尝试次数过多' });
    if (route === '/api/form' && req.method === 'GET') {
      const row = current.get(phase);
      return row ? send(res, 200, { version: row.id, form: JSON.parse(row.form) })
        : send(res, 404, { error: '本阶段问卷尚未开放' });
    }
    if (route === '/api/submit' && req.method === 'POST') {
      const { version, answers } = await body(req);
      const row = current.get(phase);
      if (!row || row.id !== version) return send(res, 409, { error: '问卷已更新，请刷新后作答' });
      const value = answersFor(JSON.parse(row.form), answers);
      if (!value) return send(res, 400, { error: '请检查学习编号和必答题，多选中的“未使用”或“没用过”请单独勾选' });
      const result = insert.run(phase, value.code, version, new Date().toISOString(), JSON.stringify(value));
      return result.changes ? send(res, 201, { ok: true }) : send(res, 409, { error: '此学习编号已完成本阶段问卷' });
    }
    if (route === '/api/teacher/import' && req.method === 'POST') {
      const form = await body(req);
      if (!checkForm(form)) return send(res, 400, { error: '问卷格式有误，请以下载的 JSON 为模板。题目 ID 必须唯一，学习编号必须保留。' });
      const previous = current.get(phase);
      if (previous && JSON.stringify(form) === previous.form) return send(res, 200, { version: previous.id });
      return send(res, 201, { version: Number(addVersion.run(phase, JSON.stringify(form)).lastInsertRowid) });
    }
    if (['/api/teacher/data','/api/teacher/export'].includes(route) && req.method === 'GET') {
      const view = url.searchParams.get('view') || 'all';
      const version = url.searchParams.get('version') || 'all';
      const forms = db.prepare('SELECT * FROM versions ORDER BY id DESC').all()
        .filter(row => (view === 'all' || row.phase === view) && (version === 'all' || String(row.id) === version));
      const allowed = new Set(forms.map(row => row.id));
      const rows = db.prepare('SELECT * FROM responses ORDER BY created DESC').all().filter(row => allowed.has(row.version));
      if (route.endsWith('/export')) return sendCsv(res, rows, forms);
      const versions = db.prepare('SELECT * FROM versions ORDER BY id DESC').all();
      return send(res, 200, { rows, forms: versions.map(row => ({ id: row.id, phase: row.phase, form: JSON.parse(row.form) })) });
    }
    return send(res, 404, { error: '页面不存在' });
  } catch (error) {
    if (!res.headersSent) send(res, 400, { error: error instanceof SyntaxError ? 'JSON 格式无效' : '请求未完成，请检查输入后重试' });
  }
});
server.listen(Number(process.env.PORT || 3011), process.env.HOST || '0.0.0.0');
