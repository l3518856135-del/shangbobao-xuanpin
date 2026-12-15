# -*- coding: utf-8 -*-
"""
上播前·选品体检 —— OCR 本地代理（可选，仅当需要使用“上传图片识别”时运行）

背景：智谱 open.bigmodel.cn 的接口未返回 CORS 响应头，浏览器直连会被拦截。
      本脚本在本机起一个极小的转发服务，让页面可以正常调用；不运行本脚本时，
      工具仍可完整手录使用，不影响任何判定功能。

用法：
    1. 双击运行本文件（或命令行 python ocr_proxy.py）
    2. 保持窗口开启，回到页面点击“上传图片识别”
    3. 用完关掉窗口即可

仅监听 127.0.0.1，不对外网开放；不落盘、不记录任何图片或密钥。
"""
import json
import os
import sys
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8788
TARGET = "https://open.bigmodel.cn/api/paas/v4/chat/completions"
CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Max-Age": "86400",
}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stdout.write("· %s\n" % (fmt % args))

    def _cors(self, code=200, ctype="application/json"):
        self.send_response(code)
        for k, v in CORS.items():
            self.send_header(k, v)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", "0")

    def do_OPTIONS(self):
        self._cors(204)
        self.end_headers()

    def do_GET(self):
        body = json.dumps({"ok": True, "service": "ocr_proxy", "target": TARGET},
                          ensure_ascii=False).encode()
        self.send_response(200)
        for k, v in CORS.items():
            self.send_header(k, v)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        auth = self.headers.get("Authorization", "")
        if not auth:
            self._send(401, {"error": {"message": "缺少 Authorization（请先在页面保存密钥）"}})
            return
        req = urllib.request.Request(TARGET, data=raw, headers={
            "Content-Type": "application/json",
            "Authorization": auth,
        })
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                self._send(r.status, r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            self._send(e.code, e.read().decode("utf-8", "ignore") or "")
        except Exception as e:
            self._send(502, {"error": {"message": "转发失败：%s" % e}})

    def _send(self, code, payload):
        body = payload.encode("utf-8") if isinstance(payload, str) else json.dumps(payload).encode()
        self.send_response(code)
        for k, v in CORS.items():
            self.send_header(k, v)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    print("OCR 本地代理已启动：http://127.0.0.1:%d" % PORT)
    print("保持本窗口开启；用完直接关闭即可。按 Ctrl+C 也可停止。")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    except OSError as e:
        print("启动失败：%s（端口 %d 可能被占用）" % (e, PORT))
        os.system("pause" if os.name == "nt" else "")
