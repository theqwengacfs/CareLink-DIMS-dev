#!/usr/bin/env python3
"""
CareLink C-DIMS v6 — Full Native Windows Desktop Application
Self-contained Python application bundling PyInstaller resource paths, local HTTP server,
and Microsoft Edge WebView2 native desktop window. Loads LOMAMO-CareLink-DIMS-v6.0.html
locally with zero internet dependency and zero connection refused errors.
"""

import os
import sys
import threading
import time
import http.server
import socketserver
import webview

PORT = 8000

def get_resource_path(relative_path):
    try:
        base_path = sys._MEIPASS
    except Exception:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, relative_path)

def start_server():
    v6_path = get_resource_path("v6")
    if not os.path.exists(v6_path):
        v6_path = os.path.abspath("v6")

    try:
        os.chdir(v6_path)
    except Exception:
        pass

    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, format, *args):
            pass

    try:
        with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
            httpd.serve_forever()
    except Exception as e:
        print("Server error:", e)

if __name__ == '__main__':
    server_thread = threading.Thread(target=start_server, daemon=True)
    server_thread.start()
    time.sleep(0.6)

    url = f"http://127.0.0.1:{PORT}/LOMAMO-CareLink-DIMS-v6.0.html"
    window = webview.create_window(
        title="CareLink C-DIMS — Enterprise Clinical & Operational Operating System (Native Desktop)",
        url=url,
        width=1400,
        height=850,
        min_size=(1024, 680),
        resizable=True
    )
    webview.start(debug=False)
