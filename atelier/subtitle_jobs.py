"""Persistent background worker queue for subtitle generation and translation with external-folder isolation."""

from __future__ import annotations

import logging
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path

from fs_sync import (
    get_external_course_shadow_dir,
    infer_course_source_folder,
    is_external_folder,
    write_course_manifest,
)
from gpu_backend import detect_gpu_hardware
from subtitle_generator import detect_autosubs_exe, generate_subtitle_for_video
from subtitle_translator import detect_lesson_subtitle_tracks, translate_lesson_srt

logger = logging.getLogger(__name__)

_STATE_LOCK = threading.Lock()
_WAKE_COND = threading.Condition(_STATE_LOCK)
_WORKER_THREAD: threading.Thread | None = None
_WORKER_DB_PATH: Path | None = None
_WORKER_MEDIA_DIR: Path | None = None
_PAUSED = False
_CANCEL_REQUESTED_IDS: set[int] = set()
_CANCEL_ACTIVE = False
_ACTIVE_JOB_ID: int | None = None
_ACTIVE_JOB_STARTED_AT: float | None = None
_RECENT_DURATIONS: list[float] = []


_VALID_PROVIDERS = {"argos_offline", "google_free", "google_official", "openai_gpt", "deepseek"}
_VALID_GPU_MODES = {"auto", "gpu", "cpu"}
_VALID_ENGINES = {"auto", "autosubs", "whisper_cpp", "faster_whisper"}


def _mask_secret(raw_key: str) -> str:
    return f"••••{raw_key[-4:]}" if len(raw_key) >= 4 else ("••••" if raw_key else "")


def get_subtitle_settings(connection, include_secret: bool = False) -> dict:
    rows = {
        r["key"]: r["value"]
        for r in connection.execute("SELECT key, value FROM platform_settings").fetchall()
    }
    configured_exe = rows.get("autosubs_exe_path", "").strip()
    detected_exe = detect_autosubs_exe(configured_exe)
    provider = rows.get("subtitle_translate_provider", "google_free")
    if provider not in _VALID_PROVIDERS:
        provider = "google_free"
    raw_google_key = rows.get("google_translate_api_key", "")
    raw_openai_key = rows.get("openai_api_key", "")
    raw_deepseek_key = rows.get("deepseek_api_key", "")
    gpu_mode = (rows.get("autosubs_gpu_mode", "auto") or "auto").strip().lower()
    if gpu_mode not in _VALID_GPU_MODES:
        gpu_mode = "auto"
    engine_pref = (rows.get("autosubs_engine", "auto") or "auto").strip().lower()
    if engine_pref not in _VALID_ENGINES:
        engine_pref = "auto"
    res = {
        "autosubs_exe_path": configured_exe,
        "autosubs_detected_path": detected_exe,
        "autosubs_available": bool(detected_exe),
        "autosubs_model": rows.get("autosubs_model", "small") or "small",
        "autosubs_lang": rows.get("autosubs_lang", "auto") or "auto",
        "autosubs_gpu_mode": gpu_mode,
        "autosubs_engine": engine_pref,
        "subtitle_translate_provider": provider,
        "google_translate_api_key_set": bool(raw_google_key),
        "google_translate_api_key_hint": _mask_secret(raw_google_key),
        "openai_api_key_set": bool(raw_openai_key),
        "openai_api_key_hint": _mask_secret(raw_openai_key),
        "openai_model": rows.get("openai_model", "gpt-4o-mini") or "gpt-4o-mini",
        "deepseek_api_key_set": bool(raw_deepseek_key),
        "deepseek_api_key_hint": _mask_secret(raw_deepseek_key),
        "deepseek_model": rows.get("deepseek_model", "deepseek-chat") or "deepseek-chat",
    }
    if include_secret:
        res["google_translate_api_key"] = raw_google_key
        res["openai_api_key"] = raw_openai_key
        res["deepseek_api_key"] = raw_deepseek_key
    return res


def save_subtitle_settings(connection, data: dict) -> dict:
    mapping = {
        "autosubs_exe_path": str(data.get("autosubs_exe_path") or "").strip(),
        "autosubs_model": str(data.get("autosubs_model") or "small").strip() or "small",
        "autosubs_lang": str(data.get("autosubs_lang") or "auto").strip() or "auto",
        "autosubs_gpu_mode": str(data.get("autosubs_gpu_mode") or "auto").strip().lower() or "auto",
        "autosubs_engine": str(data.get("autosubs_engine") or "auto").strip().lower() or "auto",
        "subtitle_translate_provider": str(data.get("subtitle_translate_provider") or "google_free").strip(),
        "openai_model": str(data.get("openai_model") or "gpt-4o-mini").strip() or "gpt-4o-mini",
        "deepseek_model": str(data.get("deepseek_model") or "deepseek-chat").strip() or "deepseek-chat",
    }
    if mapping["subtitle_translate_provider"] not in _VALID_PROVIDERS:
        mapping["subtitle_translate_provider"] = "google_free"
    if mapping["autosubs_gpu_mode"] not in _VALID_GPU_MODES:
        mapping["autosubs_gpu_mode"] = "auto"
    if mapping["autosubs_engine"] not in _VALID_ENGINES:
        mapping["autosubs_engine"] = "auto"
    for k, v in mapping.items():
        if k in data:
            connection.execute(
                "INSERT INTO platform_settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (k, v),
            )
    for key_field, clear_field in (
        ("google_translate_api_key", "clear_google_translate_api_key"),
        ("openai_api_key", "clear_openai_api_key"),
        ("deepseek_api_key", "clear_deepseek_api_key"),
    ):
        if data.get(clear_field):
            connection.execute("DELETE FROM platform_settings WHERE key=?", (key_field,))
        elif data.get(key_field):
            connection.execute(
                "INSERT INTO platform_settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key_field, str(data[key_field]).strip()),
            )
    return get_subtitle_settings(connection)


def _ensure_worker_started(db_path: Path, media_dir: Path) -> None:
    global _WORKER_THREAD, _WORKER_DB_PATH, _WORKER_MEDIA_DIR
    with _STATE_LOCK:
        _WORKER_DB_PATH = Path(db_path)
        _WORKER_MEDIA_DIR = Path(media_dir)
        if _WORKER_THREAD is None or not _WORKER_THREAD.is_alive():
            _WORKER_THREAD = threading.Thread(
                target=_worker_loop, name="atelie-subtitle-queue", daemon=True
            )
            _WORKER_THREAD.start()
        _WAKE_COND.notify_all()


def _should_update_lesson_transcript(
    lesson_row,
    course_dir: Path | None,
    shadow_dir: Path | None,
    generated_kind: str,
    target_lang: str,
) -> bool:
    if generated_kind == "generate":
        return True
    clean_tgt = str(target_lang or "").lower().split("-")[0]
    if clean_tgt == "pt":
        return True
    if not (lesson_row["transcript"] or "").strip():
        return True
    tracks = detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir, shadow_dir=shadow_dir)
    has_pt = any(t["lang"] == "pt" for t in tracks)
    return not has_pt


def _resolve_job_dirs(
    conn: sqlite3.Connection,
    course_id: int,
    lesson_row: sqlite3.Row,
    data_dir: Path,
    media_dir: Path,
) -> tuple[Path | None, Path | None]:
    """Return (course_dir, external_shadow_dir). Shadow dir is non-None whenever video/course sits outside Acervo."""
    course_dir = infer_course_source_folder(conn, course_id, media_dir)
    vpath = (lesson_row["video"] or "").strip() if lesson_row else ""
    is_ext = is_external_folder(vpath, conn, data_dir, media_dir) or is_external_folder(
        course_dir, conn, data_dir, media_dir
    )
    if is_ext:
        shadow_dir = get_external_course_shadow_dir(conn, course_id, data_dir, media_dir, create=True)
        return course_dir, shadow_dir
    return course_dir, None


def _process_single_job(
    conn: sqlite3.Connection,
    job_row: sqlite3.Row,
    media_dir: Path,
    data_dir: Path | None = None,
) -> None:
    job_id = job_row["id"]
    lesson_row = conn.execute("SELECT * FROM lessons WHERE id=?", (job_row["lesson_id"],)).fetchone()
    if not lesson_row:
        raise ValueError("Aula não encontrada no banco.")

    resolved_data_dir = data_dir or media_dir.parent
    settings = get_subtitle_settings(conn, include_secret=True)
    course_dir, shadow_dir = _resolve_job_dirs(conn, job_row["course_id"], lesson_row, resolved_data_dir, media_dir)

    def _is_cancelled() -> bool:
        with _STATE_LOCK:
            return _CANCEL_ACTIVE or (job_id in _CANCEL_REQUESTED_IDS)

    last_progress_write = {"ts": 0.0, "pct": -1.0, "label": ""}

    def _update_progress(pct: float, stage_label: str = "") -> None:
        try:
            rounded = round(max(0.0, min(100.0, float(pct))), 1)
            if stage_label and stage_label.strip():
                status_label = stage_label.strip()
            elif job_row["kind"] == "translate":
                s_lbl = (job_row["source_lang"] or "auto").upper()
                t_lbl = (job_row["target_lang"] or "pt").upper()
                status_label = f"Traduzindo {s_lbl} → {t_lbl} ({int(round(rounded))}%)"
            else:
                status_label = f"Gerando legenda ({int(round(rounded))}%)"

            now = time.monotonic()
            changed_stage = status_label != last_progress_write["label"]
            pct_delta = abs(rounded - last_progress_write["pct"])
            if not changed_stage and pct_delta < 0.8 and (now - last_progress_write["ts"]) < 0.45:
                return
            last_progress_write["ts"] = now
            last_progress_write["pct"] = rounded
            last_progress_write["label"] = status_label

            with conn:
                conn.execute(
                    "UPDATE subtitle_jobs SET progress=?, detail=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    (rounded, status_label, job_id),
                )
        except sqlite3.Error:
            pass

    if job_row["kind"] == "generate":
        result = generate_subtitle_for_video(
            lesson_row["video"],
            exe_path=settings["autosubs_exe_path"],
            model=job_row["model"] or settings["autosubs_model"],
            lang=job_row["source_lang"] or settings["autosubs_lang"],
            output_dir=shadow_dir,
            allow_fallback=True,
            gpu_mode=settings.get("autosubs_gpu_mode", "auto"),
            engine_preference=settings.get("autosubs_engine", "auto"),
            cancel_check=_is_cancelled,
            progress_cb=_update_progress,
        )
    elif job_row["kind"] == "translate":
        result = translate_lesson_srt(
            lesson_row,
            course_dir=course_dir,
            shadow_dir=shadow_dir,
            output_dir=shadow_dir,
            source_file=job_row["source_file"],
            source_lang=job_row["source_lang"] or "auto",
            target_lang=job_row["target_lang"] or "pt",
            provider=job_row["provider"] or settings["subtitle_translate_provider"],
            google_api_key=settings.get("google_translate_api_key", ""),
            openai_api_key=settings.get("openai_api_key", ""),
            openai_model=settings.get("openai_model", "gpt-4o-mini"),
            deepseek_api_key=settings.get("deepseek_api_key", ""),
            deepseek_model=settings.get("deepseek_model", "deepseek-chat"),
            cancel_check=_is_cancelled,
            progress_cb=_update_progress,
        )
    else:
        raise ValueError(f"Tipo de tarefa inválido: {job_row['kind']}")

    if _is_cancelled():
        raise InterruptedError("Cancelado pelo administrador.")

    with conn:
        if _should_update_lesson_transcript(lesson_row, course_dir, shadow_dir, job_row["kind"], job_row["target_lang"]):
            conn.execute(
                "UPDATE lessons SET transcript=? WHERE id=?",
                (result["content"], lesson_row["id"]),
            )
        resolved_src = str(result.get("source_lang") or job_row["source_lang"] or "").strip().lower()
        conn.execute(
            """UPDATE subtitle_jobs
               SET status='done', progress=100, source_lang=?, output_file=?, detail=?, updated_at=CURRENT_TIMESTAMP
               WHERE id=?""",
            (resolved_src, result.get("srt_path", ""), result.get("detail", "Concluído"), job_id),
        )
        write_course_manifest(conn, job_row["course_id"], media_dir=media_dir)


def _worker_loop() -> None:
    global _ACTIVE_JOB_ID, _ACTIVE_JOB_STARTED_AT, _CANCEL_ACTIVE
    while True:
        with _STATE_LOCK:
            while _PAUSED or _WORKER_DB_PATH is None:
                _WAKE_COND.wait(timeout=1.0)
            db_path = _WORKER_DB_PATH
            media_dir = _WORKER_MEDIA_DIR or (db_path.parent / "arquivos")
            data_dir = db_path.parent

        if not db_path.is_file():
            time.sleep(0.5)
            continue

        job_row = None
        should_wait_idle = False
        try:
            with closing(sqlite3.connect(db_path, timeout=15.0)) as conn:
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA busy_timeout=10000")
                job_row = conn.execute(
                    "SELECT * FROM subtitle_jobs WHERE status='queued' ORDER BY id ASC LIMIT 1"
                ).fetchone()
                if not job_row:
                    should_wait_idle = True
                else:
                    with _STATE_LOCK:
                        if _PAUSED or job_row["id"] in _CANCEL_REQUESTED_IDS:
                            if job_row["id"] in _CANCEL_REQUESTED_IDS:
                                with conn:
                                    conn.execute(
                                        "UPDATE subtitle_jobs SET status='cancelled', detail='Cancelado antes de iniciar.', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                                        (job_row["id"],),
                                    )
                                _CANCEL_REQUESTED_IDS.discard(job_row["id"])
                            should_wait_idle = _PAUSED
                            job_row = None
                        else:
                            _ACTIVE_JOB_ID = job_row["id"]
                            _ACTIVE_JOB_STARTED_AT = time.monotonic()
                            _CANCEL_ACTIVE = False
                    if job_row is not None:
                        with conn:
                            conn.execute(
                                "UPDATE subtitle_jobs SET status='running', progress=5, detail='Processando...', updated_at=CURRENT_TIMESTAMP WHERE id=?",
                                (job_row["id"],),
                            )
                        t0 = time.monotonic()
                        try:
                            _process_single_job(conn, job_row, media_dir, data_dir=data_dir)
                            elapsed = max(0.2, time.monotonic() - t0)
                            with _STATE_LOCK:
                                _RECENT_DURATIONS.append(elapsed)
                                if len(_RECENT_DURATIONS) > 20:
                                    _RECENT_DURATIONS.pop(0)
                        except InterruptedError as exc:
                            with conn:
                                conn.execute(
                                    "UPDATE subtitle_jobs SET status='cancelled', detail=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                                    (str(exc)[:400], job_row["id"]),
                                )
                        except Exception as exc:
                            logger.exception("Subtitle job %s failed", job_row["id"])
                            with conn:
                                conn.execute(
                                    "UPDATE subtitle_jobs SET status='error', detail=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                                    (str(exc)[:500], job_row["id"]),
                                )
                        finally:
                            with _STATE_LOCK:
                                _ACTIVE_JOB_ID = None
                                _ACTIVE_JOB_STARTED_AT = None
                                _CANCEL_ACTIVE = False
                                _CANCEL_REQUESTED_IDS.discard(job_row["id"])
            if should_wait_idle:
                with _STATE_LOCK:
                    _WAKE_COND.wait(timeout=1.0)
        except Exception:
            logger.exception("Subtitle worker loop error")
            time.sleep(1.0)


def enqueue_subtitle_jobs(
    connection: sqlite3.Connection,
    jobs_spec: list[dict],
    db_path: Path,
    media_dir: Path,
    run_sync_if_testing: bool = False,
) -> list[int]:
    created_ids: list[int] = []
    for spec in jobs_spec:
        cur = connection.execute(
            """INSERT INTO subtitle_jobs(
                   course_id, lesson_id, kind, status, provider, model,
                   source_lang, target_lang, source_file, detail
               ) VALUES(?, ?, ?, 'queued', ?, ?, ?, ?, ?, 'Na fila')""",
            (
                int(spec["course_id"]),
                int(spec["lesson_id"]),
                str(spec["kind"]),
                str(spec.get("provider") or ""),
                str(spec.get("model") or ""),
                str(spec.get("source_lang") or ""),
                str(spec.get("target_lang") or ""),
                str(spec.get("source_file") or ""),
            ),
        )
        created_ids.append(cur.lastrowid)

    if run_sync_if_testing:
        data_dir = Path(db_path).parent
        for jid in created_ids:
            jrow = connection.execute("SELECT * FROM subtitle_jobs WHERE id=?", (jid,)).fetchone()
            if not jrow:
                continue
            connection.execute("UPDATE subtitle_jobs SET status='running', progress=5, detail='Processando...' WHERE id=?", (jid,))
            try:
                _process_single_job(connection, jrow, media_dir, data_dir=data_dir)
            except Exception as exc:
                connection.execute(
                    "UPDATE subtitle_jobs SET status='error', detail=? WHERE id=?",
                    (str(exc)[:500], jid),
                )
        return created_ids

    _ensure_worker_started(db_path, media_dir)
    return created_ids


def pause_subtitle_queue() -> None:
    global _PAUSED
    with _STATE_LOCK:
        _PAUSED = True
        _WAKE_COND.notify_all()


def resume_subtitle_queue(db_path: Path, media_dir: Path) -> None:
    global _PAUSED
    with _STATE_LOCK:
        _PAUSED = False
    _ensure_worker_started(db_path, media_dir)


def cancel_subtitle_queue(connection: sqlite3.Connection, job_id: int | None = None) -> int:
    global _CANCEL_ACTIVE
    with _STATE_LOCK:
        if job_id is not None:
            _CANCEL_REQUESTED_IDS.add(job_id)
            if _ACTIVE_JOB_ID == job_id:
                _CANCEL_ACTIVE = True
        else:
            _CANCEL_ACTIVE = True

    if job_id is not None:
        res = connection.execute(
            "UPDATE subtitle_jobs SET status='cancelled', detail='Cancelado pelo administrador.', updated_at=CURRENT_TIMESTAMP "
            "WHERE id=? AND status='queued'",
            (job_id,),
        )
        return res.rowcount
    res = connection.execute(
        "UPDATE subtitle_jobs SET status='cancelled', detail='Fila cancelada pelo administrador.', updated_at=CURRENT_TIMESTAMP "
        "WHERE status='queued'"
    )
    return res.rowcount


def clear_finished_subtitle_jobs(connection: sqlite3.Connection) -> int:
    res = connection.execute(
        "DELETE FROM subtitle_jobs WHERE status IN ('done', 'error', 'cancelled')"
    )
    return res.rowcount


def get_subtitle_queue_status(connection: sqlite3.Connection) -> dict:
    rows = connection.execute(
        """SELECT j.*, l.title AS lesson_title, c.title AS course_title
           FROM subtitle_jobs j
           LEFT JOIN lessons l ON l.id=j.lesson_id
           LEFT JOIN courses c ON c.id=j.course_id
           ORDER BY CASE WHEN j.status='running' THEN 0 WHEN j.status='queued' THEN 1 ELSE 2 END, j.id DESC
           LIMIT 80"""
    ).fetchall()

    counts = {
        r["status"]: r["cnt"]
        for r in connection.execute(
            "SELECT status, COUNT(*) AS cnt FROM subtitle_jobs GROUP BY status"
        ).fetchall()
    }
    queued_count = int(counts.get("queued", 0))
    running_count = int(counts.get("running", 0))
    done_count = int(counts.get("done", 0))
    error_count = int(counts.get("error", 0))
    cancelled_count = int(counts.get("cancelled", 0))

    with _STATE_LOCK:
        paused = _PAUSED
        active_id = _ACTIVE_JOB_ID
        active_started = _ACTIVE_JOB_STARTED_AT
        avg_sec = (sum(_RECENT_DURATIONS) / len(_RECENT_DURATIONS)) if _RECENT_DURATIONS else 8.0

    elapsed_now = int(round(max(0.0, time.monotonic() - active_started))) if active_started else 0
    remaining = queued_count + running_count
    eta_seconds = int(round(remaining * avg_sec)) if remaining > 0 else 0

    serialized = [
        {
            "id": r["id"],
            "course_id": r["course_id"],
            "course_title": r["course_title"] or f"Curso #{r['course_id']}",
            "lesson_id": r["lesson_id"],
            "lesson_title": r["lesson_title"] or f"Aula #{r['lesson_id']}",
            "kind": r["kind"],
            "status": r["status"],
            "provider": r["provider"],
            "model": r["model"],
            "source_lang": r["source_lang"],
            "target_lang": r["target_lang"],
            "output_file": r["output_file"],
            "progress": float(r["progress"] or 0),
            "detail": r["detail"] or "",
            "elapsed_seconds": elapsed_now if (r["id"] == active_id or r["status"] == "running") else 0,
            "created_at": r["created_at"] or "",
            "updated_at": r["updated_at"] or "",
        }
        for r in rows
    ]
    active_job = next((j for j in serialized if j["status"] == "running"), None)
    total_batch = queued_count + running_count + done_count + error_count
    active_fraction = (float(active_job["progress"]) / 100.0) if active_job else 0.0
    overall_progress = (
        round(min(100.0, ((done_count + error_count + active_fraction) / total_batch) * 100.0), 1)
        if total_batch > 0
        else 0.0
    )
    hw = detect_gpu_hardware(use_cache=True)
    return {
        "paused": paused,
        "active_job": active_job,
        "queued_count": queued_count,
        "running_count": running_count,
        "done_count": done_count,
        "error_count": error_count,
        "cancelled_count": cancelled_count,
        "total_pending": remaining,
        "overall_progress": overall_progress,
        "eta_seconds": eta_seconds,
        "gpu": {
            "vendor": hw.get("vendor", "cpu"),
            "gpu_name": hw.get("gpu_name", "CPU"),
            "backend": hw.get("recommended_backend", "cpu"),
            "has_gpu": bool(hw.get("has_gpu")),
        },
        "jobs": serialized,
    }
