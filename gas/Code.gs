/**
 * 31天自律打卡本 — Google Apps Script 網頁應用程式
 * 資料存在 Google 雲端硬碟：網頁應用程式(資料) / 自律打卡本 / 自律打卡本資料.json
 * 部署方式（兩個部署作業，同一份程式）：
 *   1. 網頁版：網頁應用程式，執行身分「我」，存取權「只有我自己」
 *   2. 桌面版用：網頁應用程式，執行身分「我」，存取權「任何人」
 *      → 只接受帶正確「連線碼」的 POST；網頁畫面和其他功能仍然只有擁有者能用
 */

// 「網頁應用程式(資料)/自律打卡本」資料夾的 ID（找不到時會依名稱尋找或自動建立）
var FOLDER_ID = '1phDaqLyYJBXKkcspxsBXCzRmQdr0mZ3K';
var PARENT_FOLDER_NAME = '網頁應用程式(資料)';
var APP_FOLDER_NAME = '自律打卡本';
var DATA_FILE_NAME = '自律打卡本資料.json';
var PAGE_SIZE = 5000;

// 只有部署者本人（用自己的 Google 帳號開啟）才算擁有者
function isOwner_() {
  var active = Session.getActiveUser().getEmail();
  return !!active && active === Session.getEffectiveUser().getEmail();
}
function requireOwner_() {
  if (!isOwner_()) throw new Error('這是私人的打卡本，請用擁有者的 Google 帳號開啟');
}

function doGet() {
  if (!isOwner_()) {
    return HtmlService.createHtmlOutput(
      '<p style="font:16px sans-serif;padding:24px">這是私人的打卡本。<br>請用擁有者的 Google 帳號開啟網頁版的網址；桌面版請在 App 裡輸入連線碼。</p>'
    ).setTitle('自律打卡本');
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('31天自律打卡本')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

// ---------- 雲端硬碟存取 ----------
function getFolder_() {
  try { return DriveApp.getFolderById(FOLDER_ID); } catch (e) { /* 改用名稱尋找 */ }
  var parents = DriveApp.getFoldersByName(PARENT_FOLDER_NAME);
  var parent = parents.hasNext() ? parents.next() : DriveApp.createFolder(PARENT_FOLDER_NAME);
  var apps = parent.getFoldersByName(APP_FOLDER_NAME);
  return apps.hasNext() ? apps.next() : parent.createFolder(APP_FOLDER_NAME);
}

function getDataFile_() {
  var props = PropertiesService.getUserProperties();
  var id = props.getProperty('dataFileId');
  if (id) {
    try {
      var f = DriveApp.getFileById(id);
      if (!f.isTrashed()) return f;
    } catch (e) { /* 檔案不見了，重新找 */ }
  }
  var folder = getFolder_();
  var files = folder.getFilesByName(DATA_FILE_NAME);
  var file = files.hasNext()
    ? files.next()
    : folder.createFile(DATA_FILE_NAME, JSON.stringify({ seq: 0, records: {} }), 'application/json');
  props.setProperty('dataFileId', file.getId());
  return file;
}

function loadData_(file) {
  try {
    var d = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
    return { seq: d.seq || 0, records: d.records || {} };
  } catch (e) {
    return { seq: 0, records: {} };
  }
}

// ---------- 合併規則（與網頁端 store.js 相同：最後修改者勝） ----------
function wins_(a, b) {
  if (!b) return true;
  if (a.u !== b.u) return a.u > b.u;
  return JSON.stringify(a.v) > JSON.stringify(b.v);
}

/**
 * 網頁端呼叫：上傳本機修改、取得 cursor 之後其他裝置的修改。
 * @param {string} reqJson {cursor, changes:[{k, v, u}]}
 * @return {string} JSON {changes, cursor, more, accepted, now}
 */
function syncData(reqJson) {
  requireOwner_();
  return JSON.stringify(syncCore_(JSON.parse(reqJson || '{}')));
}

/**
 * 桌面版呼叫：POST {key, cursor, changes}，key 必須等於「連線碼」。
 */
function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var key = PropertiesService.getScriptProperties().getProperty('DESKTOP_KEY');
    if (!key || typeof req.key !== 'string' || req.key !== key) {
      out = { error: '連線碼不正確，請到網頁版「設定 → 桌面版連線碼」重新複製', status: 401 };
    } else {
      out = syncCore_(req);
    }
  } catch (err) {
    out = { error: String((err && err.message) || err), status: 500 };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** 網頁版「設定」裡顯示桌面版連線碼；regenerate = true 會換一組新的（舊的立刻失效） */
function getDesktopKey(regenerate) {
  requireOwner_();
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('DESKTOP_KEY');
  if (!key || regenerate) {
    key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('DESKTOP_KEY', key);
  }
  return JSON.stringify({ key: key });
}

function syncCore_(req) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = Date.now();
    var file = getDataFile_();
    var data = loadData_(file);
    var changes = Array.isArray(req.changes) ? req.changes : [];
    var accepted = 0;
    for (var i = 0; i < changes.length; i++) {
      var c = changes[i];
      if (!c || typeof c.k !== 'string' || !c.k || c.k.length > 200) continue;
      if (typeof c.u !== 'number' || !isFinite(c.u)) continue;
      var v = c.v === undefined ? null : c.v;
      if (JSON.stringify(v).length > 10000) continue;
      var u = Math.min(c.u, now + 60000);
      if (wins_({ u: u, v: v }, data.records[c.k])) {
        data.records[c.k] = { v: v, u: u, s: ++data.seq };
        accepted++;
      }
    }
    if (accepted) file.setContent(JSON.stringify(data));

    var cursor = Number(req.cursor) || 0;
    if (cursor > data.seq) cursor = 0; // 資料檔被換過 → 從頭下載
    var out = [];
    for (var k in data.records) {
      var r = data.records[k];
      if (r.s > cursor) out.push({ k: k, v: r.v, u: r.u, s: r.s });
    }
    out.sort(function (a, b) { return a.s - b.s; });
    var more = out.length > PAGE_SIZE;
    var page = out.slice(0, PAGE_SIZE);
    return {
      changes: page.map(function (x) { return { k: x.k, v: x.v, u: x.u }; }),
      cursor: more ? page[page.length - 1].s : data.seq,
      more: more,
      accepted: accepted,
      now: Date.now(),
    };
  } finally {
    lock.releaseLock();
  }
}

/** 資料夾資訊（顯示在「同步」視窗） */
function getInfo() {
  requireOwner_();
  var file = getDataFile_();
  return JSON.stringify({
    user: Session.getActiveUser().getEmail(),
    folderUrl: getFolder_().getUrl(),
    fileUrl: file.getUrl(),
    now: Date.now(),
  });
}

/** 把備份 JSON 存成雲端硬碟裡的一個檔案 */
function saveBackup(json, name) {
  requireOwner_();
  var file = getFolder_().createFile(String(name || '自律打卡本備份.json'), json, 'application/json');
  return JSON.stringify({ url: file.getUrl() });
}
