// 自律打卡本 主程式
// 資料格式（全部存在 Store，可同步）：
//   h:<id>                  習慣 {name, color, order, start:'YYYY-MM', end:'YYYY-MM'|null}
//   c:<YYYY-MM-DD>:<id>     打卡格 'v' 勾 | 'x' 叉 | 'o' 圓點 | 't:文字'
//   g:<YYYY-MM>:<id>        該月完成目標
//   m:<YYYY-MM>             該月座右銘
//   s:cover                 封面顏色
(function () {
  'use strict';
  const S = window.Store;
  const Y = window.Sync;
  const $ = (id) => document.getElementById(id);

  const COLORS = ['#ff9cb8', '#ffd95a', '#9be3b0', '#8fd0ff', '#cfa8ff', '#ffb877', '#7fded6', '#ff8c8c'];
  const SAMPLE = [
    ['早起', '#ff9cb8'], ['晨跑', '#9be3b0'], ['背單字20個', '#cfa8ff'], ['聽廣播', '#ffd95a'],
    ['給花澆水', '#ff9cb8'], ['每天8杯水', '#8fd0ff'], ['課外閱讀', '#ffb877'], ['吃水果', '#8fd0ff'],
    ['護膚', '#ffd95a'], ['早睡', '#7fded6'],
  ];
  const WEEK = '日一二三四五六';
  const COVER_THEME = { pink: '#f7c6d3', blue: '#bfe0f5', mint: '#bfe9d9', lavender: '#d9cdf3', lemon: '#f6e7a8' };

  // ---------- 小工具 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const ymKey = (y, m) => `${y}-${pad(m)}`;
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const isDone = (v) => v === 'v' || v === 'o' || (typeof v === 'string' && v.startsWith('t:'));
  function today() { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }; }
  function shiftMonth(y, m, delta) { const t = new Date(y, m - 1 + delta, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; }

  let view = (() => { const t = today(); return { y: t.y, m: t.m }; })();
  let tool = S.meta.tool || 'cycle';
  let pendingRender = false;
  let scrollToToday = true;

  // ---------- 資料 ----------
  function allHabits() {
    return S.entries('h:').map(([k, v]) => Object.assign({ id: k.slice(2) }, v))
      .sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(b.name));
  }
  function habitsFor(ym) {
    return allHabits().filter((h) => (h.start || '0000-00') <= ym && (!h.end || ym < h.end));
  }
  function monthCells(ym) {
    const map = {};
    for (const [k, v] of S.entries(`c:${ym}-`)) {
      // c:YYYY-MM-DD:id
      const d = Number(k.slice(10, 12));
      map[d + ':' + k.slice(13)] = v;
    }
    return map;
  }
  function cellKey(ym, d, id) { return `c:${ym}-${pad(d)}:${id}`; }
  function saveHabit(h) {
    const { id, ...rest } = h;
    S.set('h:' + id, rest);
  }

  // ---------- 畫面 ----------
  function markHtml(v) {
    if (!v) return '';
    if (v === 'v') return '<span class="mk mk-v"></span>';
    if (v === 'x') return '<span class="mk mk-x"></span>';
    if (v === 'o') return '<span class="mk mk-o"></span>';
    if (typeof v === 'string' && v.startsWith('t:')) return `<span class="mk-t">${esc(v.slice(2))}</span>`;
    return '';
  }

  function render() {
    const active = document.activeElement;
    if (active && (active.classList.contains('goal') || active.id === 'motto')) { pendingRender = true; return; }
    pendingRender = false;

    const { y, m } = view;
    const ym = ymKey(y, m);
    const nDays = daysIn(y, m);
    const t = today();
    const tYm = ymKey(t.y, t.m);
    const isCur = ym === tYm;
    const elapsed = ym < tYm ? nDays : isCur ? t.d : 0;
    const habits = habitsFor(ym);
    const cells = monthCells(ym);

    $('monthLabel').innerHTML = `<span class="ml-y">${y}</span><span class="ml-m">${m}</span><span class="ml-u">月</span>`;
    const motto = $('motto');
    if (document.activeElement !== motto) motto.value = S.get('m:' + ym) || '';

    const cover = S.get('s:cover') || 'pink';
    document.body.dataset.cover = cover;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = COVER_THEME[cover] || COVER_THEME.pink;

    // 欄位樣式
    const colCls = [];
    for (let d = 1; d <= nDays; d++) {
      const wd = new Date(y, m - 1, d).getDay();
      const c = [];
      if (wd === 0 || wd === 6) c.push('weekend');
      if (d % 7 === 0 && d < nDays) c.push('wk-end');
      if (isCur && d === t.d) c.push('today');
      if ((isCur && d > t.d) || ym > tYm) c.push('future');
      colCls.push(c.join(' '));
    }

    let h = '<thead><tr>';
    h += '<th class="corner" rowspan="2"><span class="ht">Habit Tracker</span><span class="todo">to do</span></th>';
    for (let d = 1; d <= nDays; d++) {
      const wd = new Date(y, m - 1, d).getDay();
      h += `<th class="wd ${colCls[d - 1]}">${WEEK[wd]}</th>`;
    }
    h += '<th class="done-h" rowspan="2">完成</th><th class="goal-h" rowspan="2">完成目標</th></tr><tr>';
    for (let d = 1; d <= nDays; d++) h += `<th class="dn ${colCls[d - 1]}">${d}</th>`;
    h += '</tr></thead><tbody>';

    const dayDone = new Array(nDays + 1).fill(0);
    let totalDone = 0;
    let elapsedDone = 0;
    let bestStreak = 0;
    let bestName = '';
    habits.forEach((hb, i) => {
      let row = `<tr data-h="${hb.id}" style="--hc:${esc(hb.color || COLORS[0])}">`;
      row += `<th class="name"><span class="idx">${i + 1}</span><button class="hname" data-edit="${hb.id}" title="編輯習慣"><span class="hl">${esc(hb.name)}</span></button></th>`;
      let n = 0;
      let streak = 0;
      for (let d = 1; d <= nDays; d++) {
        const v = cells[d + ':' + hb.id];
        if (isDone(v)) {
          n++; dayDone[d]++;
          if (d <= elapsed) elapsedDone++;
          streak++; if (streak > bestStreak) { bestStreak = streak; bestName = hb.name; }
        } else streak = 0;
        row += `<td class="cell ${colCls[d - 1]}" data-d="${d}">${markHtml(v)}</td>`;
      }
      totalDone += n;
      const pct = elapsed ? Math.min(100, Math.round((n / elapsed) * 100)) : 0;
      row += `<td class="done"><b>${n}</b><span class="bar"><i style="width:${pct}%"></i></span></td>`;
      row += `<td class="goal-c"><input class="goal" data-h="${hb.id}" maxlength="20" value="${esc(S.get(`g:${ym}:${hb.id}`) || '')}" placeholder="完成目標" aria-label="${esc(hb.name)} 的完成目標"></td>`;
      row += '</tr>';
      h += row;
    });
    h += '</tbody><tfoot><tr><th class="name sum-name">總結完成</th>';
    for (let d = 1; d <= nDays; d++) {
      const c = dayDone[d];
      const all = habits.length && c === habits.length;
      h += `<td class="sum ${colCls[d - 1]}${all ? ' perfect' : ''}" title="${all ? '全部完成！' : ''}">${c || ''}</td>`;
    }
    h += `<td class="done"><b>${totalDone}</b></td><td></td></tr></tfoot>`;

    const table = $('sheet');
    table.innerHTML = h;
    const hasHabits = habits.length > 0;
    $('sheetWrap').hidden = !hasHabits;
    $('empty').hidden = hasHabits;
    $('emptyText').textContent = Y.ready ? '這個月還沒有習慣喔！' : (Y.desktop && !Y.cfg().token ? '載入中…' : '正在從 Google 雲端硬碟讀取資料…');
    $('emptyLogin').textContent = Y.desktop ? '連線 Google 雲端硬碟' : '登入同步帳號';
    $('emptyActions').hidden = !Y.ready;
    $('emptyLogin').hidden = Y.gas || !!Y.cfg().token;
    $('addHabit').hidden = !hasHabits;

    // 摘要
    const rate = elapsed && habits.length ? Math.round((elapsedDone / (elapsed * habits.length)) * 100) : 0;
    let todayTxt = '';
    if (isCur && habits.length) todayTxt = `<div class="stat"><b>${dayDone[t.d]}/${habits.length}</b><span>今天完成</span></div>`;
    $('summary').innerHTML = hasHabits ? `
      ${todayTxt}
      <div class="stat"><b>${rate}<small>%</small></b><span>本月完成率</span></div>
      <div class="stat"><b>${totalDone}</b><span>打卡次數</span></div>
      <div class="stat" title="${esc(bestName)}"><b>${bestStreak}<small>天</small></b><span>最長連續</span></div>` : '';

    if (scrollToToday && isCur && hasHabits) {
      scrollToToday = false;
      requestAnimationFrame(() => {
        const wrap = $('sheetWrap');
        const cell = table.querySelector('th.dn.today');
        if (!cell) return;
        const nameW = table.querySelector('th.name') ? table.querySelector('th.name').offsetWidth : 0;
        const target = cell.offsetLeft - nameW - (wrap.clientWidth - nameW) / 2;
        wrap.scrollLeft = Math.max(0, target);
      });
    }
    renderTool();
  }

  function renderTool() {
    document.querySelectorAll('#toolbar .tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  }

  // ---------- 打卡 ----------
  const CYCLE = { '': 'v', v: 'x', x: 'o', o: '' };
  function applyTool(td) {
    const tr = td.closest('tr');
    const id = tr.dataset.h;
    const d = Number(td.dataset.d);
    const key = cellKey(ymKey(view.y, view.m), d, id);
    const cur = S.get(key) || '';
    let next;
    switch (tool) {
      case 'cycle': next = cur.startsWith && cur.startsWith('t:') ? '' : CYCLE[cur] ?? ''; break;
      case 'v': case 'x': case 'o': next = cur === tool ? '' : tool; break;
      case 'e': next = ''; break;
      case 't': openPopover(td, true); return;
      default: return;
    }
    S.set(key, next || null);
    if (navigator.vibrate && next) navigator.vibrate(8);
  }

  let popTarget = null;
  function openPopover(td, focusText) {
    popTarget = td;
    const pop = $('popover');
    pop.hidden = false;
    const key = targetKey();
    const cur = S.get(key) || '';
    $('popInput').value = cur.startsWith('t:') ? cur.slice(2) : '';
    const r = td.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    let left = r.left + r.width / 2 - pw / 2;
    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8) top = r.top - ph - 6;
    left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
    pop.style.left = left + 'px';
    pop.style.top = Math.max(8, top) + 'px';
    td.classList.add('picking');
    if (focusText) setTimeout(() => $('popInput').focus(), 0);
  }
  function closePopover() {
    $('popover').hidden = true;
    if (popTarget) popTarget.classList.remove('picking');
    popTarget = null;
  }
  function targetKey() {
    const td = popTarget;
    return cellKey(ymKey(view.y, view.m), Number(td.dataset.d), td.closest('tr').dataset.h);
  }

  // ---------- 習慣對話框 ----------
  let editing = null;
  let editColor = COLORS[0];
  function renderSwatches() {
    $('habitColors').innerHTML = COLORS.map((c) =>
      `<button type="button" class="sw${c === editColor ? ' on' : ''}" data-color="${c}" style="--c:${c}" aria-label="顏色 ${c}"></button>`).join('');
  }
  function openHabitDialog(id) {
    const h = id ? allHabits().find((x) => x.id === id) : null;
    editing = h;
    const used = habitsFor(ymKey(view.y, view.m)).length;
    editColor = h ? h.color || COLORS[0] : COLORS[used % COLORS.length];
    $('habitDialogTitle').textContent = h ? '編輯習慣' : '新增習慣';
    $('habitName').value = h ? h.name : '';
    $('habitExtra').hidden = !h;
    renderSwatches();
    $('habitDialog').showModal();
    setTimeout(() => $('habitName').focus(), 0);
  }
  function moveHabit(dir) {
    const list = habitsFor(ymKey(view.y, view.m));
    const i = list.findIndex((x) => x.id === editing.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((h, k) => { if (h.order !== k) { h.order = k; saveHabit(h); } });
    editing = list[j];
    toast(dir < 0 ? '已上移' : '已下移');
  }

  // ---------- 同步 UI ----------
  const STATE_TEXT = { idle: '本機模式', loggedout: '本機模式', syncing: '同步中…', ok: '已同步', offline: '離線中', error: '同步錯誤' };
  function renderSync() {
    const c = Y.cfg();
    const st = Y.state;
    const btn = $('syncBtn');
    btn.dataset.state = c.token ? st : 'local';
    let text = c.token ? STATE_TEXT[st] || '已同步' : (S.meta.lastUser ? '未登入' : '本機模式');
    if ((Y.gas || Y.desktop) && c.token && st === 'ok') text = '已存到雲端';
    if (Y.desktop && !c.token) text = '未連線雲端';
    if (Y.gas && (st === 'idle' || st === 'loggedout')) text = '連線中…';
    if (c.token && st === 'ok' && S.pendingCount()) text = '待同步';
    $('syncText').textContent = text;
    btn.title = Y.lastError || (Y.gas ? '資料存在 Google 雲端硬碟' : c.token ? `已登入 ${c.username}` : '登入以同步到其他裝置');
    if ($('syncDialog').open) fillSyncDialog();
  }
  function fillSyncDialog() {
    const c = Y.cfg();
    const logged = !!c.token;
    $('syncLoggedIn').hidden = !logged;
    $('syncLoggedOut').hidden = logged || Y.desktop;
    $('deskConnect').hidden = logged || !Y.desktop;
    if (Y.desktop && !logged) $('syncTitle').textContent = '連線 Google 雲端硬碟';
    if (logged) {
      $('syncUser').textContent = c.username || '你的 Google 帳號';
      $('syncServerShow').textContent = c.server;
      const cloud = Y.gas || Y.desktop;
      $('syncServerLine').hidden = cloud;
      $('syncDriveLine').hidden = !cloud;
      $('syncUserLine').hidden = Y.desktop;
      $('logoutBtn').hidden = Y.gas;
      $('logoutBtn').textContent = Y.desktop ? '中斷連線' : '登出';
      $('syncTitle').textContent = cloud ? 'Google 雲端同步' : '同步帳號';
      $('syncUserLabel').textContent = Y.gas ? 'Google 帳號：' : '已登入：';
      $('syncLast').textContent = S.meta.lastSync ? new Date(S.meta.lastSync).toLocaleString('zh-TW') : '—';
      $('syncPending').textContent = S.pendingCount();
      $('syncErr2').textContent = Y.state === 'error' || Y.state === 'offline' ? Y.lastError : '';
    }
  }
  function openSyncDialog() {
    if (Y.gas && !S.meta.googleUser) {
      Y.info().then((info) => {
        S.setMeta({ googleUser: info.user, driveFolderUrl: info.folderUrl });
        $('syncDriveLink').href = info.folderUrl;
        fillSyncDialog();
      }).catch(() => {});
    }
    if (S.meta.driveFolderUrl) $('syncDriveLink').href = S.meta.driveFolderUrl;
    const c = Y.cfg();
    $('syncServer').value = c.server;
    $('syncUsername').value = c.username || S.meta.lastUser || '';
    $('syncPassword').value = '';
    $('syncErr').textContent = '';
    if (Y.desktop) {
      $('deskUrl').value = S.meta.gasUrl || '';
      $('deskKey').value = '';
      $('deskErr').textContent = Y.state === 'loggedout' ? Y.lastError : '';
      $('syncDriveLink').removeAttribute('href');
    }
    fillSyncDialog();
    $('syncDialog').showModal();
  }
  async function doLogin(register) {
    const server = $('syncServer').value.trim();
    const user = $('syncUsername').value.trim();
    const pw = $('syncPassword').value;
    const err = $('syncErr');
    if (!/^https?:\/\//i.test(server)) { err.textContent = '請輸入伺服器網址（http:// 或 https:// 開頭）'; return; }
    if (!user || pw.length < 6) { err.textContent = '請輸入帳號，密碼至少 6 個字元'; return; }
    err.textContent = register ? '註冊中…' : '登入中…';
    try {
      const name = await Y.login(server, user, pw, register);
      $('syncDialog').close();
      toast(register ? `歡迎 ${name}！已開始同步` : `已登入 ${name}，資料同步中`);
    } catch (e) {
      err.textContent = e instanceof TypeError ? '連不到伺服器，請確認網址' : e.message;
    }
  }

  // ---------- 設定 ----------
  function renderSettings() {
    $('desktopKeyField').hidden = !Y.gas;
    $('keyBox').hidden = true;
    $('showKeyRow').hidden = false;
    const cover = S.get('s:cover') || 'pink';
    document.querySelectorAll('#covers button').forEach((b) => b.classList.toggle('on', b.dataset.cover === cover));
    const archived = allHabits().filter((h) => h.end);
    $('archivedList').innerHTML = archived.length
      ? archived.map((h) => `<li><span class="hl" style="--hc:${esc(h.color)}">${esc(h.name)}</span><small>（${esc(h.end)} 起停用）</small><button type="button" class="btn small" data-restore="${h.id}">恢復</button></li>`).join('')
      : '<li class="muted">沒有</li>';
  }

  // 自訂確認視窗：ask(訊息) → Promise<boolean>；ask(訊息, true) 只有「確定」
  function ask(msg, alertOnly) {
    const d = $('askDialog');
    $('askText').textContent = msg;
    $('askNo').hidden = !!alertOnly;
    d.returnValue = '';
    d.showModal();
    return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'yes'), { once: true }));
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  // ---------- 事件 ----------
  function goMonth(delta) {
    view = delta === 0 ? (() => { const t = today(); return { y: t.y, m: t.m }; })() : shiftMonth(view.y, view.m, delta);
    scrollToToday = true;
    closePopover();
    render();
  }
  $('prevMonth').onclick = () => goMonth(-1);
  $('nextMonth').onclick = () => goMonth(1);
  $('todayBtn').onclick = () => goMonth(0);

  $('toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('.tool');
    if (!b) return;
    tool = b.dataset.tool;
    S.setMeta({ tool });
    renderTool();
  });

  const sheet = $('sheet');
  let longPressTimer = null;
  let suppressClick = false;
  sheet.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { openHabitDialog(ed.dataset.edit); return; }
    const td = e.target.closest('td.cell');
    if (td) { closePopover(); applyTool(td); }
  });
  sheet.addEventListener('contextmenu', (e) => {
    const td = e.target.closest('td.cell');
    if (!td) return;
    e.preventDefault();
    openPopover(td, false);
  });
  sheet.addEventListener('pointerdown', (e) => {
    const td = e.target.closest('td.cell');
    if (!td || e.pointerType === 'mouse') return;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(() => { suppressClick = true; openPopover(td, false); }, 480);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => sheet.addEventListener(ev, () => clearTimeout(longPressTimer)));
  $('sheetWrap').addEventListener('scroll', () => { clearTimeout(longPressTimer); if (popTarget) closePopover(); }, { passive: true });

  sheet.addEventListener('change', (e) => {
    if (!e.target.classList.contains('goal')) return;
    S.set(`g:${ymKey(view.y, view.m)}:${e.target.dataset.h}`, e.target.value.trim() || null);
  });
  sheet.addEventListener('focusout', () => setTimeout(() => { if (pendingRender) render(); }, 0));
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('goal')) e.target.blur(); });

  const motto = $('motto');
  motto.addEventListener('change', () => S.set('m:' + ymKey(view.y, view.m), motto.value.trim() || null));
  motto.addEventListener('keydown', (e) => { if (e.key === 'Enter') motto.blur(); });
  motto.addEventListener('blur', () => setTimeout(() => { if (pendingRender) render(); }, 0));

  // 格子選單
  $('popover').addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (!b || !popTarget) return;
    S.set(targetKey(), b.dataset.set || null);
    closePopover();
  });
  $('popText').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!popTarget) return;
    const v = $('popInput').value.trim();
    S.set(targetKey(), v ? 't:' + v : null);
    closePopover();
  });
  document.addEventListener('pointerdown', (e) => {
    if (popTarget && !e.target.closest('#popover') && !e.target.closest('td.picking')) closePopover();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePopover();
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) || document.querySelector('dialog[open]');
    if (typing) return;
    if (e.key === 'ArrowLeft' && e.altKey) goMonth(-1);
    if (e.key === 'ArrowRight' && e.altKey) goMonth(1);
  });

  // 習慣
  $('addHabit').onclick = () => openHabitDialog(null);
  $('emptyAdd').onclick = () => openHabitDialog(null);
  $('emptyLogin').onclick = openSyncDialog;
  $('emptySample').onclick = () => {
    const ym = ymKey(view.y, view.m);
    const base = allHabits().reduce((mx, h) => Math.max(mx, h.order || 0), -1) + 1;
    SAMPLE.forEach(([name, color], i) => saveHabit({ id: newId() + i, name, color, order: base + i, start: ym, end: null }));
    toast('已加入範例習慣，點名稱可以修改');
  };
  $('habitColors').addEventListener('click', (e) => {
    const b = e.target.closest('[data-color]');
    if (!b) return;
    editColor = b.dataset.color;
    renderSwatches();
  });
  $('habitDialog').addEventListener('close', () => {
    if ($('habitDialog').returnValue !== 'ok') return;
    const name = $('habitName').value.trim();
    if (!name) return;
    if (editing) {
      saveHabit(Object.assign({}, editing, { name, color: editColor }));
    } else {
      const order = allHabits().reduce((mx, h) => Math.max(mx, h.order || 0), -1) + 1;
      saveHabit({ id: newId(), name, color: editColor, order, start: ymKey(view.y, view.m), end: null });
    }
  });
  $('habitUp').onclick = () => moveHabit(-1);
  $('habitDown').onclick = () => moveHabit(1);
  $('habitArchive').onclick = async () => {
    const nx = shiftMonth(view.y, view.m, 1);
    if (!await ask(`「${editing.name}」從 ${nx.y} 年 ${nx.m} 月起不再顯示，之前的打卡紀錄會保留。確定嗎？`)) return;
    saveHabit(Object.assign({}, editing, { end: ymKey(nx.y, nx.m) }));
    $('habitDialog').close('cancel');
    toast('已停用，可以在「設定」恢復');
  };
  $('habitDelete').onclick = async () => {
    if (!await ask(`確定要刪除「${editing.name}」嗎？\n所有月份都不會再顯示這個習慣。\n（只想從下個月不再打卡的話，請用「下個月起停用」）`)) return;
    S.set('h:' + editing.id, null);
    $('habitDialog').close('cancel');
    toast('已刪除');
  };

  // 同步
  $('syncBtn').onclick = openSyncDialog;
  $('loginBtn').onclick = () => doLogin(false);
  $('registerBtn').onclick = () => doLogin(true);
  $('syncPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doLogin(false); } });
  $('syncNow').onclick = () => Y.sync().then(fillSyncDialog);
  $('logoutBtn').onclick = async () => {
    if (!await ask('確定要登出嗎？這台裝置上的資料會保留，但不再同步。')) return;
    await Y.logout(false);
    $('syncDialog').close();
    toast('已登出');
  };
  let wasReady = Y.ready;
  Y.onChange(() => {
    renderSync();
    if (!wasReady && Y.ready) { wasReady = true; scrollToToday = true; render(); }
  });

  // 桌面版：連線
  $('deskConnectBtn').onclick = async () => {
    const err = $('deskErr');
    err.textContent = '連線中…';
    $('deskConnectBtn').disabled = true;
    try {
      await Y.connectDesktop($('deskUrl').value, $('deskKey').value);
      $('syncDialog').close();
      toast('已連線，資料和網頁版同步');
    } catch (e) {
      err.textContent = e.message;
    } finally {
      $('deskConnectBtn').disabled = false;
    }
  };
  $('deskKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('deskConnectBtn').click(); } });

  // 網頁版：顯示桌面版連線碼
  async function showKey(regenerate) {
    try {
      const r = await Y.desktopKey(regenerate);
      $('keyInput').value = r.key;
      $('keyBox').hidden = false;
      $('showKeyRow').hidden = true;
      if (regenerate) toast('已換新的連線碼，桌面版要重新輸入');
    } catch (e) { ask('取得連線碼失敗：' + e.message, true); }
  }
  $('showKeyBtn').onclick = () => showKey(false);
  $('regenKeyBtn').onclick = async () => {
    if (await ask('換一組新的連線碼後，舊的會立刻失效，已連線的桌面版要重新輸入。確定嗎？')) showKey(true);
  };
  $('copyKeyBtn').onclick = async () => {
    const input = $('keyInput');
    input.select();
    let ok = false;
    try { await navigator.clipboard.writeText(input.value); ok = true; } catch { try { ok = document.execCommand('copy'); } catch { /* 無法複製 */ } }
    toast(ok ? '已複製連線碼' : '請手動選取後複製');
  };

  // 設定
  $('settingsBtn').onclick = () => { renderSettings(); $('settingsDialog').showModal(); };
  $('covers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cover]');
    if (!b) return;
    S.set('s:cover', b.dataset.cover);
    renderSettings();
  });
  $('archivedList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-restore]');
    if (!b) return;
    const h = allHabits().find((x) => x.id === b.dataset.restore);
    if (h) saveHabit(Object.assign({}, h, { end: null }));
    renderSettings();
  });
  $('exportBtn').onclick = async () => {
    if (Y.desktop) {
      const t0 = today();
      const r = await window.pywebview.api.save_backup(JSON.stringify(S.exportAll(), null, 1), `自律打卡本備份-${t0.y}${pad(t0.m)}${pad(t0.d)}.json`);
      if (r && r.error) ask('備份失敗：' + r.error, true);
      else if (r && r.path) toast('已存成 ' + r.path);
      return;
    }
    if (Y.gas) {
      const t0 = today();
      toast('備份中…');
      try {
        await Y.saveBackup(JSON.stringify(S.exportAll()), `自律打卡本備份-${t0.y}${pad(t0.m)}${pad(t0.d)}.json`);
        toast('已備份到雲端硬碟的「自律打卡本」資料夾');
      } catch (e) { ask('備份失敗：' + e.message, true); }
      return;
    }
    const blob = new Blob([JSON.stringify(S.exportAll(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    const t = today();
    a.href = URL.createObjectURL(blob);
    a.download = `自律打卡本備份-${t.y}${pad(t.m)}${pad(t.d)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('importBtn').onclick = async () => {
    if (!Y.desktop) { $('importFile').click(); return; }
    const r = await window.pywebview.api.open_backup();
    if (!r || r.cancelled) return;
    if (r.error) { ask('匯入失敗：' + r.error, true); return; }
    try {
      const n = S.importAll(JSON.parse(r.text));
      toast(`已匯入 ${n} 筆紀錄`);
      renderSettings();
    } catch (err) { ask('匯入失敗：' + err.message, true); }
  };
  $('importFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const n = S.importAll(JSON.parse(await f.text()));
      toast(`已匯入 ${n} 筆紀錄`);
      renderSettings();
    } catch (err) { ask('匯入失敗：' + err.message, true); }
  };
  $('wipeBtn').onclick = async () => {
    if (Y.desktop && Y.cfg().token) {
      if (!await ask('要清除這台電腦的資料，重新從 Google 雲端硬碟讀取嗎？\n（雲端上的資料不受影響）')) return;
      const keep = { gasUrl: S.meta.gasUrl, gasKey: S.meta.gasKey };
      S.clearAll();
      S.setMeta(keep);
      $('settingsDialog').close();
      Y.sync();
      toast('重新讀取中…');
      return;
    }
    if (Y.gas) {
      if (!await ask('要清除這台裝置的暫存，重新從 Google 雲端硬碟讀取資料嗎？\n（雲端上的資料不受影響）')) return;
      S.clearAll();
      $('settingsDialog').close();
      Y.sync();
      toast('重新讀取中…');
      return;
    }
    if (!await ask('確定要清除這台裝置上的所有資料並登出嗎？\n（已同步到伺服器的資料不受影響）')) return;
    await Y.logout(true);
    $('settingsDialog').close();
    render();
    toast('已清除本機資料');
  };

  // 資料變動 → 重畫
  let rafPending = false;
  S.subscribe(() => {
    renderSync();
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; render(); });
  });

  // 跨日時自動更新「今天」
  let lastDay = today().d;
  setInterval(() => { const d = today().d; if (d !== lastDay) { lastDay = d; render(); } }, 60000);

  // 讓其他分頁的修改也即時出現（同一個瀏覽器開多個分頁時）
  window.addEventListener('storage', (e) => { if (e.key === 'hb.records' || e.key === 'hb.pending') S.mergeFromStorage(); });

  // 桌面版：連結用系統瀏覽器開
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="http"]');
    if (!a || !Y.desktop || !window.pywebview) return;
    e.preventDefault();
    window.pywebview.api.open_url(a.href);
  });

  function start() {
    render();
    renderSync();
    Y.sync();
  }
  if (Y.desktop) {
    render(); // 先顯示「載入中…」
    const boot = async () => {
      let data = null;
      try { const text = await window.pywebview.api.load(); data = text ? JSON.parse(text) : null; } catch (e) { console.error(e); }
      S.hydrate(data, (text) => window.pywebview.api.save(text));
      Y.markHydrated();
      start();
    };
    if (window.pywebview && window.pywebview.api && window.pywebview.api.load) boot();
    else window.addEventListener('pywebviewready', boot, { once: true });
  } else {
    start();
  }

  if ('serviceWorker' in navigator && Y.isHttp && !Y.gas && !Y.desktop) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
