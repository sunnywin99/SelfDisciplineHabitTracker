// 本機資料庫：所有資料都是「key → {v, u}」的紀錄，u 是修改時間（毫秒）。
// 這種格式讓多台裝置可以逐筆合併（最後修改者勝），離線時也能照常使用。
(function () {
  'use strict';
  // 桌面版（Python + pywebview）：資料由 Python 存到電腦裡的檔案
  const DESKTOP = /HabitTrackerDesktop/.test(navigator.userAgent) || location.hash === '#desktop';
  window.HB_DESKTOP = DESKTOP;
  const KEY_RECORDS = 'hb.records';
  const KEY_PENDING = 'hb.pending';
  const KEY_META = 'hb.meta';

  function load(key, fallback) {
    if (DESKTOP) return fallback;
    try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch { return fallback; }
  }

  const records = load(KEY_RECORDS, {});
  const pending = new Set(load(KEY_PENDING, []));
  const meta = load(KEY_META, {});
  const listeners = new Set();
  let saveTimer = null;
  let persist = null; // 桌面版：把資料交給 Python 存檔

  function snapshot() { return JSON.stringify({ records, pending: [...pending], meta }); }
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (persist) { try { persist(snapshot()); } catch (e) { console.error('儲存失敗', e); } return; }
    if (DESKTOP) return; // 還沒從檔案載入前不要存
    try {
      localStorage.setItem(KEY_RECORDS, JSON.stringify(records));
      localStorage.setItem(KEY_PENDING, JSON.stringify([...pending]));
      localStorage.setItem(KEY_META, JSON.stringify(meta));
    } catch (e) {
      console.error('儲存失敗', e);
    }
  }
  function save() {
    if (!saveTimer) saveTimer = setTimeout(saveNow, 150);
  }
  window.addEventListener('beforeunload', saveNow);
  window.addEventListener('pagehide', saveNow);

  function emit(source) { listeners.forEach((fn) => fn(source)); }

  // 與伺服器相同的比較規則
  function wins(a, b) {
    if (!b) return true;
    if (a.u !== b.u) return a.u > b.u;
    return JSON.stringify(a.v) > JSON.stringify(b.v);
  }

  function now() { return Date.now() + (meta.clockOffset || 0); }

  const Store = {
    get(k) { const r = records[k]; return r ? r.v : null; },
    set(k, v) {
      if (v === undefined || v === '') v = null;
      const cur = records[k];
      if (cur && JSON.stringify(cur.v) === JSON.stringify(v)) return;
      if (!cur && v === null) return;
      let u = now();
      if (cur && u <= cur.u) u = cur.u + 1;
      records[k] = { v, u };
      pending.add(k);
      save();
      emit('local');
    },
    // 以 prefix 列出 [key, value]（略過已刪除）
    entries(prefix) {
      const out = [];
      for (const k in records) {
        if (k.startsWith(prefix) && records[k].v !== null) out.push([k, records[k].v]);
      }
      return out;
    },
    // 同步用
    pendingChanges(limit) {
      const out = [];
      for (const k of pending) {
        const r = records[k];
        if (r) out.push({ k, v: r.v, u: r.u });
        else pending.delete(k);
        if (out.length >= limit) break;
      }
      return out;
    },
    markSynced(sent) {
      for (const c of sent) {
        const r = records[c.k];
        if (!r || r.u === c.u) pending.delete(c.k);
      }
      save();
    },
    applyRemote(changes) {
      let changed = 0;
      for (const c of changes) {
        const cur = records[c.k];
        if (wins(c, cur)) {
          records[c.k] = { v: c.v, u: c.u };
          pending.delete(c.k);
          changed++;
        }
      }
      if (changed) { save(); emit('remote'); }
      return changed;
    },
    // 同一個瀏覽器開了多個分頁：把其他分頁寫入的資料合併進來
    mergeFromStorage() {
      const other = load(KEY_RECORDS, {});
      const otherPending = new Set(load(KEY_PENDING, []));
      let changed = 0;
      for (const k in other) {
        const r = other[k];
        if (wins(r, records[k])) {
          records[k] = { v: r.v, u: r.u };
          if (otherPending.has(k)) pending.add(k); else pending.delete(k);
          changed++;
        }
      }
      if (changed) { save(); emit('remote'); }
    },
    markAllPending() { for (const k in records) pending.add(k); save(); },
    pendingCount() { return pending.size; },
    meta,
    setMeta(patch) { Object.assign(meta, patch); save(); },
    isEmpty() { return Object.keys(records).length === 0; },
    exportAll() { return { app: 'habit-tracker', version: 1, exported: new Date().toISOString(), records }; },
    importAll(data) {
      if (!data || typeof data.records !== 'object') throw new Error('檔案格式不正確');
      const list = Object.entries(data.records).map(([k, r]) => ({ k, v: r.v, u: r.u }));
      let n = 0;
      for (const c of list) {
        if (typeof c.u !== 'number') continue;
        if (wins(c, records[c.k])) { records[c.k] = { v: c.v, u: c.u }; pending.add(c.k); n++; }
      }
      save();
      emit('local');
      return n;
    },
    clearAll() {
      for (const k in records) delete records[k];
      pending.clear();
      for (const k in meta) delete meta[k];
      saveNow();
      emit('local');
    },
    // 桌面版：載入 Python 讀到的資料，之後的存檔都交給 persistFn
    hydrate(data, persistFn) {
      for (const k in records) delete records[k];
      for (const k in meta) delete meta[k];
      pending.clear();
      if (data && typeof data.records === 'object') {
        Object.assign(records, data.records);
        (data.pending || []).forEach((k) => pending.add(k));
        Object.assign(meta, data.meta || {});
      }
      persist = persistFn;
      emit('remote');
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    flush: saveNow,
  };

  window.Store = Store;
})();
