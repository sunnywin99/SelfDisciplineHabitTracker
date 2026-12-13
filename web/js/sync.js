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
  // 以 Google Apps Script 網頁應用程式執行時：資料存到使用者自己的 Google 雲端硬碟
  const gas = typeof google !== 'undefined' && google.script && google.script.run ? google.script.run : null;
  const desktop = !!window.HB_DESKTOP;
  // Google 模式／桌面版：第一次讀完資料才算準備好（避免新裝置重複建立範例習慣）
  let ready = !gas && !desktop;
  const GAS_URL_RE = /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/;

  function gasCall(fn, ...args) {
    return new Promise((resolve, reject) => {
      gas.withSuccessHandler((r) => resolve(typeof r === 'string' ? JSON.parse(r) : r))
        .withFailureHandler((e) => reject(new Error((e && e.message) || String(e))))[fn](...args);
    });
  }

  function cfg() {
    if (gas) return { server: 'Google 雲端硬碟', token: 'google', username: S.meta.googleUser || '', cursor: S.meta.cursor || 0 };
    if (desktop) return { server: 'Google 雲端硬碟', token: S.meta.gasKey ? 'desktop' : '', username: '', cursor: S.meta.cursor || 0 };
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
    if (gas) {
      const data = await gasCall('syncData', JSON.stringify(body || {}));
      if (typeof data.now === 'number') S.setMeta({ clockOffset: Math.round(data.now - Date.now()) });
      return data;
    }
    if (desktop) {
      // 由 Python 送出 HTTPS 請求到 Apps Script「桌面版用」部署作業
      const payload = JSON.stringify(Object.assign({ key: S.meta.gasKey }, body || {}));
      let r;
      try {
        r = await window.pywebview.api.gas_post(S.meta.gasUrl, payload);
      } catch (err) {
        const e = new Error('桌面程式內部錯誤：' + ((err && err.message) || err)); e.network = true; throw e;
      }
      if (!r) { const e = new Error('桌面程式沒有回應'); e.network = true; throw e; }
      if (r.error) { const e = new Error(r.error); e.network = true; throw e; }
      let data;
      try { data = JSON.parse(r.text); } catch {
        throw new Error('收到的不是打卡資料：請確認「桌面版用」部署作業的存取權是「任何人」，並已更新到最新程式');
      }
      if (data.error) { const e = new Error(data.error); e.status = data.status || 500; throw e; }
      if (typeof data.now === 'number') S.setMeta({ clockOffset: Math.round(data.now - Date.now()) });
      return data;
    }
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
    if (!c.token) { ready = true; setState('loggedout'); return; }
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
      ready = true;
      setState('ok');
    } catch (e) {
      ready = true;
      if (e.status === 401) {
        S.setMeta(desktop ? { gasKey: '', cursor: 0 } : { token: '', cursor: 0 });
        setState('loggedout', e.message);
      } else if (e instanceof TypeError || e.network || (gas && /network|網路|connect/i.test(e.message))) {
        setState('offline', e.network ? e.message : '無法連線到伺服器（' + e.message + '）');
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
    desktop,
    desktopKey(regenerate) { return gasCall('getDesktopKey', !!regenerate); },
    // 桌面版：輸入網址與連線碼後連線
    async connectDesktop(url, key) {
      url = String(url || '').trim();
      key = String(key || '').trim();
      if (!GAS_URL_RE.test(url)) throw new Error('網址應該像 https://script.google.com/macros/s/…/exec');
      if (key.length < 16) throw new Error('請貼上完整的連線碼');
      S.markAllPending(); // 本機已有的資料也一起上傳（較舊的不會蓋掉雲端）
      S.setMeta({ gasUrl: url, gasKey: key, cursor: 0 });
      await sync();
      if (state !== 'ok') {
        const msg = lastError || '連線失敗';
        S.setMeta({ gasKey: '', cursor: 0 });
        setState('loggedout', msg);
        throw new Error(msg);
      }
    },
    markHydrated() { if (!cfg().token) ready = true; },
    gas: !!gas,
    get ready() { return ready; },
    info() { return gasCall('getInfo'); },
    saveBackup(json, name) { return gasCall('saveBackup', json, name); },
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
      if (desktop) {
        if (clearLocal) { const gasUrl = S.meta.gasUrl; S.clearAll(); if (gasUrl) S.setMeta({ gasUrl }); }
        else S.setMeta({ gasKey: '', cursor: 0 });
        setState('loggedout');
        return;
      }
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
