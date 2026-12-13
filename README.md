# 31天自律打卡本 · Self-Discipline Habit Tracker

把紙本的「31天自律打卡本」搬到電腦和手機上：每個月一頁，左邊是習慣，右邊 1～31 號打勾、打叉、畫圓點或寫數字，最下面自動算出「總結完成」。

- **網頁版（Google 雲端硬碟版）**：用 Google Apps Script 做成「網頁應用程式」，資料存在自己的 Google 雲端硬碟 `網頁應用程式(資料)/自律打卡本/自律打卡本資料.json`，不需要另外架伺服器。電腦、手機打開同一個網址就會同步。
- **桌面版**（`desktop/`）：Windows / macOS / Linux 應用程式（Electron）
- 自架同步伺服器（`server/`，選用）

## 安裝網頁版（Google 雲端硬碟）

只要做一次：

1. 打開 <https://script.google.com> →「新專案」，把專案名稱改成「自律打卡本」。
2. 左邊的 `程式碼.gs`：全部刪掉，貼上本專案 [`gas/Code.gs`](gas/Code.gs) 的內容。
3. 左邊「檔案」旁的 ＋ →「HTML」，檔名輸入 `Index`（大寫 I），全部內容換成 [`gas/Index.html`](gas/Index.html)。（在 GitHub 打開檔案後，按右上角的「複製」圖示最方便）
4. 按「儲存」💾。
5. 右上角「部署」→「新增部署作業」→ 齒輪選「網頁應用程式」：
   - 執行身分：**我**
   - 誰可以存取：**只有我自己**
   - 按「部署」→「授與存取權」→ 選自己的 Google 帳號。若出現「Google 尚未驗證這個應用程式」，按「進階」→「前往 自律打卡本（不安全）」→「允許」。（這是你自己寫的程式，只會讀寫你自己的雲端硬碟）
6. 複製「網頁應用程式」的網址（`https://script.google.com/macros/s/…/exec`）。電腦加到書籤；手機用瀏覽器打開後「加入主畫面」。

> 第一次使用時，資料檔會自動建立在 `網頁應用程式(資料)/自律打卡本/` 裡。
>
> 以後程式更新時：把新的 `Code.gs`、`Index.html` 貼上 → 「部署」→「管理部署作業」→ 鉛筆圖示 → 版本選「新版本」→「部署」。網址不會變。

**資料**：所有打卡紀錄都在 `自律打卡本資料.json`；「設定 → 匯出備份」會在同一個資料夾再存一份備份檔。每台裝置也會暫存一份，網路不穩時照樣能打卡，連上後自動補上。

## 功能

| | |
|---|---|
| 打卡記號 | ✓ 勾、✗ 叉、● 圓點（習慣的顏色）、數字/時間（如 `8:20`、`10`）、橡皮擦 |
| 「筆」工具列 | 選好筆再點格子；「循環」模式每點一下依序切換 ✓ → ✗ → ● → 空白 |
| 快速選單 | 格子上按右鍵（手機長按）直接選記號 |
| 習慣 | 螢光筆顏色、排序、「下個月起停用」（舊紀錄保留）、刪除 |
| 每月 | 每個習慣的「完成目標」、本月座右銘 |
| 統計 | 今天完成、本月完成率、打卡次數、最長連續天數、每天的總結完成數（全部完成會變成綠色圓圈） |
| 其他 | 5 種封面顏色、匯出/匯入備份、列印 |

✓、● 和數字都算「完成」，✗ 算沒完成。

## 選用：自架同步伺服器

不想用 Google 雲端硬碟的話，也可以自己架伺服器。

### 快速開始（自己電腦試用）

需要 [Node.js](https://nodejs.org/) 18 以上。

```bash
npm start
```

打開 <http://localhost:8787> 就是網頁版。不登入也能用（資料只存在這個瀏覽器）；按右上角「本機模式」→ 註冊帳號，就會開始同步。

### 同步怎麼運作

- 每台裝置都先把資料存在本機，**沒網路也能打卡**，連上後自動同步（修改後約 1 秒、每 30 秒、切回視窗時）。
- 每一格都是獨立紀錄，兩台裝置改不同格子會自動合併；改到同一格時，以**最後修改的**為準。
- 伺服器資料存在 `data/` 資料夾（`users.json` 是帳號、`u_*.json` 是每個人的打卡紀錄），密碼以 scrypt 雜湊保存。

### 架設同步伺服器

要讓手機、公司電腦、家裡電腦都能同步，伺服器必須放在它們都連得到的地方。任選一種：

**A. Docker（任何 VPS、NAS、Zeabur、Fly.io、Railway…）**

```bash
docker build -t habit-tracker .
```

```bash
docker run -d -p 8787:8787 -v habit-data:/data --name habit-tracker habit-tracker
```

> ⚠️ 一定要掛載 `/data` 為永久磁碟（volume），否則重新部署後資料會不見。有些免費主機的磁碟是暫時的，請確認。

**B. 直接用 Node.js**

```bash
PORT=8787 DATA_DIR=/path/to/data node server/server.js
```

上線後請用 **HTTPS**（例如放在 Caddy / Nginx 後面，或使用平台內建的 HTTPS）。

環境變數：

| 名稱 | 預設 | 說明 |
|---|---|---|
| `PORT` | `8787` | 連接埠 |
| `DATA_DIR` | `./data` | 資料存放位置 |
| `ALLOW_REGISTER` | `true` | 自己的帳號都註冊好之後，可設成 `false` 關閉註冊 |

伺服器同時提供網頁版，所以打開伺服器網址就能直接使用。

## 桌面版

> 目前桌面版連線的是自架伺服器；改成連 Google 雲端硬碟會在下一步處理。

開發時直接執行：

```bash
cd desktop && npm install && npm start
```

第一次開啟時，按右上角「本機模式」，填入**伺服器網址**和帳號密碼登入即可同步。

### 產生安裝檔

推送 `v` 開頭的標籤（例如 `v1.0.0`），GitHub Actions 會自動建置 Windows（`.exe` 安裝版與免安裝版）、macOS（`.dmg`）、Linux（`.AppImage`），並放到 GitHub Releases：

```bash
git tag v1.0.0 && git push origin v1.0.0
```

也可以在 GitHub 的 Actions 頁面手動執行「建置」，從該次執行的 Artifacts 下載。

或在自己電腦上建置目前系統的版本：

```bash
cd desktop && npm run dist
```

> macOS 版沒有經過 Apple 簽章，第一次開啟請在 App 上按右鍵 →「打開」。

## 專案結構

```
gas/       Google Apps Script 版（Code.gs + 由 npm run build:gas 產生的 Index.html）
web/       網頁版（純 HTML/CSS/JS，不需編譯）
  js/store.js   本機資料庫（localStorage，每筆紀錄帶修改時間）
  js/sync.js    與伺服器同步
  js/app.js     打卡本畫面與操作
server/    同步伺服器（Node.js，無外部套件）
desktop/   桌面版（Electron，載入 web/）
test/      伺服器測試（npm test）
```

## API

| 路徑 | 說明 |
|---|---|
| `POST /api/register` `{username, password}` | 註冊，回傳 `token` |
| `POST /api/login` `{username, password}` | 登入，回傳 `token` |
| `POST /api/sync` `{cursor, changes:[{k,v,u}]}` | 上傳修改並取得 `cursor` 之後的變更（需 `Authorization: Bearer <token>`） |
| `POST /api/logout` | 讓目前的 token 失效 |
| `GET /api/health` | 健康檢查 |
