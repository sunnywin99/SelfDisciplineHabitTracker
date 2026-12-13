#!/usr/bin/env node
// 自律打卡本 同步伺服器 — 零依賴 Node.js (>=18)
// - 提供網頁版靜態檔案 (../web)
// - 帳號註冊 / 登入（scrypt 雜湊密碼、隨機 token）
// - /api/sync：以「最後寫入者勝」(LWW) 逐筆合併資料，並用伺服器序號做增量下載
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const WEB_DIR = path.resolve(process.env.WEB_DIR || path.join(__dirname, '..', 'web'));
const ALLOW_REGISTER = !/^(0|false|no)$/i.test(process.env.ALLOW_REGISTER || 'true');
const MAX_BODY = 8 * 1024 * 1024;
const MAX_CHANGES = 5000;
const PAGE_SIZE = 5000;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- 檔案儲存 ----------
function writeJsonAtomic(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const auth = readJson(USERS_FILE, { users: {}, tokens: {} });
function saveAuth() { writeJsonAtomic(USERS_FILE, auth); }

const userStores = new Map(); // username -> { seq, records, dirty, timer }
function userFile(name) {
  return path.join(DATA_DIR, 'u_' + Buffer.from(name, 'utf8').toString('hex') + '.json');
}
function getStore(name) {
  let s = userStores.get(name);
  if (!s) {
    const data = readJson(userFile(name), { seq: 0, records: {} });
    s = { seq: data.seq || 0, records: data.records || {}, timer: null };
    userStores.set(name, s);
  }
  return s;
}
function persistStore(name) {
  const s = getStore(name);
  if (s.timer) return;
  s.timer = setTimeout(() => {
    s.timer = null;
    writeJsonAtomic(userFile(name), { seq: s.seq, records: s.records });
  }, 300);
}
function flushAll() {
  for (const [name, s] of userStores) {
    if (s.timer) {
      clearTimeout(s.timer);
      s.timer = null;
      writeJsonAtomic(userFile(name), { seq: s.seq, records: s.records });
    }
  }
}

// ---------- 合併規則（與前端 store.js 相同） ----------
function wins(a, b) {
  if (!b) return true;
  if (a.u !== b.u) return a.u > b.u;
  return JSON.stringify(a.v) > JSON.stringify(b.v);
}

function applyChanges(store, changes, now) {
  let accepted = 0;
  for (const c of changes) {
    if (!c || typeof c.k !== 'string' || c.k.length === 0 || c.k.length > 200) continue;
    if (typeof c.u !== 'number' || !Number.isFinite(c.u)) continue;
    const v = c.v === undefined ? null : c.v;
    if (JSON.stringify(v).length > 10000) continue;
    const u = Math.min(c.u, now + 60_000); // 避免時鐘超前的資料永遠蓋掉別人
    const cur = store.records[c.k];
    if (wins({ u, v }, cur)) {
      store.records[c.k] = { v, u, s: ++store.seq };
      accepted++;
    }
  }
  return accepted;
}

function changesSince(store, cursor) {
  const out = [];
  for (const k in store.records) {
    const r = store.records[k];
    if (r.s > cursor) out.push({ k, v: r.v, u: r.u, s: r.s });
  }
  out.sort((a, b) => a.s - b.s);
  const page = out.slice(0, PAGE_SIZE);
  const more = out.length > PAGE_SIZE;
  const nextCursor = page.length ? page[page.length - 1].s : cursor;
  return { changes: page.map(({ k, v, u }) => ({ k, v, u })), cursor: more ? nextCursor : store.seq, more };
}

// ---------- 帳號 ----------
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function normalizeName(n) { return String(n || '').trim().toLowerCase(); }
function validName(n) { return n.length >= 2 && n.length <= 40 && !/[\s\/\\]/.test(n); }

function issueToken(name, device) {
  const token = crypto.randomBytes(32).toString('base64url');
  auth.tokens[sha256(token)] = { user: name, created: Date.now(), device: String(device || '').slice(0, 80) };
  saveAuth();
  return token;
}
function userFromReq(req) {
  const h = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  const t = auth.tokens[sha256(m[1].trim())];
  return t && auth.users[t.user] ? t.user : null;
}

const failures = new Map(); // ip -> { n, until }
function throttled(ip) {
  const f = failures.get(ip);
  return f && f.until > Date.now();
}
function noteFailure(ip) {
  const f = failures.get(ip) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= 5) { f.until = Date.now() + 60_000 * Math.min(f.n - 4, 15); }
  failures.set(ip, f);
}

// ---------- HTTP ----------
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '86400');
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(Object.assign(new Error('bad json'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(WEB_DIR, '.' + rel);
  if (!file.startsWith(WEB_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}

async function handleApi(req, res, pathname) {
  const ip = req.socket.remoteAddress || '';
  if (pathname === '/api/health') return send(res, 200, { ok: true, now: Date.now(), register: ALLOW_REGISTER });
  if (req.method !== 'POST') return send(res, 405, { error: '只接受 POST' });
  const body = await readBody(req);

  if (pathname === '/api/register') {
    if (!ALLOW_REGISTER) return send(res, 403, { error: '此伺服器已關閉註冊' });
    const name = normalizeName(body.username);
    const pw = String(body.password || '');
    if (!validName(name)) return send(res, 400, { error: '帳號需 2–40 字，且不能有空白或斜線' });
    if (pw.length < 6) return send(res, 400, { error: '密碼至少 6 個字元' });
    if (auth.users[name]) return send(res, 409, { error: '這個帳號已經有人使用' });
    const salt = crypto.randomBytes(16).toString('hex');
    auth.users[name] = { salt, hash: hashPassword(pw, salt), created: Date.now() };
    saveAuth();
    return send(res, 200, { token: issueToken(name, body.device), username: name, now: Date.now() });
  }

  if (pathname === '/api/login') {
    if (throttled(ip)) return send(res, 429, { error: '嘗試太多次，請稍後再試' });
    const name = normalizeName(body.username);
    const u = auth.users[name];
    const pw = String(body.password || '');
    const ok = u && crypto.timingSafeEqual(Buffer.from(hashPassword(pw, u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!ok) { noteFailure(ip); return send(res, 401, { error: '帳號或密碼錯誤' }); }
    failures.delete(ip);
    return send(res, 200, { token: issueToken(name, body.device), username: name, now: Date.now() });
  }

  const user = userFromReq(req);
  if (!user) return send(res, 401, { error: '請重新登入' });

  if (pathname === '/api/logout') {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    delete auth.tokens[sha256(m[1].trim())];
    saveAuth();
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/sync') {
    const now = Date.now();
    const store = getStore(user);
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (changes.length > MAX_CHANGES) return send(res, 413, { error: '一次上傳太多筆' });
    const cursor = Number(body.cursor) || 0;
    const accepted = applyChanges(store, changes, now);
    if (accepted) persistStore(user);
    // 若客戶端的 cursor 比伺服器還新（例如伺服器資料被重置），就從頭給
    const from = cursor > store.seq ? 0 : cursor;
    const out = changesSince(store, from);
    return send(res, 200, { ...out, accepted, now: Date.now(), username: user, reset: from !== cursor });
  }

  return send(res, 404, { error: 'Not found' });
}

function createServer() {
  return http.createServer(async (req, res) => {
    cors(res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const { pathname } = new URL(req.url, 'http://x');
    try {
      if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, pathname);
    } catch (e) {
      if (!res.headersSent) send(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.code ? e.message : '伺服器錯誤' });
      if (!e.code) console.error(e);
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`自律打卡本伺服器已啟動： http://localhost:${PORT}  (資料夾：${DATA_DIR})`);
  });
  const shutdown = () => { flushAll(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createServer, flushAll, wins };
