"""Shared application services for HTML routes, REST API, and background media jobs."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

from flask import abort, g

from app_state import MEDIA, app, db, get
from media_jobs import process

jobs = ThreadPoolExecutor(max_workers=1, thread_name_prefix="atelie-media")


def allowed(user, course):
    if user["role"] == "root":
        return (
            db()
            .execute(
                """SELECT 1 FROM courses c JOIN trails t ON t.id=c.trail_id
                JOIN formations f ON f.id=t.formation WHERE c.id=? AND f.archived=0""",
                (course,),
            )
            .fetchone()
            is not None
        )
    uid = user["id"]
    return (
        db()
        .execute(
            """SELECT 1 FROM courses c
               JOIN trails t ON t.id=c.trail_id
               JOIN formations f ON f.id=t.formation
               WHERE c.id=? AND f.archived=0
                 AND (
                   EXISTS(SELECT 1 FROM enrollments e WHERE e.user=? AND e.course=c.id)
                   OR EXISTS(SELECT 1 FROM formation_enrollments fe WHERE fe.user=? AND fe.formation=f.id)
                   OR EXISTS(SELECT 1 FROM category_enrollments ce WHERE ce.user=? AND ce.category=f.category)
                   OR EXISTS(
                       SELECT 1 FROM formation_trails ft
                       JOIN formations ff ON ff.id=ft.formation_id
                       WHERE ft.trail_id=t.id AND ff.archived=0 AND (
                           EXISTS(SELECT 1 FROM formation_enrollments fe2 WHERE fe2.user=? AND fe2.formation=ff.id)
                           OR EXISTS(SELECT 1 FROM category_enrollments ce2 WHERE ce2.user=? AND ce2.category=ff.category)
                       )
                   )
                   OR EXISTS(
                       SELECT 1 FROM trail_courses tc
                       JOIN trails tt ON tt.id=tc.trail_id
                       JOIN formation_trails ft2 ON ft2.trail_id=tt.id
                       JOIN formations ff2 ON ff2.id=ft2.formation_id
                       WHERE tc.course_id=c.id AND ff2.archived=0 AND (
                           EXISTS(SELECT 1 FROM formation_enrollments fe3 WHERE fe3.user=? AND fe3.formation=ff2.id)
                           OR EXISTS(SELECT 1 FROM category_enrollments ce3 WHERE ce3.user=? AND ce3.category=ff2.category)
                       )
                   )
                 )""",
            (course, uid, uid, uid, uid, uid, uid, uid),
        )
        .fetchone()
        is not None
    )


def require_course(course_id):
    if not allowed(g.user, course_id):
        abort(404)


def available_formations():
    if "available_formations" not in g:
        uid = g.user["id"]
        g.available_formations = (
            db()
            .execute(
                """SELECT f.* FROM formations f WHERE f.archived=0 AND (?='root' OR (
                    EXISTS(SELECT 1 FROM formation_enrollments fe WHERE fe.user=? AND fe.formation=f.id)
                    OR EXISTS(SELECT 1 FROM category_enrollments ce WHERE ce.user=? AND ce.category=f.category)
                    OR EXISTS(
                        SELECT 1 FROM trails t JOIN courses c ON c.trail_id=t.id
                        JOIN enrollments e ON e.course=c.id WHERE t.formation=f.id AND e.user=?
                    )
                )) ORDER BY f.position, f.id""",
                (g.user["role"], uid, uid, uid),
            )
            .fetchall()
        )
    return g.available_formations


def lesson_context(course_id):
    return (
        db()
        .execute(
            """
            SELECT l.*, m.title AS module_title, COALESCE(s.done, 0) AS done, s.touched
            FROM lessons l
            JOIN modules m ON m.id=l.module_id
            LEFT JOIN study s ON s.lesson=l.id AND s.user=?
            WHERE l.course=?
            ORDER BY m.position, m.id, l.position, l.id
            """,
            (g.user["id"], course_id),
        )
        .fetchall()
    )


def account_stats(user_id):
    xp = db().execute("SELECT COALESCE(SUM(points), 0) FROM xp WHERE user=?", (user_id,)).fetchone()[0]
    days = {row[0] for row in db().execute("SELECT day FROM study_days WHERE user=?", (user_id,))}
    streak = 0
    day = date.today()
    if day.isoformat() not in days:
        day -= timedelta(days=1)
    while day.isoformat() in days:
        streak += 1
        day -= timedelta(days=1)
    return {
        "xp": xp,
        "level": xp // 50 + 1,
        "level_progress": xp % 50,
        "streak": streak,
    }


def run_media_job(job, lesson_id, kind, video):
    with app.app_context():
        with db() as connection:
            connection.execute("UPDATE media_jobs SET status='executando' WHERE id=?", (job,))
        try:
            content = process(kind, video)
            column = "transcript" if kind == "transcript" else "visual_text"
            with db() as connection:
                row = connection.execute(
                    f"UPDATE lessons SET {column}=? WHERE id=? AND video=?",
                    (content, lesson_id, video),
                )
                connection.execute(
                    "UPDATE media_jobs SET status=?, detail=? WHERE id=?",
                    (
                        "concluído" if row.rowcount else "ignorado",
                        "" if row.rowcount else "O vídeo foi substituído.",
                        job,
                    ),
                )
        except Exception as exc:
            with db() as connection:
                connection.execute(
                    "UPDATE media_jobs SET status='erro', detail=? WHERE id=?",
                    (str(exc)[:500], job),
                )


def enqueue_media_job(lesson_id, kind):
    if kind not in {"transcript", "ocr"}:
        raise ValueError("Tipo de processamento inválido.")
    row = get("lessons", lesson_id)
    if not row["video"]:
        raise ValueError("Esta aula não possui vídeo cadastrado.")
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        existing = connection.execute(
            """SELECT id FROM media_jobs WHERE lesson=? AND kind=?
            AND status IN ('na fila', 'executando')""",
            (lesson_id, kind),
        ).fetchone()
        if existing:
            return existing["id"], False
        job_id = connection.execute(
            "INSERT INTO media_jobs(lesson, kind, status) VALUES(?, ?, 'na fila')",
            (lesson_id, kind),
        ).lastrowid
    jobs.submit(run_media_job, job_id, lesson_id, kind, row["video"])
    return job_id, True


def parse_prompts(row):
    raw_json = row["prompts_json"] if "prompts_json" in row.keys() else "[]"
    try:
        parsed = json.loads(raw_json or "[]")
        if isinstance(parsed, list) and parsed:
            items = []
            for entry in parsed:
                if isinstance(entry, dict) and str(entry.get("content", "")).strip():
                    items.append(
                        {
                            "id": str(entry.get("id") or uuid4().hex),
                            "title": str(entry.get("title") or "Prompt").strip()[:200],
                            "content": str(entry.get("content") or ""),
                        }
                    )
            if items:
                return items
    except (TypeError, ValueError):
        pass
    legacy = (row["prompt"] or "").strip()
    if legacy:
        return [{"id": "primary", "title": "Prompt da aula", "content": row["prompt"]}]
    return []


def serialize_prompts(prompts_list, fallback_prompt=""):
    if isinstance(prompts_list, list):
        cleaned = []
        for item in prompts_list:
            if not isinstance(item, dict):
                continue
            content = str(item.get("content", "")).strip()
            if not content:
                continue
            title = str(item.get("title") or "Prompt").strip()[:200] or "Prompt"
            cleaned.append({"id": str(item.get("id") or uuid4().hex), "title": title, "content": content})
        if cleaned:
            combined = "\n\n".join(
                f"### {item['title']}\n{item['content']}" if len(cleaned) > 1 else item["content"]
                for item in cleaned
            )
            return json.dumps(cleaned, ensure_ascii=False), combined
        return "[]", ""
    text = (fallback_prompt or "").strip()
    if text:
        return json.dumps([{"id": "primary", "title": "Prompt da aula", "content": text}], ensure_ascii=False), text
    return "[]", ""


def parse_tasks(row):
    """Return normalized structured lesson tasks (supporting Quiz options and plain checklist lines)."""
    raw_json = row["tasks_json"] if "tasks_json" in row.keys() else "[]"
    try:
        parsed = json.loads(raw_json or "[]")
        if isinstance(parsed, list) and parsed:
            items = []
            for idx, entry in enumerate(parsed):
                if not isinstance(entry, dict):
                    continue
                title = str(entry.get("title") or "").strip()[:300]
                if not title:
                    continue
                raw_opts = entry.get("options")
                opts = (
                    [str(o or "").strip()[:300] for o in raw_opts if str(o or "").strip()]
                    if isinstance(raw_opts, list)
                    else []
                )
                kind = "quiz" if len(opts) >= 2 or str(entry.get("kind") or "") == "quiz" else "check"
                try:
                    xp_val = max(0, min(500, int(entry.get("xp") if entry.get("xp") is not None else 20)))
                except (TypeError, ValueError):
                    xp_val = 20
                c_idx_raw = entry.get("correct_index")
                c_idx = None
                if c_idx_raw is not None and not isinstance(c_idx_raw, bool) and str(c_idx_raw).strip() != "":
                    try:
                        c_int = int(c_idx_raw)
                        if 0 <= c_int < len(opts):
                            c_idx = c_int
                    except (TypeError, ValueError):
                        c_idx = None
                items.append(
                    {
                        "id": str(entry.get("id") or str(idx)),
                        "title": title,
                        "subtitle": str(entry.get("subtitle") or "").strip()[:300],
                        "kind": kind,
                        "options": opts,
                        "correct_index": c_idx,
                        "xp": xp_val,
                    }
                )
            if items:
                return items
    except (TypeError, ValueError):
        pass
    lines = [line.strip() for line in (row["tasks"] or "").splitlines() if line.strip()]
    return [
        {
            "id": str(idx),
            "title": line[:300],
            "subtitle": "",
            "kind": "check",
            "options": [],
            "correct_index": None,
            "xp": 10,
        }
        for idx, line in enumerate(lines)
    ]


def serialize_tasks(tasks_list, fallback_tasks=""):
    """Serialize structured tasks_list or plain newline text into (tasks_json, plain_tasks_text)."""
    if isinstance(tasks_list, list):
        cleaned = []
        plain_lines = []
        for idx, item in enumerate(tasks_list):
            if isinstance(item, str):
                title = item.strip()[:300]
                if not title:
                    continue
                cleaned.append(
                    {
                        "id": str(idx),
                        "title": title,
                        "subtitle": "",
                        "kind": "check",
                        "options": [],
                        "correct_index": None,
                        "xp": 20,
                    }
                )
                plain_lines.append(title)
                continue
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()[:300]
            if not title:
                continue
            raw_opts = item.get("options")
            opts = (
                [str(o or "").strip()[:300] for o in raw_opts if str(o or "").strip()]
                if isinstance(raw_opts, list)
                else []
            )
            kind = "quiz" if len(opts) >= 2 else "check"
            try:
                xp_val = max(0, min(500, int(item.get("xp") if item.get("xp") is not None else 20)))
            except (TypeError, ValueError):
                xp_val = 20
            c_idx_raw = item.get("correct_index")
            c_idx = None
            if c_idx_raw is not None and str(c_idx_raw).strip() != "":
                try:
                    c_int = int(c_idx_raw)
                    if 0 <= c_int < len(opts):
                        c_idx = c_int
                except (TypeError, ValueError):
                    c_idx = None
            cleaned.append(
                {
                    "id": str(item.get("id") or uuid4().hex),
                    "title": title,
                    "subtitle": str(item.get("subtitle") or "").strip()[:300],
                    "kind": kind,
                    "options": opts,
                    "correct_index": c_idx,
                    "xp": xp_val,
                }
            )
            plain_lines.append(title)
        if cleaned:
            return json.dumps(cleaned, ensure_ascii=False), "\n".join(plain_lines)
        return "[]", ""
    lines = [line.strip() for line in (fallback_tasks or "").splitlines() if line.strip()]
    return "[]", "\n".join(lines)


def cleanup_orphaned_media(connection, candidate_paths):
    media_root = MEDIA.resolve()
    refs = set()
    checks = (
        ("formations", "cover"),
        ("formations", "mobile_cover"),
        ("trails", "cover"),
        ("courses", "cover"),
        ("courses", "horizontal_cover"),
        ("courses", "copilot_video"),
        ("modules", "cover"),
        ("modules", "copilot_video"),
        ("lessons", "video"),
        ("resources", "path"),
        ("platform_resources", "file_path"),
    )
    for table, column in checks:
        for (value,) in connection.execute(f"SELECT {column} FROM {table} WHERE {column}<>''"):
            refs.add(value)
    for raw in candidate_paths:
        if not raw or raw in refs:
            continue
        try:
            target = Path(raw).resolve()
            if target.is_relative_to(media_root) and target.is_file():
                target.unlink(missing_ok=True)
        except OSError:
            pass


def delete_lesson_records(connection, lesson_id):
    lesson = connection.execute("SELECT video FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lesson:
        return []
    candidates = [lesson["video"]]
    candidates.extend(
        row["path"] for row in connection.execute("SELECT path FROM resources WHERE lesson=?", (lesson_id,))
    )
    for table in ("study", "questions", "xp", "resources", "lesson_uploads", "media_jobs", "connection_reads"):
        connection.execute(f"DELETE FROM {table} WHERE lesson=?", (lesson_id,))
    connection.execute("DELETE FROM subtitle_jobs WHERE lesson_id=?", (lesson_id,))
    connection.execute("DELETE FROM lessons WHERE id=?", (lesson_id,))
    return candidates


def delete_module_records(connection, module_id):
    mod = connection.execute("SELECT cover, copilot_video FROM modules WHERE id=?", (module_id,)).fetchone()
    candidates = [mod["cover"], mod["copilot_video"]] if mod else []
    for (lesson_id,) in connection.execute("SELECT id FROM lessons WHERE module_id=?", (module_id,)).fetchall():
        candidates.extend(delete_lesson_records(connection, lesson_id))
    connection.execute("DELETE FROM modules WHERE id=?", (module_id,))
    return candidates


def delete_course_records(connection, course_id):
    course = connection.execute("SELECT cover, horizontal_cover, copilot_video FROM courses WHERE id=?", (course_id,)).fetchone()
    if not course:
        return []
    candidates = [course["cover"], course["horizontal_cover"], course["copilot_video"]]
    for (lesson_id,) in connection.execute("SELECT id FROM lessons WHERE course=?", (course_id,)).fetchall():
        candidates.extend(delete_lesson_records(connection, lesson_id))
    for (mod_id,) in connection.execute("SELECT id FROM modules WHERE course=?", (course_id,)).fetchall():
        mod = connection.execute("SELECT cover, copilot_video FROM modules WHERE id=?", (mod_id,)).fetchone()
        if mod:
            candidates.extend([mod["cover"], mod["copilot_video"]])
    for table in ("modules", "enrollments", "lesson_uploads", "connection_courses"):
        connection.execute(f"DELETE FROM {table} WHERE course=?", (course_id,))
    connection.execute("DELETE FROM subtitle_jobs WHERE course_id=?", (course_id,))
    connection.execute("DELETE FROM trail_courses WHERE course_id=?", (course_id,))
    connection.execute("DELETE FROM courses WHERE id=?", (course_id,))
    return candidates


def delete_trail_records(connection, trail_id):
    trail = connection.execute("SELECT cover FROM trails WHERE id=?", (trail_id,)).fetchone()
    if not trail:
        return []
    candidates = [trail["cover"]]
    for (course_id,) in connection.execute("SELECT id FROM courses WHERE trail_id=?", (trail_id,)).fetchall():
        candidates.extend(delete_course_records(connection, course_id))
    connection.execute("DELETE FROM trail_courses WHERE trail_id=?", (trail_id,))
    connection.execute("DELETE FROM formation_trails WHERE trail_id=?", (trail_id,))
    connection.execute("DELETE FROM trail_sections WHERE trail_id=?", (trail_id,))
    connection.execute("DELETE FROM trails WHERE id=?", (trail_id,))
    return candidates
