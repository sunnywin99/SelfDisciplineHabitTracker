"""桌面版 Python 部分的測試：python -m unittest discover -s test"""
import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "desktop"))
import habit_tracker as ht  # noqa: E402


class FakeAppsScript(BaseHTTPRequestHandler):
    """模擬 Apps Script：POST 先 302 轉址，再用 GET 取得結果"""
    last_body = None

    def do_POST(self):
        FakeAppsScript.last_body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        self.send_response(302)
        self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/echo")
        self.end_headers()

    def do_GET(self):
        body = json.dumps({"changes": [], "cursor": 3, "echo": json.loads(FakeAppsScript.last_body)}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


class DesktopApiTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.file = Path(self.tmp.name) / "data.json"

    def tearDown(self):
        self.tmp.cleanup()

    def test_load_save(self):
        api = ht.Api(self.file)
        self.assertIsNone(api.load())
        api.save('{"records": {"h:a": {"v": {"name": "早起"}, "u": 1}}}')
        self.assertIn("早起", api.load())
        with self.assertRaises(ValueError):
            api.save("not json")
        self.assertIn("早起", api.load())  # 壞資料不會覆蓋

    def test_url_validation(self):
        api = ht.Api(self.file)
        self.assertEqual(api.gas_post("https://evil.example.com/exec", "{}"), {"error": "網址格式不正確"})
        self.assertTrue(ht.GAS_URL_RE.match("https://script.google.com/macros/s/AKfycbx-123_abc/exec"))
        self.assertFalse(ht.GAS_URL_RE.match("https://script.google.com/macros/s/abc/dev"))

    def test_gas_post_follows_redirect(self):
        srv = HTTPServer(("127.0.0.1", 0), FakeAppsScript)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            api = ht.Api(self.file, allow_any_url=True)
            r = api.gas_post(f"http://127.0.0.1:{srv.server_port}/exec", json.dumps({"key": "k", "cursor": 0}))
            self.assertEqual(r["status"], 200)
            data = json.loads(r["text"])
            self.assertEqual(data["echo"]["key"], "k")
            self.assertEqual(data["cursor"], 3)
        finally:
            srv.shutdown()

    def test_network_error(self):
        api = ht.Api(self.file, allow_any_url=True)
        r = api.gas_post("http://127.0.0.1:9/exec", "{}")
        self.assertIn("無法連線", r["error"])


if __name__ == "__main__":
    unittest.main()
