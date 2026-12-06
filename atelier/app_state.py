import hmac
import os
import secrets
import sqlite3
from pathlib import Path

from flask import Flask, abort, g, request

from catalog import migrate

ROOT = Path(__file__).parent
DATA = Path(os.environ.get("ATELIER_DATA", ROOT / "dados")).resolve()
PORT = int(os.environ.get("ATELIER_PORT", "8765"))
DATA.mkdir(parents=True, exist_ok=True)
MEDIA = DATA / "arquivos"
MEDIA.mkdir(exist_ok=True)
key = DATA / "session.key"
try:
    with key.open("xb") as target:
        target.write(secrets.token_bytes(32))
except FileExistsError:
    pass

app = Flask(__name__)
app.secret_key = key.read_bytes()
identity = hmac.digest(app.secret_key,os.path.normcase(str(DATA)).encode(),"sha256").hex().encode()


def session_cookie(port):
    return f"atelie_{identity[:20].decode()}_{port}"


app.config.update(SESSION_COOKIE_NAME=session_cookie(PORT), SESSION_COOKIE_SAMESITE="Strict", MAX_FORM_MEMORY_SIZE=4 * 1024**2,
                  TRUSTED_HOSTS=["127.0.0.1","localhost"])
SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, password TEXT, role TEXT);
CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY, title TEXT, trail TEXT, description TEXT, copilot TEXT);
CREATE TABLE IF NOT EXISTS lessons(id INTEGER PRIMARY KEY, course INTEGER REFERENCES courses(id),
    section TEXT, title TEXT, video TEXT, transcript TEXT, prompt TEXT, tasks TEXT);
CREATE TABLE IF NOT EXISTS resources(id INTEGER PRIMARY KEY, lesson INTEGER REFERENCES lessons(id), title TEXT, path TEXT);
CREATE TABLE IF NOT EXISTS study(user INTEGER REFERENCES users(id), lesson INTEGER REFERENCES lessons(id),
    position REAL DEFAULT 0, done INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0, note TEXT DEFAULT '',
    tasks TEXT DEFAULT '', reaction INTEGER DEFAULT 0, touched TEXT, PRIMARY KEY(user,lesson));
"""


def db():
    if "db" not in g:
        g.db = sqlite3.connect(DATA / "biblioteca.sqlite")
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys=ON")
    return g.db


@app.teardown_appcontext
def close_db(_error):
    if "db" in g:
        g.db.close()


with app.app_context():
    db().executescript(SCHEMA)
    migrate(db())


def get(table, identifier):
    row = db().execute(f"SELECT * FROM {table} WHERE id=?", (identifier,)).fetchone()
    if row is None:
        abort(404)
    return row


def fields(*names):
    return tuple(request.form.get(name, "").strip() for name in names)


