#!/usr/bin/env python3
"""kb-proxy: OA-desk 知识库认证代理
10087 -> 127.0.0.1:10086 (MrDoc)
透传浏览器 Cookie 并追加内置账号 sessionid，实现免登录嵌入。
"""
import http.server
import http.client

UPSTREAM = ('127.0.0.1', 10086)
SID = 'i15p6b91it0n2jnbvp97khiwdjbfrctc'
HOP = {'transfer-encoding', 'connection', 'content-length', 'keep-alive'}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def _proxy(self, body=None):
        c = http.client.HTTPConnection(*UPSTREAM, timeout=120)
        headers = {k: v for k, v in self.headers.items()
                   if k.lower() not in ('host', 'cookie')}
        headers['Host'] = '%s:%d' % UPSTREAM
        ck = self.headers.get('Cookie', '')
        if 'sessionid=' not in ck:
            ck = (ck + '; ' if ck else '') + 'sessionid=' + SID
        headers['Cookie'] = ck
        try:
            c.request(self.command, self.path, body=body, headers=headers)
            r = c.getresponse()
            data = r.read()
        except Exception as e:
            self.send_error(502, 'kb-proxy upstream error: %s' % e)
            return
        self.send_response(r.status)
        for k, v in r.getheaders():
            if k.lower() in HOP:
                continue
            # 改写上游重定向/资源地址，避免暴露 10086
            if k.lower() == 'location':
                v = v.replace('http://127.0.0.1:10086', 'http://%s:10087' % self.headers.get('Host', '127.0.0.1').split(':')[0])
            self.send_header(k, v)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)

    def do_GET(self):
        self._proxy()

    def do_HEAD(self):
        self._proxy()

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        self._proxy(self.rfile.read(n) if n else None)

    do_PUT = do_POST
    do_DELETE = do_POST
    do_PATCH = do_POST

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    http.server.ThreadingHTTPServer(('0.0.0.0', 10087), Handler).serve_forever()
