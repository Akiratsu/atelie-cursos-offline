"""Discover this acervo or start its server on the first available local port."""
import errno
import io
import os
import socket
import time
import webbrowser
from contextlib import redirect_stderr
from http.client import HTTPConnection, HTTPException

from werkzeug.serving import ThreadedWSGIServer

HOST = "127.0.0.1"
STATUS_PATH = "/_atelie/instancia"


class LocalServer(ThreadedWSGIServer):
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        super().server_bind()


def find_instance(ports, identity):
    for port in ports:
        conn = HTTPConnection(HOST,port,timeout=.2)
        try:
            conn.request("GET",STATUS_PATH)
            reply = conn.getresponse()
            if reply.status == 200 and reply.read(len(identity)+1) == identity:
                return port
        except (OSError, HTTPException):
            pass
        finally:
            conn.close()
    return None


def lock_instance(file):
    if os.name == "nt":
        import msvcrt
        try:
            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            if error.errno in {errno.EACCES,errno.EAGAIN}:
                return False
            raise
    else:
        import fcntl
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
    return True


def announce(port, already_running=False):
    url = f"http://{HOST}:{port}/"
    print(f"{'Acervo já aberto' if already_running else 'Abra o Ateliê'} em {url}",flush=True)
    if os.environ.get("ATELIER_OPEN_BROWSER") == "1":
        webbrowser.open(url)


def run(app, data, identity, preferred_port, configure):
    if not 1 <= preferred_port <= 65535:
        raise ValueError("ATELIER_PORT deve estar entre 1 e 65535.")
    candidates = range(preferred_port,min(preferred_port+20,65536))
    known_ports = list(dict.fromkeys([*candidates,*range(8765,8785)]))
    with (data / "instancia.lock").open("a+b") as lock:
        for _ in range(20):
            if lock_instance(lock):
                break
            if port := find_instance(known_ports,identity):
                announce(port,already_running=True)
                return
            time.sleep(.25)
        else:
            raise RuntimeError("Este acervo já está sendo aberto ou executado em outra porta.")
        for port in candidates:
            try:
                with redirect_stderr(io.StringIO()):
                    server = LocalServer(HOST,port,app)
            except SystemExit:
                continue
            with server:
                configure(port)
                announce(port)
                server.serve_forever()
            return
        raise RuntimeError("Nenhuma porta livre nas 20 opções a partir de ATELIER_PORT.")
