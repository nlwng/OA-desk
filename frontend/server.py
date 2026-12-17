#!/usr/bin/env python3
"""OA-desk 同步服务：静态站点 + 整库 JSON 存储（跨浏览器共享数据）。

API:
  GET  /api/kb       -> {"rev": N, "data": {...}|null}
  GET  /api/kb/rev   -> {"rev": N}
  PUT  /api/kb       body {"baseRev": N, "data": {...}}
                      rev 匹配 -> 200 {"rev": N+1}
                      rev 不匹配 -> 409 {"rev": 当前}
数据文件: kbstore.json（与本文件同目录），原子写（tmp+rename）。
"""
import json
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(ROOT, 'kbstore.json')
MAX_BODY = 8 * 1024 * 1024  # 8MB

_lock = threading.Lock()


def _load_store():
    try:
        with open(STORE, 'r', encoding='utf-8') as f:
            j = json.load(f)
        if isinstance(j, dict) and isinstance(j.get('rev'), int):
            return j['rev'], j.get('data')
    except (OSError, ValueError):
        pass
    return 0, None


def _save_store(rev, data):
    tmp = STORE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump({'rev': rev, 'data': data}, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, STORE)


class Handler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):  # 精简日志
        pass

    # ---- API helpers ----
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        if path == '/api/kb':
            with _lock:
                rev, data = _load_store()
            self._json(200, {'rev': rev, 'data': data})
            return
        if path == '/api/kb/rev':
            with _lock:
                rev, _ = _load_store()
            self._json(200, {'rev': rev})
            return
        SimpleHTTPRequestHandler.do_GET(self)

    def do_PUT(self):
        path = self.path.split('?', 1)[0].split('#', 1)[0]
        if path != '/api/kb':
            self._json(404, {'error': 'not found'})
            return
        try:
            n = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            n = 0
        if n <= 0 or n > MAX_BODY:
            self._json(400, {'error': 'bad size'})
            return
        raw = self.rfile.read(n)
        try:
            req = json.loads(raw.decode('utf-8'))
            base_rev = int(req.get('baseRev', -1))
            data = req['data']
            json.dumps(data)  # 可序列化校验
        except (ValueError, KeyError, TypeError):
            self._json(400, {'error': 'bad json'})
            return
        with _lock:
            cur, _ = _load_store()
            if base_rev != cur:
                self._json(409, {'rev': cur})
                return
            _save_store(cur + 1, data)
            new_rev = cur + 1
        self._json(200, {'rev': new_rev})


def main():
    os.chdir(ROOT)
    srv = ThreadingHTTPServer(('0.0.0.0', 8877), Handler)
    print('serving oa-desk on 0.0.0.0:8877 (api + static)', flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
