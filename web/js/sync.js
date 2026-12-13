// 同步：把本機待上傳的紀錄送到伺服器，並下載其他裝置的修改。
(function () {
  'use strict';
  const S = window.Store;
  const listeners = new Set();
  let state = 'idle'; // idle | syncing | ok | offline | error | loggedout
  let lastError = '';
  let running = null;
  let again = false;
  let debounce = null;

  const isHttp = /^https?:$/.test(location.protocol);

  function cfg() {
    return {
      server: (S.meta.server || (isHttp ? location.origin : '')).replace(/\/+$/, ''),
      token: S.meta.token || '',
      username: S.meta.username || '',
      cursor: S.meta.cursor || 0,
    };
  }
  function setState(s, err) {
    state = s;
    lastError = err || '';
    listeners.forEach((fn) => fn(state));
  }

  async function api(path, body, token) {
    const { server } = cfg();
    if (!server) throw new Error('尚未設定伺服器網址');
    const res = await fetch(server + path, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await res.json(); } catch { /* 非 JSON */ }
    if (!res.ok) {
      const e = new Error(data.error || ('伺服器回應 ' + res.status));
      e.status = res.status;
      throw e;
    }
    if (typeof data.now === 'number') S.setMeta({ clockOffset: Math.round(data.now - Date.now()) });
    return data;
  }

  async function doSync() {
    const c = cfg();
    if (!c.token) { setState('loggedout'); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { setState('offline'); return; }
    setState('syncing');
    try {
      let cursor = c.cursor;
      // 上傳（分批）+ 下載（分頁）
      for (let i = 0; i < 50; i++) {
        const sent = S.pendingChanges(2000);
        const res = await api('/api/sync', { cursor, changes: sent }, c.token);
        S.markSynced(sent);
        S.applyRemote(res.changes || []);
        cursor = res.cursor;
        S.setMeta({ cursor, lastSync: Date.now() });
        if (!res.more && S.pendingCount() === 0) break;
        if (!res.more && sent.length === 0) break;
      }
      setState('ok');
    } catch (e) {
      if (e.status === 401) {
        S.setMeta({ token: '', cursor: 0 });
        setState('loggedout', e.message);
      } else if (e instanceof TypeError) {
        setState('offline', '無法連線到伺服器');
      } else {
        setState('error', e.message);
      }
    }
  }

  function sync() {
    if (running) { again = true; return running; }
    running = doSync().finally(() => {
      running = null;
      if (again) { again = false; sync(); }
    });
    return running;
  }

  const Sync = {
    isHttp,
    cfg,
    get state() { return state; },
    get lastError() { return lastError; },
    onChange(fn) { listeners.add(fn); },
    sync,
    schedule() {
      clearTimeout(debounce);
      debounce = setTimeout(sync, 1200);
    },
    async login(server, username, password, register) {
      S.setMeta({ server: (server || '').trim().replace(/\/+$/, '') });
      const device = (navigator.userAgent || '').slice(0, 80);
      const res = await api(register ? '/api/register' : '/api/login', { username, password, device });
      const prevUser = S.meta.lastUser;
      // 換成不同帳號時，把本機全部資料重新上傳，確保兩邊一致
      if (prevUser && prevUser !== res.username) S.markAllPending();
      S.setMeta({ token: res.token, username: res.username, lastUser: res.username, cursor: 0 });
      await sync();
      return res.username;
    },
    async logout(clearLocal) {
      const c = cfg();
      try { if (c.token) await api('/api/logout', {}, c.token); } catch { /* 忽略 */ }
      if (clearLocal) {
        const server = S.meta.server;
        S.clearAll();
        if (server) S.setMeta({ server });
      } else {
        S.setMeta({ token: '', cursor: 0 });
      }
      setState('loggedout');
    },
  };

  S.subscribe((src) => { if (src === 'local') Sync.schedule(); });
  setInterval(() => { if (document.visibilityState !== 'hidden') sync(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  window.addEventListener('online', () => sync());
  window.addEventListener('focus', () => sync());

  window.Sync = Sync;
})();
