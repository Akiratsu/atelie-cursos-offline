import hmac
import io
import os
import re
import secrets
import sqlite3
from functools import wraps
from pathlib import Path

from flask import Response, abort, g, jsonify, redirect, request, send_file, session

from api import api_bp
from app_state import DATA, MEDIA, PORT, ROOT, app, db, fields, get, identity, session_cookie
from mcp_http import mcp_bp
from catalog import named_group
from fs_sync import flush_course_manifest_sync
from local_server import STATUS_PATH, run
from services import allowed, require_course
from uploads import VIDEO, fs_is_file, store_upload, win_long_path

if "api" not in app.blueprints:
    app.register_blueprint(api_bp)
if "mcp_http" not in app.blueprints:
    app.register_blueprint(mcp_bp)

SPA_INDEX = ROOT / "static" / "spa" / "index.html"


def _serve_spa():
    if SPA_INDEX.is_file():
        return Response(
            SPA_INDEX.read_bytes(),
            mimetype="text/html",
            headers={"Cache-Control": "no-store"},
        )
    return (
        "Interface TypeScript não compilada. Execute 'npm run build' em frontend/.",
        503,
        {"Content-Type": "text/plain; charset=utf-8"},
    )


@app.before_request
def check_session():
    if request.path == STATUS_PATH:
        return identity, 200, {"Cache-Control": "no-store", "Content-Type": "text/plain"}
    if request.path == "/mcp":
        return None
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        token = session.get("csrf", "")
        candidate = request.headers.get("X-CSRF-Token") or request.form.get("csrf", "")
        if not token or not hmac.compare_digest(token, candidate):
            if request.path.startswith("/api/"):
                return jsonify(error="Sessão expirada. Recarregue a página."), 403
            abort(403)
    session.setdefault("csrf", secrets.token_hex(24))
    g.user = db().execute(
        "SELECT id, name, role FROM users WHERE id=? AND active=1 AND auth_epoch=?",
        (session.get("user"), session.get("auth_epoch", 0)),
    ).fetchone()


def signed_in(handler):
    @wraps(handler)
    def wrapped(*args, **kwargs):
        if not g.user:
            if request.method == "GET" and not request.path.startswith("/arquivo/"):
                return _serve_spa()
            return redirect("/login")
        return handler(*args, **kwargs)

    return wrapped


def root_only():
    if not g.user or g.user["role"] != "root":
        abort(403)


@app.get("/favicon.ico")
def favicon():
    return "", 204


@app.get("/login")
@app.get("/formacoes")
@app.get("/progresso")
@app.get("/perfil")
@app.get("/configuracoes")
@app.get("/agenda")
@app.get("/assistente")
@app.get("/ebooks")
def spa_pages():
    return _serve_spa()


@app.get("/")
@app.get("/trilha/<int:trail_id>")
@app.get("/grupo/<int:group_id>")
def spa_library(trail_id=None, group_id=None):
    return _serve_spa()


@app.get("/curso/<int:identifier>")
@signed_in
def course(identifier):
    get("courses", identifier)
    require_course(identifier)
    return _serve_spa()


@app.get("/aula/<int:identifier>")
@signed_in
def lesson(identifier):
    row = get("lessons", identifier)
    require_course(row["course"])
    return _serve_spa()


@app.get("/admin")
@app.get("/admin/<path:subpath>")
@signed_in
def admin(subpath=None):
    root_only()
    return _serve_spa()


_TIMECODE_RE = re.compile(r"^\s*(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{1,3})\s*$")


def _norm_vtt_stamp(raw: str) -> str:
    m = _TIMECODE_RE.match(raw)
    if not m:
        return raw.strip().replace(",", ".")
    hours, mins, secs, frac = m.groups()
    h = f"{int(hours or 0):02d}"
    return f"{h}:{mins}:{secs}.{frac.ljust(3, '0')[:3]}"


def _transcript_to_webvtt(raw_text: str) -> str:
    text = (raw_text or "").strip().lstrip("\ufeff")
    if not text or not re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", text):
        return ""
    body = re.sub(r"^WEBVTT[^\n]*\n+", "", text, flags=re.IGNORECASE)
    cues = []
    for block in re.split(r"\r?\n\s*\r?\n", body.strip()):
        lines = [line.strip() for line in block.splitlines() if line.strip()]
        timing_idx = next(
            (idx for idx, line in enumerate(lines) if re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", line)),
            -1,
        )
        if timing_idx == -1:
            continue
        timing_line = lines[timing_idx]
        start_raw, _, rest_raw = timing_line.partition("-->")
        rest_parts = rest_raw.strip().split(None, 1)
        end_raw = rest_parts[0] if rest_parts else ""
        cue_settings = f" {rest_parts[1]}" if len(rest_parts) > 1 else ""
        payload = "\n".join(lines[timing_idx + 1 :]).strip()
        if not payload:
            continue
        cues.append(f"{_norm_vtt_stamp(start_raw)} --> {_norm_vtt_stamp(end_raw)}{cue_settings}\n{payload}")
    if not cues:
        return ""
    return "WEBVTT\n\n" + "\n\n".join(cues) + "\n"


@app.get("/aula/<int:identifier>/legendas.vtt")
@signed_in
def lesson_subtitles_vtt(identifier):
    from fs_sync import get_external_course_shadow_dir, infer_course_source_folder, is_external_folder, win_long_path
    from subtitle_translator import detect_lesson_subtitle_tracks
    from uploads import read_transcript

    row = get("lessons", identifier)
    require_course(row["course"])

    req_track = (request.args.get("track") or "").strip()
    req_lang = (request.args.get("lang") or "").strip().lower()
    req_src = (request.args.get("src") or "").strip().lower()
    raw_sub = ""

    conn = db()
    course_dir = infer_course_source_folder(conn, row["course"], MEDIA)
    is_ext = is_external_folder((row["video"] or "").strip(), conn, DATA, MEDIA) or is_external_folder(
        course_dir, conn, DATA, MEDIA
    )
    shadow_dir = get_external_course_shadow_dir(conn, row["course"], DATA, MEDIA, create=False) if is_ext else None
    disk_tracks = [
        t for t in detect_lesson_subtitle_tracks(row, course_dir=course_dir, shadow_dir=shadow_dir)
        if t["ext"] in {".vtt", ".srt"} or (t["ext"] == ".idx" and t.get("has_paired_sub"))
    ]
    matched = None
    if req_track:
        if req_src == "ext":
            matched = next(
                (t for t in disk_tracks if t["name"].casefold() == req_track.casefold() and t.get("external")),
                None,
            )
        elif req_src == "acervo":
            matched = next(
                (t for t in disk_tracks if t["name"].casefold() == req_track.casefold() and not t.get("external")),
                None,
            )
        if matched is None:
            matched = next(
                (t for t in disk_tracks if t["name"].casefold() == req_track.casefold()),
                None,
            )
    elif req_lang:
        matched = next(
            (t for t in disk_tracks if (t["lang"] or "").lower() == req_lang),
            None,
        )

    def _read_track_content(tr_item: dict) -> str:
        t_path = tr_item["path"]
        if tr_item["ext"] == ".idx":
            from vobsub import extract_vobsub_to_srt

            out_dir = (
                get_external_course_shadow_dir(conn, row["course"], DATA, MEDIA, create=True)
                if is_ext
                else None
            )
            srt_txt, _cache_p, _lg = extract_vobsub_to_srt(
                t_path,
                output_dir=out_dir,
                lang_hint=tr_item.get("lang") or "",
                use_cache=True,
            )
            return srt_txt
        with open(win_long_path(t_path), "rb") as stream:
            return read_transcript(stream)

    if matched and os.path.isfile(win_long_path(matched["path"])):
        try:
            raw_sub = _read_track_content(matched)
        except (OSError, ValueError, RuntimeError):
            raw_sub = ""
    elif not req_track and not req_lang:
        raw_sub = row["transcript"] or ""
        if not re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", raw_sub) and disk_tracks:
            try:
                raw_sub = _read_track_content(disk_tracks[0])
            except (OSError, ValueError, RuntimeError):
                pass

    vtt_text = _transcript_to_webvtt(raw_sub)
    if not vtt_text:
        abort(404)
    return Response(
        vtt_text,
        mimetype="text/vtt; charset=utf-8",
        headers={"Cache-Control": "no-store"},
    )


@app.get("/aula/<int:identifier>/transcricao.txt")
@signed_in
def transcript_file(identifier):
    row = get("lessons", identifier)
    require_course(row["course"])
    if not row["transcript"]:
        abort(404)
    return send_file(
        io.BytesIO(row["transcript"].encode("utf-8")),
        mimetype="text/plain",
        download_name=f"transcricao-aula-{identifier}.txt",
        as_attachment=True,
    )


@app.post("/aula/<int:identifier>/estudo")
@signed_in
def study(identifier):
    """Lightweight beacon endpoint for saving video playback position on pagehide."""
    row = get("lessons", identifier)
    require_course(row["course"])
    (action,) = fields("action")
    if action != "position":
        abort(400)
    try:
        position = float(request.form.get("position", 0))
        if not 0 <= position <= 864000:
            abort(400)
    except ValueError:
        abort(400)
    user = g.user["id"]
    with db() as connection:
        connection.execute("INSERT OR IGNORE INTO study(user, lesson) VALUES(?, ?)", (user, identifier))
        connection.execute(
            "UPDATE study SET position=?, touched=CURRENT_TIMESTAMP WHERE user=? AND lesson=?",
            (position, user, identifier),
        )
        connection.execute("INSERT OR IGNORE INTO study_days VALUES(?, date('now', 'localtime'))", (user,))
        flush_course_manifest_sync(connection, row["course"], media_dir=MEDIA)
    return "", 204


def cover_image(path, size, focus="center"):
    from PIL import Image, ImageOps

    if not path or not fs_is_file(path):
        abort(404)
    centers = {"top": (0.5, 0), "bottom": (0.5, 1), "left": (0, 0.5), "right": (1, 0.5)}
    try:
        with Image.open(win_long_path(path), formats=["JPEG", "PNG", "WEBP"]) as image:
            framed = ImageOps.fit(
                image,
                size,
                Image.Resampling.LANCZOS,
                centering=centers.get(focus, (0.5, 0.5)),
            )
            output = io.BytesIO()
            framed.save(output, format="WEBP")
            output.seek(0)
            return send_file(output, mimetype="image/webp", max_age=0)
    except OSError:
        abort(404)


@app.get("/arquivo/<kind>/<int:identifier>")
@signed_in
def file(kind, identifier):
    resource = None
    if kind == "video":
        lesson_row = get("lessons", identifier)
        require_course(lesson_row["course"])
        path = lesson_row["video"]
    elif kind in {"recurso", "imagem"}:
        resource = get("resources", identifier)
        require_course(get("lessons", resource["lesson"])["course"])
        path = resource["path"]
    elif kind in {"capa", "capa-horizontal"}:
        require_course(identifier)
        course_row = get("courses", identifier)
        if kind == "capa":
            path = course_row["cover"] or course_row["horizontal_cover"]
        else:
            path = course_row["horizontal_cover"] or course_row["cover"]
        size = (607, 1080) if kind == "capa" else (1080, 607)
        return cover_image(path, size, course_row["cover_focus"])
    elif kind == "copiloto-curso":
        require_course(identifier)
        course_row = get("courses", identifier)
        path = course_row["copilot_video"]
    elif kind == "modulo-capa":
        mod_row = get("modules", identifier)
        require_course(mod_row["course"])
        return cover_image(mod_row["cover"], (1080, 607))
    elif kind == "copiloto-modulo":
        mod_row = get("modules", identifier)
        require_course(mod_row["course"])
        path = mod_row["copilot_video"]
    elif kind in {"formacao", "formacao-mobile"}:
        formation = get("formations", identifier)
        if formation["archived"]:
            abort(404)
        uid = g.user["id"]
        if g.user["role"] != "root" and not db().execute(
            """SELECT 1 FROM formations f WHERE f.id=? AND (
                EXISTS(SELECT 1 FROM formation_enrollments fe WHERE fe.user=? AND fe.formation=f.id)
                OR EXISTS(SELECT 1 FROM category_enrollments ce WHERE ce.user=? AND ce.category=f.category)
                OR EXISTS(
                    SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course
                    JOIN trails t ON t.id=c.trail_id WHERE e.user=? AND t.formation=f.id
                )
            )""",
            (identifier, uid, uid, uid),
        ).fetchone():
            abort(404)
        if kind == "formacao":
            return cover_image(formation["cover"] or formation["mobile_cover"], (1080, 607))
        return cover_image(formation["mobile_cover"] or formation["cover"], (607, 1080))
    elif kind == "trilha":
        trail = get("trails", identifier)
        if get("formations", trail["formation"])["archived"]:
            abort(404)
        uid = g.user["id"]
        if g.user["role"] != "root" and not db().execute(
            """SELECT 1 FROM trails t JOIN formations f ON f.id=t.formation WHERE t.id=? AND (
                EXISTS(SELECT 1 FROM formation_enrollments fe WHERE fe.user=? AND fe.formation=f.id)
                OR EXISTS(SELECT 1 FROM category_enrollments ce WHERE ce.user=? AND ce.category=f.category)
                OR EXISTS(
                    SELECT 1 FROM formation_trails ft JOIN formations ff ON ff.id=ft.formation_id
                    WHERE ft.trail_id=t.id AND ff.archived=0 AND (
                        EXISTS(SELECT 1 FROM formation_enrollments fe2 WHERE fe2.user=? AND fe2.formation=ff.id)
                        OR EXISTS(SELECT 1 FROM category_enrollments ce2 WHERE ce2.user=? AND ce2.category=ff.category)
                    )
                )
                OR EXISTS(
                    SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course
                    WHERE e.user=? AND c.trail_id=t.id
                )
            )""",
            (identifier, uid, uid, uid, uid, uid),
        ).fetchone():
            abort(404)
        return cover_image(trail["cover"], (1080, 607))
    elif kind == "plataforma-recurso":
        res = get("platform_resources", identifier)
        path = res["file_path"]
        if not path or not fs_is_file(path):
            abort(404)
        as_attach = request.args.get("download") == "1"
        return send_file(
            Path(win_long_path(path)),
            as_attachment=as_attach,
            download_name=res["file_name"] or Path(path).name,
            conditional=True,
        )
    else:
        abort(404)

    if not path or not fs_is_file(path):
        abort(404)
    if kind == "imagem" and resource is not None:
        from PIL import Image, ImageOps

        if Path(resource["title"]).suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            abort(404)
        try:
            with Image.open(win_long_path(path), formats=["JPEG", "PNG", "WEBP"]) as image:
                if image.width * image.height > 24_000_000:
                    abort(404)
                result = io.BytesIO()
                preview = ImageOps.exif_transpose(image)
                preview.thumbnail((1440, 1440))
                preview.save(result, format="WEBP")
                result.seek(0)
                return send_file(result, mimetype="image/webp")
        except (OSError, Image.DecompressionBombError):
            abort(404)
    return send_file(
        Path(win_long_path(path)),
        conditional=True,
        as_attachment=kind == "recurso",
        download_name=resource["title"] if (kind == "recurso" and resource) else None,
    )


@app.post("/admin/curso/<int:course_id>/envio")
@signed_in
def upload_lesson(course_id):
    root_only()
    course_row = get("courses", course_id)
    token, title, destination = fields("token", "title", "destination")
    if not re.fullmatch(r"[0-9a-f-]{36}", token) or not title or len(title) > 300:
        return jsonify(error="Informe um título e um identificador válidos."), 400
    connection = db()
    lookup = "SELECT lesson FROM lesson_uploads WHERE course=? AND token=?"
    key = (course_id, token)
    prior = connection.execute(lookup, key).fetchone()
    if prior:
        return jsonify(lesson=prior["lesson"])
    item = request.files.get("video")
    if not item or not item.filename:
        return jsonify(error="Selecione um vídeo."), 400
    path = ""
    committed = False
    try:
        path, duration = store_upload(item, "video", VIDEO, measure=True)
        with connection:
            connection.execute("BEGIN IMMEDIATE")
            prior = connection.execute(lookup, key).fetchone()
            if prior:
                return jsonify(lesson=prior["lesson"])
            if destination.startswith("id:") and destination[3:].isdigit():
                module = connection.execute(
                    "SELECT id, title FROM modules WHERE id=? AND course=?",
                    (destination[3:], course_row["id"]),
                ).fetchone()
                if not module:
                    raise ValueError("Escolha um módulo deste curso.")
                module_id, section = module
            elif destination.startswith("name:") and 0 < len(destination[5:].strip()) <= 255:
                section = destination[5:].strip()
                module_id = named_group(connection, "modules", "course", course_id, section)
            else:
                raise ValueError("Escolha um módulo de destino.")
            lesson_id = connection.execute(
                """INSERT INTO lessons(course, section, title, video, transcript, prompt, tasks, module_id, duration, position)
                   SELECT ?, ?, ?, ?, '', '', '', ?, ?, COALESCE(MAX(position), 0)+1 FROM lessons WHERE module_id=?""",
                (course_id, section, title, path, module_id, duration, module_id),
            ).lastrowid
            connection.execute("INSERT INTO lesson_uploads VALUES(?, ?, ?)", (*key, lesson_id))
        committed = True
        return jsonify(lesson=lesson_id), 201
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    except (OSError, sqlite3.Error):
        app.logger.exception("Falha ao salvar vídeo da fila")
        return jsonify(error="Falha ao salvar o vídeo. Tente novamente."), 503
    finally:
        if path and not committed:
            Path(path).unlink(missing_ok=True)


def configure_instance(port):
    from fs_sync import purge_orphaned_media_dir
    from live_sync import start_acervo_live_watcher

    global PORT
    PORT = port
    os.environ["ATELIER_PORT"] = str(port)
    app.config["SESSION_COOKIE_NAME"] = session_cookie(port)
    with app.app_context(), db() as connection:
        connection.execute(
            """UPDATE media_jobs SET status='erro', detail='Servidor reiniciado. Inicie novamente.'
               WHERE status IN ('na fila', 'executando')"""
        )
        connection.execute(
            """UPDATE subtitle_jobs SET status='error', detail='Servidor reiniciado durante o processamento.'
               WHERE status='running'"""
        )
        purge_orphaned_media_dir(connection, MEDIA)
    start_acervo_live_watcher(DATA / "biblioteca.sqlite", DATA, MEDIA)


if __name__ == "__main__":
    run(app, DATA, identity, PORT, configure_instance)
