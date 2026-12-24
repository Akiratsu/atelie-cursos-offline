"""Real-time bidirectional synchronization engine between Windows Explorer Acervo and SQLite."""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from fs_sync import (
    _canon_abs_path,
    _upsert_course_from_disk,
    _upsert_formation_from_disk,
    deduplicate_catalog,
    get_acervo_root,
    get_external_course_shadow_dir,
    is_internal_write_active,
    is_under_dir,
    norm_path_key,
    notify_internal_write,
    purge_orphaned_media_dir,
    restore_from_folder,
    strip_win_long_prefix,
    sync_all_manifests,
    win_long_path,
    write_course_manifest,
    write_formation_manifest,
)
from services import delete_course_records, delete_lesson_records

logger = logging.getLogger(__name__)

_STATUS_LOCK = threading.Lock()
_WATCHER_LOCK = threading.Lock()
_WATCHER_THREAD: threading.Thread | None = None
_STOP_EVENT = threading.Event()

_LIVE_STATE: dict = {
    "enabled": True,
    "running": False,
    "watching_roots": [],
    "last_scan_at": "",
    "last_sync_at": "",
    "last_summary": "",
    "last_error": "",
    "changes_applied": 0,
}

_SKIP_DIR_NAMES = {"__pycache__", ".git", ".venv", "node_modules"}
_SKIP_FILE_SUFFIXES = (".part", ".crdownload", ".tmp")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def is_live_sync_enabled(connection) -> bool:
    row = connection.execute(
        "SELECT value FROM platform_settings WHERE key='acervo_live_sync'"
    ).fetchone()
    if row is None:
        return True
    return str(row["value"] or "1").strip() not in {"0", "false", "off"}


def set_live_sync_enabled(connection, enabled: bool) -> bool:
    val = "1" if enabled else "0"
    connection.execute(
        "INSERT INTO platform_settings(key, value) VALUES('acervo_live_sync', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (val,),
    )
    with _STATUS_LOCK:
        _LIVE_STATE["enabled"] = bool(enabled)
    return bool(enabled)


def get_live_sync_status() -> dict:
    with _STATUS_LOCK:
        return {
            "enabled": bool(_LIVE_STATE["enabled"]),
            "running": bool(_LIVE_STATE["running"]),
            "watching_roots": list(_LIVE_STATE["watching_roots"]),
            "last_scan_at": _LIVE_STATE["last_scan_at"],
            "last_sync_at": _LIVE_STATE["last_sync_at"],
            "last_summary": _LIVE_STATE["last_summary"],
            "last_error": _LIVE_STATE["last_error"],
            "changes_applied": int(_LIVE_STATE["changes_applied"]),
        }


def collect_watched_roots(connection, data_dir: Path, media_dir: Path) -> list[Path]:
    """Return Acervo root plus any active external formation/course source_folders."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    roots: list[Path] = [acervo_root]
    seen_keys = {norm_path_key(acervo_root)}

    for sql in (
        "SELECT source_folder FROM formations WHERE archived=0 AND COALESCE(source_folder,'')<>''",
        "SELECT source_folder FROM courses WHERE COALESCE(source_folder,'')<>''",
    ):
        for (sf,) in connection.execute(sql).fetchall():
            if is_under_dir(sf, media_dir) or is_under_dir(sf, acervo_root):
                continue
            cand = Path(_canon_abs_path(sf))
            key = norm_path_key(cand)
            if key not in seen_keys and cand.is_dir():
                seen_keys.add(key)
                roots.append(cand)
    return roots


def compute_roots_fingerprint(roots: list[Path]) -> dict[str, tuple[int, int]]:
    """Fast os.scandir fingerprint across watched directories to detect Explorer edits."""
    fp: dict[str, tuple[int, int]] = {}
    for root in roots:
        if not os.path.isdir(win_long_path(root)):
            continue
        stack = [Path(strip_win_long_prefix(str(root)))]
        while stack:
            cur = stack.pop()
            try:
                cur_st = os.stat(win_long_path(cur))
                fp[f"d:{norm_path_key(cur)}"] = (int(cur_st.st_mtime_ns), 0)
            except OSError:
                continue
            try:
                with os.scandir(win_long_path(cur)) as it:
                    for entry in it:
                        name = entry.name
                        if name.startswith("__tmp__") or (name.startswith(".") and name not in {"_acervo_meta.json"}):
                            continue
                        if name.casefold() in _SKIP_DIR_NAMES:
                            continue
                        try:
                            if entry.is_dir(follow_symlinks=False):
                                stack.append(Path(entry.path))
                            elif entry.is_file(follow_symlinks=False):
                                low = name.lower()
                                if low.endswith(_SKIP_FILE_SUFFIXES):
                                    continue
                                st = entry.stat(follow_symlinks=False)
                                fp[f"f:{norm_path_key(entry.path)}"] = (int(st.st_mtime_ns), int(st.st_size))
                        except OSError:
                            continue
            except OSError:
                continue
    return fp


def _prune_deleted_explorer_items(connection, acervo_root: Path, media_dir: Path) -> tuple[int, int]:
    """Remove DB records for files/folders explicitly removed from mounted Explorer directories."""
    lessons_pruned = 0
    courses_pruned = 0
    acervo_ready = os.path.isdir(win_long_path(acervo_root)) and (
        (acervo_root / "_acervo_meta.json").is_file()
        or any(
            d.is_dir() and not d.name.startswith((".", "_"))
            for d in acervo_root.iterdir()
        )
    )

    touched_courses: set[int] = set()
    touched_formations: set[int] = set()

    for crow in connection.execute("SELECT id, trail_id, source_folder FROM courses").fetchall():
        cid = crow["id"]
        csf = (crow["source_folder"] or "").strip()
        if not csf or is_under_dir(csf, media_dir):
            continue
        cpath = Path(_canon_abs_path(csf))

        # Prune whole course ONLY if it lived inside acervo_root and was deleted in Explorer
        if not os.path.isdir(win_long_path(cpath)):
            if acervo_ready and is_under_dir(cpath, acervo_root):
                trow = connection.execute("SELECT formation FROM trails WHERE id=?", (crow["trail_id"],)).fetchone()
                delete_course_records(connection, cid)
                courses_pruned += 1
                if trow:
                    touched_formations.add(trow["formation"])
            continue

        # Course folder exists on disk cleanly: check deleted attachments & lesson videos inside cpath
        for rr in connection.execute("SELECT id, path FROM resources WHERE lesson IN (SELECT id FROM lessons WHERE course=?)", (cid,)).fetchall():
            rp = (rr["path"] or "").strip()
            if rp and is_under_dir(rp, cpath) and not os.path.isfile(win_long_path(rp)):
                connection.execute("DELETE FROM resources WHERE id=?", (rr["id"],))
                touched_courses.add(cid)

        for lr in connection.execute("SELECT id, video FROM lessons WHERE course=?", (cid,)).fetchall():
            vp = (lr["video"] or "").strip()
            if vp and is_under_dir(vp, cpath) and not os.path.isfile(win_long_path(vp)):
                delete_lesson_records(connection, lr["id"])
                lessons_pruned += 1
                touched_courses.add(cid)

    for cid in touched_courses:
        if connection.execute("SELECT 1 FROM courses WHERE id=?", (cid,)).fetchone():
            write_course_manifest(connection, cid, media_dir=media_dir)
    for fid in touched_formations:
        write_formation_manifest(connection, fid, media_dir=media_dir)

    return lessons_pruned, courses_pruned


def run_live_acervo_sync(connection, data_dir: Path, media_dir: Path, force: bool = False) -> dict:
    """Perform safe bidirectional live reconciliation between Explorer Acervo and SQLite."""
    resolved_data = Path(_canon_abs_path(data_dir))
    resolved_media = Path(_canon_abs_path(media_dir))
    acervo_root = get_acervo_root(connection, resolved_data, resolved_media)

    notify_internal_write(3.5)

    formations_restored = 0
    courses_restored = 0
    lessons_restored = 0

    # 1. Consolidate any loose files still sitting in legacy dados/arquivos/
    has_loose = any(
        is_under_dir(r[0], resolved_media)
        for tbl, col in (
            ("lessons", "video"),
            ("resources", "path"),
            ("courses", "cover"),
            ("courses", "copilot_video"),
            ("formations", "cover"),
            ("platform_resources", "file_path"),
        )
        for r in connection.execute(f"SELECT {col} FROM {tbl} WHERE COALESCE({col},'')<>''").fetchall()
    )
    sync_stats = {}
    if has_loose or force:
        sync_stats = sync_all_manifests(connection, resolved_media, data_dir=resolved_data)

    # 2. Import/update any new or modified items directly under Acervo root
    has_acervo_content = os.path.isdir(win_long_path(acervo_root)) and (
        (acervo_root / "_acervo_meta.json").is_file()
        or any(
            d.is_dir() and not d.name.startswith((".", "_"))
            for d in acervo_root.iterdir()
        )
    )
    if has_acervo_content:
        try:
            res = restore_from_folder(connection, str(acervo_root), resolved_media, scope="acervo")
            formations_restored += int(res.get("formations_restored") or 0)
            courses_restored += int(res.get("courses_restored") or 0)
            lessons_restored += int(res.get("lessons_restored") or 0)
        except ValueError:
            pass

    # 3. Also refresh any tracked external folders outside acervo_root that exist on disk
    for frow in connection.execute(
        "SELECT id, source_folder FROM formations WHERE archived=0 AND COALESCE(source_folder,'')<>''"
    ).fetchall():
        sf = frow["source_folder"]
        if not is_under_dir(sf, acervo_root) and not is_under_dir(sf, resolved_media):
            fdir = Path(_canon_abs_path(sf))
            if fdir.is_dir():
                _upsert_formation_from_disk(connection, fdir, resolved_media)

    for crow in connection.execute(
        "SELECT id, trail_id, source_folder FROM courses WHERE COALESCE(source_folder,'')<>''"
    ).fetchall():
        sf = crow["source_folder"]
        if not is_under_dir(sf, acervo_root) and not is_under_dir(sf, resolved_media):
            cdir = Path(_canon_abs_path(sf))
            if cdir.is_dir():
                trow = connection.execute("SELECT formation FROM trails WHERE id=?", (crow["trail_id"],)).fetchone()
                # Skip if parent formation folder already refreshed it
                if trow:
                    f_sf = connection.execute("SELECT source_folder FROM formations WHERE id=?", (trow["formation"],)).fetchone()
                    if f_sf and f_sf["source_folder"] and is_under_dir(cdir, f_sf["source_folder"]):
                        continue
                shadow_dir = get_external_course_shadow_dir(
                    connection, crow["id"], resolved_data, resolved_media, create=False
                )
                eff_manifest_dir = (
                    shadow_dir
                    if shadow_dir is not None and (shadow_dir / "_curso_meta.json").is_file()
                    else None
                )
                _upsert_course_from_disk(
                    connection,
                    cdir,
                    crow["trail_id"],
                    resolved_media,
                    manifest_dir=eff_manifest_dir,
                )

    # 4. Prune deleted Explorer items & clean deduplications/orphans
    lessons_pruned, courses_pruned = _prune_deleted_explorer_items(connection, acervo_root, resolved_media)
    dedup = deduplicate_catalog(connection, resolved_media)
    orphans_purged = int(sync_stats.get("orphans_purged") or 0) + purge_orphaned_media_dir(connection, resolved_media)
    duplicates_merged = int(sync_stats.get("duplicates_merged") or 0) + int(dedup["merged_total"])

    notify_internal_write(2.5)
    summary = (
        f"Acervo sincronizado ({formations_restored} form., {courses_restored} cursos, "
        f"{lessons_restored} aulas, {orphans_purged} órfão(s) removido(s))"
    )
    with _STATUS_LOCK:
        _LIVE_STATE["last_sync_at"] = _now_iso()
        _LIVE_STATE["last_summary"] = summary
        _LIVE_STATE["last_error"] = ""
        _LIVE_STATE["changes_applied"] = int(_LIVE_STATE["changes_applied"]) + 1

    return {
        "ok": True,
        "acervo_root": str(acervo_root),
        "formations_restored": formations_restored,
        "courses_restored": courses_restored,
        "lessons_restored": lessons_restored,
        "lessons_pruned": lessons_pruned,
        "courses_pruned": courses_pruned,
        "duplicates_merged": duplicates_merged,
        "orphans_purged": orphans_purged,
        "files_consolidated": int(sync_stats.get("files_consolidated") or 0),
        "summary": summary,
    }


def _watcher_loop(db_path: Path, data_dir: Path, media_dir: Path, poll_seconds: float = 2.0) -> None:
    baseline: dict[str, tuple[int, int]] | None = None
    pending_fp: dict[str, tuple[int, int]] | None = None

    with _STATUS_LOCK:
        _LIVE_STATE["running"] = True

    try:
        while not _STOP_EVENT.is_set():
            try:
                with closing(sqlite3.connect(db_path, timeout=5.0)) as conn:
                    conn.row_factory = sqlite3.Row
                    enabled = is_live_sync_enabled(conn)
                    with _STATUS_LOCK:
                        _LIVE_STATE["enabled"] = enabled
                        _LIVE_STATE["last_scan_at"] = _now_iso()
                    if not enabled:
                        baseline = None
                        pending_fp = None
                        _STOP_EVENT.wait(poll_seconds)
                        continue
                    roots = collect_watched_roots(conn, data_dir, media_dir)

                with _STATUS_LOCK:
                    _LIVE_STATE["watching_roots"] = [str(r) for r in roots]

                if is_internal_write_active():
                    baseline = compute_roots_fingerprint(roots)
                    pending_fp = None
                    _STOP_EVENT.wait(poll_seconds)
                    continue

                cur_fp = compute_roots_fingerprint(roots)
                if baseline is None:
                    baseline = cur_fp
                    pending_fp = None
                elif cur_fp != baseline:
                    if pending_fp is not None and pending_fp == cur_fp:
                        # Filesystem stabilized across 2 consecutive polls -> apply live sync!
                        with closing(sqlite3.connect(db_path, timeout=10.0)) as conn:
                            conn.row_factory = sqlite3.Row
                            conn.execute("BEGIN IMMEDIATE")
                            run_live_acervo_sync(conn, data_dir, media_dir, force=False)
                            conn.commit()
                            roots_after = collect_watched_roots(conn, data_dir, media_dir)
                        baseline = compute_roots_fingerprint(roots_after)
                        pending_fp = None
                    else:
                        pending_fp = cur_fp
                else:
                    pending_fp = None
            except Exception as exc:
                with _STATUS_LOCK:
                    _LIVE_STATE["last_error"] = str(exc)[:300]
                logger.debug("Acervo live watcher cycle skipped: %s", exc)

            _STOP_EVENT.wait(poll_seconds)
    finally:
        with _STATUS_LOCK:
            _LIVE_STATE["running"] = False


def start_acervo_live_watcher(
    db_path: Path, data_dir: Path, media_dir: Path, poll_seconds: float = 2.0
) -> bool:
    """Start background daemon thread watching Acervo folders for real-time Explorer sync."""
    global _WATCHER_THREAD
    if os.environ.get("ATELIER_DISABLE_LIVE_SYNC") == "1":
        return False
    with _WATCHER_LOCK:
        if _WATCHER_THREAD is not None and _WATCHER_THREAD.is_alive():
            return False
        _STOP_EVENT.clear()
        _WATCHER_THREAD = threading.Thread(
            target=_watcher_loop,
            args=(Path(db_path), Path(data_dir), Path(media_dir), poll_seconds),
            name="atelie-acervo-live-sync",
            daemon=True,
        )
        _WATCHER_THREAD.start()
        return True


def stop_acervo_live_watcher() -> None:
    global _WATCHER_THREAD
    _STOP_EVENT.set()
    t = _WATCHER_THREAD
    if t and t.is_alive():
        t.join(timeout=3.0)
    _WATCHER_THREAD = None
