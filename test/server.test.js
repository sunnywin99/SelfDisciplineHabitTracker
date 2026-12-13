'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habit-'));
process.env.DATA_DIR = dir;
const { createServer, flushAll } = require('../server/server.js');

let base;
let server;
test.before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function post(p, body, token) {
  const res = await fetch(base + p, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test('註冊、登入、同步與合併', async () => {
  const r = await post('/api/register', { username: 'Amy', password: 'secret1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.username, 'amy');
  const dup = await post('/api/register', { username: 'amy', password: 'secret1' });
  assert.equal(dup.status, 409);
  const bad = await post('/api/login', { username: 'amy', password: 'wrong!!' });
  assert.equal(bad.status, 401);
  const l = await post('/api/login', { username: 'AMY', password: 'secret1' });
  assert.equal(l.status, 200);

  const webTok = r.body.token;
  const deskTok = l.body.token;

  // 網頁版上傳
  const s1 = await post('/api/sync', { cursor: 0, changes: [
    { k: 'h:a', v: { name: '早起' }, u: 1000 },
    { k: 'c:2026-12-01:a', v: 'v', u: 1000 },
  ] }, webTok);
  assert.equal(s1.body.accepted, 2);

  // 桌面版：較舊的修改不會蓋掉、較新的會
  const s2 = await post('/api/sync', { cursor: 0, changes: [
    { k: 'c:2026-12-01:a', v: 'x', u: 500 },
    { k: 'c:2026-12-02:a', v: 'o', u: 2000 },
  ] }, deskTok);
  assert.equal(s2.body.accepted, 1);
  const map = Object.fromEntries(s2.body.changes.map((c) => [c.k, c.v]));
  assert.equal(map['c:2026-12-01:a'], 'v');
  assert.equal(map['c:2026-12-02:a'], 'o');

  // 網頁版增量下載只拿到新的那筆
  const s3 = await post('/api/sync', { cursor: s1.body.cursor, changes: [] }, webTok);
  assert.deepEqual(s3.body.changes.map((c) => c.k), ['c:2026-12-02:a']);

  // 刪除（v = null）也會同步
  const s4 = await post('/api/sync', { cursor: s3.body.cursor, changes: [{ k: 'c:2026-12-02:a', v: null, u: 3000 }] }, webTok);
  assert.equal(s4.body.accepted, 1);
  const s5 = await post('/api/sync', { cursor: s2.body.cursor, changes: [] }, deskTok);
  assert.deepEqual(s5.body.changes, [{ k: 'c:2026-12-02:a', v: null, u: 3000 }]);

  // 未登入
  const no = await post('/api/sync', { cursor: 0, changes: [] });
  assert.equal(no.status, 401);

  // 寫入磁碟
  flushAll();
  const files = fs.readdirSync(dir);
  assert.ok(files.includes('users.json'));
  assert.ok(files.some((f) => f.startsWith('u_')));
});

test('靜態檔案與路徑穿越防護', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /自律/);
  const bad = await fetch(base + '/..%2fpackage.json');
  assert.ok(bad.status === 403 || bad.status === 404);
});
