#!/usr/bin/env python3
"""Tiny local endpoint: POST JSON → hdr-settings.json in this folder."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "hdr-settings.json")
PORT = 8766


class Handler(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.end_headers()
        if os.path.isfile(OUT):
            with open(OUT, "rb") as f:
                self.wfile.write(f.read())
        else:
            self.wfile.write(b'{"ok":false,"error":"no settings yet"}')

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception as e:
            self.send_response(400)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))
            return
        data["_savedAt"] = data.get("_savedAt") or __import__("datetime").datetime.now().isoformat(timespec="seconds")
        with open(OUT, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True, "path": OUT}).encode("utf-8"))
        print("[hdr-settings] saved", OUT)

    def log_message(self, fmt, *args):
        print("[hdr-settings]", fmt % args)


if __name__ == "__main__":
    print("HDR settings saver on http://127.0.0.1:%d  →  %s" % (PORT, OUT))
    HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
