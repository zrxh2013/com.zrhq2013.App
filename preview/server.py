#!/usr/bin/env python3
# 8899 预览服务：静态文件 + 链上 API 本地代理（解决浏览器跨域）
# /txapi/* -> https://apilist.tronscanapi.com/*
# /grid/*  -> https://api.trongrid.io/*
import os
import time
import subprocess
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PROXIES = {
    '/txapi/': 'https://apilist.tronscanapi.com/',
    '/grid/': 'https://api.trongrid.io/',
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # 所有响应统一补 CORS 头（已存在则不重复添加）
        if not any(b'access-control-allow-origin' in h.lower() for h in self._headers_buffer):
            self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def _proxy(self, method):
        url = None
        for prefix, target in PROXIES.items():
            if self.path.startswith(prefix):
                url = target + self.path[len(prefix):]
                break
        if url is None:
            self.send_error(404)
            return
        body = b''
        if method == 'POST':
            n = int(self.headers.get('Content-Length') or 0)
            body = self.rfile.read(n) if n else b''
        # 上游对 urllib 的 TLS 握手不兼容，改用 curl 转发
        cmd = ['curl', '-s', '-m', '30', '-i', '-X', method, '-H', 'Expect:', url]
        ct = self.headers.get('Content-Type')
        if ct:
            cmd += ['-H', 'Content-Type: ' + ct]
        if body:
            cmd += ['--data-binary', '@-']
        try:
            raw = None
            for attempt in range(4):
                p = subprocess.run(cmd, input=body, capture_output=True, timeout=40)
                if p.returncode == 0 and b'\r\n\r\n' in p.stdout:
                    raw = p.stdout
                    break
                time.sleep(0.6 * (attempt + 1))
            if raw is None:
                raise RuntimeError('upstream unreachable after retries')
            head, data = raw.split(b'\r\n\r\n', 1)
            # 跳过环境代理 CONNECT / 100 Continue 等前置头块
            while data.startswith(b'HTTP/'):
                head, data = data.split(b'\r\n\r\n', 1)
            lines = head.decode('latin-1').split('\r\n')
            status = int(lines[0].split()[1])
            ctype = 'application/json'
            for l in lines[1:]:
                if l.lower().startswith('content-type:'):
                    ctype = l.split(':', 1)[1].strip()
            self.send_response(status)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            msg = ('{"error":"%s"}' % str(e).replace('"', "'")).encode('utf-8')
            self.send_response(502)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def do_GET(self):
        if self.path.startswith(tuple(PROXIES)):
            self._proxy('GET')
        else:
            super().do_GET()

    def do_POST(self):
        if self.path.startswith(tuple(PROXIES)):
            self._proxy('POST')
        else:
            self.send_error(405)


if __name__ == '__main__':
    os.chdir(ROOT)
    print('preview server (static + chain API proxy) on 0.0.0.0:8899', flush=True)
    ThreadingHTTPServer(('0.0.0.0', 8899), Handler).serve_forever()
