#!/usr/bin/env python3
# 本地预览服务：静态文件 + 链上 API 代理（绕过浏览器跨域 / 沙箱网络限制）
# /txapi/* -> https://apilist.tronscanapi.com/*   /grid/* -> https://api.trongrid.io/*
import os, subprocess, tempfile
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = 8899
PROXIES = (
    ('/txapi/', 'https://apilist.tronscanapi.com/'),
    ('/grid/', 'https://api.trongrid.io/'),
)

def curl_fetch(method, url, body=None):
    cmd = ['curl', '-s', '-m', '60', '--retry', '3', '--retry-delay', '1',
           '-X', method, url, '-w', '\n__HTTP_STATUS__%{http_code}']
    if body is not None:
        cmd += ['-H', 'Content-Type: application/json', '--data', body]
    for attempt in range(3):
        try:
            p = subprocess.run(cmd, capture_output=True, timeout=90)
            out = p.stdout.decode('utf-8', 'replace')
            marker = '\n__HTTP_STATUS__'
            if marker in out:
                payload, status = out.rsplit(marker, 1)
                return int(status.strip() or 502), payload
        except Exception:
            pass
    return 502, '{"error":"proxy fetch failed"}'

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        pass

    def _proxy(self, method):
        for prefix, base in PROXIES:
            if self.path.startswith(prefix):
                url = base + self.path[len(prefix):]
                body = None
                if method == 'POST':
                    ln = int(self.headers.get('Content-Length') or 0)
                    body = self.rfile.read(ln).decode('utf-8') if ln else '{}'
                status, payload = curl_fetch(method, url, body)
                data = payload.encode('utf-8')
                self.send_response(status)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(data)))
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(data)
                return True
        return False

    def do_GET(self):
        if self._proxy('GET'):
            return
        if self.path == '/':
            self.path = '/index.html'
        super().do_GET()

    def do_POST(self):
        if self._proxy('POST'):
            return
        self.send_error(405)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

if __name__ == '__main__':
    os.chdir(ROOT)
    print(f'preview serving {ROOT} on http://localhost:{PORT}', flush=True)
    ThreadingHTTPServer(('0.0.0.0', PORT), Handler).serve_forever()