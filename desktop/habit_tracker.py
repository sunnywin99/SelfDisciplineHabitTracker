#!/usr/bin/env python3
"""31天自律打卡本 — 桌面版（Python + pywebview）

- 視窗裡顯示和網頁版相同的打卡本畫面（../web）
- 資料存在電腦裡的檔案（見 data_dir()），沒有網路也能用
- 連線後透過 Google Apps Script「桌面版用」部署作業，和網頁版同步同一份
  Google 雲端硬碟資料（網頁應用程式(資料)/自律打卡本/自律打卡本資料.json）
"""
from __future__ import annotations

import json
import logging
import os
import re
import ssl
import sys
import tempfile
import threading
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

APP_NAME = "自律打卡本"
APP_ID = "HabitTracker"
USER_AGENT_MARK = "HabitTrackerDesktop/1.0"
GAS_URL_RE = re.compile(r"^https://script\.google\.com/(a/[^/]+/)?macros/s/[\w-]+/exec$")


def resource_dir() -> Path:
    """打包後（PyInstaller）資源在 sys._MEIPASS；開發時在專案根目錄。"""
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent


def data_dir() -> Path:
    """各作業系統慣用的應用程式資料夾。可用環境變數 HABIT_TRACKER_DATA 指定。"""
    custom = os.environ.get("HABIT_TRACKER_DATA")
    if custom:
        d = Path(custom)
    elif sys.platform == "win32":
        d = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / APP_ID
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / APP_ID
    else:
        d = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / APP_ID
    d.mkdir(parents=True, exist_ok=True)
    return d


def atomic_write(path: Path, text: str) -> None:
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


log = logging.getLogger("habit_tracker")


def setup_logging() -> Path:
    """錯誤紀錄寫到資料夾裡的 log.txt，方便找出連線問題"""
    path = data_dir() / "log.txt"
    try:
        if path.exists() and path.stat().st_size > 512_000:
            path.unlink()
    except OSError:
        pass
    handler = logging.FileHandler(path, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    return path


def _ssl_contexts():
    """先用系統的憑證；不行再用 certifi 內建的憑證（打包後的程式常缺系統憑證）"""
    yield ssl.create_default_context()
    try:
        import certifi

        yield ssl.create_default_context(cafile=certifi.where())
    except Exception:  # noqa: BLE001
        pass


def _describe(e: BaseException) -> str:
    reason = getattr(e, "reason", None)
    if isinstance(reason, BaseException):
        e = reason
    if isinstance(e, ssl.SSLCertVerificationError):
        return f"安全憑證驗證失敗（{e.verify_message or e}）。若電腦有防毒軟體的「HTTPS 掃描」，請試著暫時關閉"
    if isinstance(e, (TimeoutError, ssl.SSLError)) or "timed out" in str(e):
        return f"連線逾時或加密連線失敗（{e}）"
    if isinstance(e, OSError) and getattr(e, "errno", None) in (11001, -2, -3, 8):
        return f"找不到伺服器，請確認網路（{e}）"
    return f"{type(e).__name__}: {e}"


class Api:
    """提供給網頁端 JavaScript 呼叫：window.pywebview.api.<方法>()"""

    def __init__(self, data_file: Path, allow_any_url: bool = False):
        self._data_file = data_file
        self._lock = threading.Lock()
        self._allow_any_url = allow_any_url
        self.window = None  # 由 main() 設定

    # ---------- 本機資料 ----------
    def load(self) -> str | None:
        with self._lock:
            try:
                return self._data_file.read_text(encoding="utf-8")
            except FileNotFoundError:
                return None

    def save(self, text: str) -> bool:
        json.loads(text)  # 確認是合法 JSON 才寫入，避免存壞
        with self._lock:
            atomic_write(self._data_file, text)
        return True

    # ---------- 同步 ----------
    def gas_post(self, url: str, body: str) -> dict:
        """POST 到 Apps Script 網頁應用程式。回傳 {status, text} 或 {error}。"""
        if not (GAS_URL_RE.match(url or "") or self._allow_any_url):
            return {"error": "網址格式不正確"}
        req = urllib.request.Request(
            url,
            data=body.encode("utf-8"),
            headers={"Content-Type": "text/plain;charset=utf-8", "User-Agent": USER_AGENT_MARK},
            method="POST",
        )
        last = None
        for ctx in _ssl_contexts():
            try:
                # Apps Script 會 302 轉址到 script.googleusercontent.com，urllib 會自動改用 GET 跟過去
                with urllib.request.urlopen(req, timeout=60, context=ctx) as res:
                    return {"status": res.status, "text": res.read().decode("utf-8", "replace")}
            except urllib.error.HTTPError as e:
                return {"status": e.code, "text": e.read().decode("utf-8", "replace")}
            except Exception as e:  # noqa: BLE001
                last = e
                log.warning("連線失敗：%r", e)
                cert_problem = isinstance(getattr(e, "reason", e), ssl.SSLCertVerificationError)
                if not cert_problem:
                    break  # 不是憑證問題，換憑證也沒用
        return {"error": "無法連線：" + _describe(last)}

    # ---------- 備份 ----------
    def save_backup(self, text: str, filename: str) -> dict:
        import webview

        try:
            result = self.window.create_file_dialog(
                webview.SAVE_DIALOG, directory=str(Path.home()), save_filename=filename
            )
            if not result:
                return {"cancelled": True}
            path = Path(result if isinstance(result, str) else result[0])
            atomic_write(path, text)
            return {"path": str(path)}
        except Exception as e:  # noqa: BLE001
            return {"error": str(e)}

    def open_backup(self) -> dict:
        import webview

        try:
            result = self.window.create_file_dialog(
                webview.OPEN_DIALOG, directory=str(Path.home()), file_types=("備份檔 (*.json)", "所有檔案 (*.*)")
            )
            if not result:
                return {"cancelled": True}
            path = Path(result if isinstance(result, str) else result[0])
            return {"text": path.read_text(encoding="utf-8")}
        except Exception as e:  # noqa: BLE001
            return {"error": str(e)}

    def open_url(self, url: str) -> bool:
        if re.match(r"^https?://", url or ""):
            webbrowser.open(url)
            return True
        return False


def main() -> None:
    import webview

    web_index = resource_dir() / "web" / "index.html"
    if not web_index.exists():
        sys.exit(f"找不到畫面檔案：{web_index}")

    log_path = setup_logging()
    log.info("啟動，畫面：%s，資料：%s", web_index, data_dir())
    api = Api(data_dir() / "data.json", allow_any_url=bool(os.environ.get("HABIT_TRACKER_ALLOW_ANY_URL")))
    window = webview.create_window(
        "31天自律打卡本",
        # 直接開本機檔案；網址最後的 #desktop 讓網頁知道自己是桌面版
        url=web_index.as_uri() + "#desktop",
        js_api=api,
        width=1320,
        height=840,
        min_size=(480, 520),
        background_color="#F7C6D3",
        text_select=True,
    )
    api.window = window
    webview.start(
        private_mode=False,
        storage_path=str(data_dir() / "webview"),
        debug=bool(os.environ.get("HABIT_TRACKER_DEBUG")),
    )


if __name__ == "__main__":
    main()
