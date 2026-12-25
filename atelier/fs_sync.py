"""Windows File System Single Source of Truth, safe renaming, and self-contained manifests."""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import sqlite3
import threading
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from catalog import named_group
from media_jobs import inspect_video
from uploads import (
    IGNORED_DIR_NAMES,
    META_FILES,
    SUBTITLE_DIR_NAMES,
    VIDEO,
    find_all_matching_transcripts,
    find_matching_attachments,
    find_matching_resource_dirs,
    find_matching_transcript,
    fs_exists,
    fs_is_dir,
    fs_is_file,
    fs_stat_size,
    natural_sort_key,
    read_transcript,
    strip_numeric_prefix,
    strip_win_long_prefix,
    win_long_path,
)

logger = logging.getLogger(__name__)
ASSETS_DIR_NAME = "_atelier_assets"
EBOOKS_DIR_NAME = "_atelier_ebooks"

_DEBOUNCE_LOCK = threading.Lock()
_DEBOUNCE_TIMERS: dict[int, threading.Timer] = {}
_LIVE_WRITE_LOCK = threading.Lock()
_INTERNAL_WRITE_UNTIL = 0.0


def notify_internal_write(seconds: float = 3.0) -> None:
    """Suppress external live-sync watcher briefly after internal platform writes."""
    global _INTERNAL_WRITE_UNTIL
    deadline = time.monotonic() + max(0.5, float(seconds))
    with _LIVE_WRITE_LOCK:
        if deadline > _INTERNAL_WRITE_UNTIL:
            _INTERNAL_WRITE_UNTIL = deadline


def is_internal_write_active() -> bool:
    with _LIVE_WRITE_LOCK:
        return time.monotonic() < _INTERNAL_WRITE_UNTIL


class FileInUseError(OSError):
    """Raised when a file or folder is locked in Windows during physical rename."""

    def __init__(self, file_path: Path | str, message: str = ""):
        self.file_path = str(file_path)
        self.message = message or (
            f"O arquivo ou pasta '{Path(self.file_path).name}' está aberto ou em uso no Windows "
            f"({self.file_path}). Feche-o e tente novamente."
        )
        super().__init__(self.message)


def _canon_abs_path(path: Path | str) -> str:
    cleaned = strip_win_long_prefix(str(path))
    try:
        resolved = strip_win_long_prefix(os.path.realpath(cleaned))
        if resolved:
            return os.path.abspath(resolved)
    except OSError:
        pass
    return os.path.abspath(cleaned)


def norm_path_key(path: Path | str) -> str:
    if not path:
        return ""
    return os.path.normcase(_canon_abs_path(path))


def is_under_dir(path: Path | str, root_dir: Path | str) -> bool:
    if not path or not root_dir:
        return False
    try:
        p = Path(_canon_abs_path(path))
        r = Path(_canon_abs_path(root_dir))
        return p.is_relative_to(r)
    except (OSError, ValueError):
        return False


def format_order_prefix(index: int, total: int) -> str:
    width = max(2, len(str(max(total, 1))))
    return f"{index:0{width}d} - "


def prefixed_name(name: str, index: int, total: int) -> str:
    clean = strip_numeric_prefix(name)
    return f"{format_order_prefix(index, total)}{clean or name}"


def extract_numeric_prefix(name: str) -> str:
    raw = str(name or "")
    cleaned = strip_numeric_prefix(raw)
    if cleaned != raw.strip() and len(raw) > len(cleaned):
        idx = raw.find(cleaned)
        if idx > 0:
            return raw[:idx]
    return ""


def atomic_two_phase_rename(pairs: list[tuple[Path, Path]]) -> list[tuple[Path, Path]]:
    """Safely rename files/folders in two phases (__tmp__ -> target) with rollback on lock/error."""
    deduped: list[tuple[Path, Path]] = []
    seen_src: set[str] = set()
    for src, dst in pairs:
        src_clean = Path(os.path.abspath(strip_win_long_prefix(str(src))))
        dst_clean = Path(os.path.abspath(strip_win_long_prefix(str(dst))))
        skey = norm_path_key(src_clean)
        if skey in seen_src:
            continue
        seen_src.add(skey)
        if str(src_clean) == str(dst_clean):
            continue
        if not os.path.exists(win_long_path(src_clean)):
            continue
        deduped.append((src_clean, dst_clean))

    if not deduped:
        return []

    source_keys = {norm_path_key(s) for s, _ in deduped}
    seen_dst: set[str] = set()
    for _src, dst in deduped:
        dkey = norm_path_key(dst)
        if dkey in seen_dst:
            raise FileExistsError(f"Conflito de destino duplicado ao renomear: {dst.name}")
        seen_dst.add(dkey)
        if dkey not in source_keys and os.path.exists(win_long_path(dst)):
            raise FileExistsError(f"Já existe um item com o nome de destino: {dst.name} ({dst})")

    notify_internal_write(5.0)
    stage1_done: list[tuple[Path, Path, Path]] = []
    for src, dst in deduped:
        tmp = src.parent / f"__tmp__{uuid4().hex[:8]}_{src.name}"
        try:
            os.rename(win_long_path(src), win_long_path(tmp))
            stage1_done.append((src, tmp, dst))
        except (PermissionError, OSError) as exc:
            for orig_src, orig_tmp, _ in reversed(stage1_done):
                try:
                    os.rename(win_long_path(orig_tmp), win_long_path(orig_src))
                except OSError:
                    logger.exception("Rollback stage 1 failed for %s", orig_src)
            raise FileInUseError(src) from exc

    stage2_done: list[tuple[Path, Path, Path]] = []
    for src, tmp, dst in stage1_done:
        try:
            os.makedirs(win_long_path(dst.parent), exist_ok=True)
            os.rename(win_long_path(tmp), win_long_path(dst))
            stage2_done.append((src, tmp, dst))
        except (PermissionError, OSError) as exc:
            for s2_src, s2_tmp, s2_dst in reversed(stage2_done):
                try:
                    os.rename(win_long_path(s2_dst), win_long_path(s2_tmp))
                except OSError:
                    logger.exception("Rollback stage 2 (dst->tmp) failed for %s", s2_dst)
            for s1_src, s1_tmp, _ in reversed(stage1_done):
                try:
                    if os.path.exists(win_long_path(s1_tmp)):
                        os.rename(win_long_path(s1_tmp), win_long_path(s1_src))
                except OSError:
                    logger.exception("Rollback stage 2 (tmp->src) failed for %s", s1_src)
            raise FileInUseError(dst) from exc

    notify_internal_write(4.0)
    return [(src, dst) for src, _tmp, dst in stage2_done]


def rollback_completed_renames(completed: list[tuple[Path, Path]]) -> None:
    """Best-effort rollback if DB commit fails after physical renames."""
    if not completed:
        return
    try:
        atomic_two_phase_rename([(dst, src) for src, dst in reversed(completed)])
    except OSError:
        logger.exception("Failed to rollback completed renames after DB error")


def _atomic_write_json(target: Path, payload: dict) -> None:
    notify_internal_write()
    os.makedirs(win_long_path(target.parent), exist_ok=True)
    tmp = target.with_name(f".{target.name}.{uuid4().hex[:8]}.tmp")
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    with open(win_long_path(tmp), "w", encoding="utf-8") as fh:
        fh.write(text)
    os.replace(win_long_path(tmp), win_long_path(target))


def _read_json_file(target: Path) -> dict | None:
    if not os.path.isfile(win_long_path(target)):
        return None
    try:
        with open(win_long_path(target), "r", encoding="utf-8-sig") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _safe_rel_path(target: str | Path, base: Path) -> str:
    if not target:
        return ""
    try:
        t = Path(os.path.abspath(strip_win_long_prefix(str(target))))
        b = Path(os.path.abspath(strip_win_long_prefix(str(base))))
        return str(t.relative_to(b)).replace("\\", "/")
    except (OSError, ValueError):
        return ""


def _resolve_rel_path(base: Path, rel: str) -> Path | None:
    cleaned = str(rel or "").strip().replace("\\", "/")
    if not cleaned:
        return None
    candidate = (base / Path(*[p for p in cleaned.split("/") if p and p not in {".", ".."}]))
    return candidate


def _export_asset_to_folder(src_path: str, folder: Path, asset_name: str, media_dir: Path) -> str:
    """Copy a small cover/asset into <folder>/_atelier_assets/ and return relative path."""
    if not src_path:
        return ""
    src = Path(strip_win_long_prefix(src_path))
    if not os.path.isfile(win_long_path(src)):
        return ""
    rel_existing = _safe_rel_path(src, folder)
    if rel_existing:
        return rel_existing
    assets_dir = folder / ASSETS_DIR_NAME
    os.makedirs(win_long_path(assets_dir), exist_ok=True)
    ext = src.suffix.lower() or ".webp"
    dest = assets_dir / f"{asset_name}{ext}"
    if norm_path_key(src) != norm_path_key(dest):
        with open(win_long_path(src), "rb") as rf, open(win_long_path(dest), "wb") as wf:
            shutil.copyfileobj(rf, wf)
    return f"{ASSETS_DIR_NAME}/{dest.name}"


# ---------------------------------------------------------------------------
# Source folder inference & DB path rewriting
# ---------------------------------------------------------------------------


def infer_course_source_folder(connection, course_id: int, media_dir: Path) -> Path | None:
    row = connection.execute(
        "SELECT source_folder, nested_mode FROM courses WHERE id=?", (course_id,)
    ).fetchone()
    if not row:
        return None
    sf = (row["source_folder"] or "").strip()
    if sf and os.path.isdir(win_long_path(sf)) and not is_under_dir(sf, media_dir):
        return Path(os.path.abspath(strip_win_long_prefix(sf)))

    videos = [
        Path(os.path.abspath(strip_win_long_prefix(r["video"])))
        for r in connection.execute("SELECT video FROM lessons WHERE course=? AND video<>''", (course_id,)).fetchall()
        if r["video"] and not is_under_dir(r["video"], media_dir) and os.path.isfile(win_long_path(r["video"]))
    ]
    if not videos:
        return None
    parents = [str(v.parent) for v in videos]
    try:
        common = Path(os.path.commonpath(parents))
    except ValueError:
        return None

    # Check if all videos happen to sit inside a single subfolder that matches module or topic
    mod_rows = connection.execute(
        "SELECT title, topics_json FROM modules WHERE course=?", (course_id,)
    ).fetchall()
    topic_rows = connection.execute(
        "SELECT DISTINCT topic FROM lessons WHERE course=? AND topic<>''", (course_id,)
    ).fetchall()
    known_subnames = {r["title"].casefold() for r in mod_rows}
    for r in topic_rows:
        for part in str(r["topic"]).split("/"):
            known_subnames.add(part.strip().casefold())
    if len(parents) > 0 and all(p == parents[0] for p in parents):
        # Single folder containing all videos; walk up if its name is a module/topic subfolder
        cur = common
        for _ in range(2):
            if cur.name.casefold() in known_subnames or strip_numeric_prefix(cur.name).casefold() in known_subnames:
                if cur.parent != cur:
                    cur = cur.parent
                    continue
            break
        common = cur

    if os.path.isdir(win_long_path(common)) and not is_under_dir(common, media_dir):
        connection.execute("UPDATE courses SET source_folder=? WHERE id=?", (str(common), course_id))
        return common
    return None


def infer_formation_source_folder(connection, formation_id: int, media_dir: Path) -> Path | None:
    row = connection.execute("SELECT source_folder FROM formations WHERE id=?", (formation_id,)).fetchone()
    if not row:
        return None
    sf = (row["source_folder"] or "").strip()
    if sf and os.path.isdir(win_long_path(sf)) and not is_under_dir(sf, media_dir):
        return Path(os.path.abspath(strip_win_long_prefix(sf)))

    course_rows = connection.execute(
        """SELECT c.id FROM courses c
           JOIN trails t ON t.id=c.trail_id
           WHERE t.formation=? AND t.kind='catalog'""",
        (formation_id,),
    ).fetchall()
    folders = []
    for cr in course_rows:
        cf = infer_course_source_folder(connection, cr["id"], media_dir)
        if cf:
            folders.append(cf)
    if not folders:
        return None
    if len(folders) == 1:
        # Check if parent is a trail/group folder inside formation
        trail = connection.execute(
            """SELECT t.source_folder, t.title FROM courses c JOIN trails t ON t.id=c.trail_id
               WHERE c.id=?""",
            (course_rows[0]["id"],),
        ).fetchone()
        candidate = folders[0].parent
        if trail and trail["source_folder"] and norm_path_key(trail["source_folder"]) == norm_path_key(candidate):
            candidate = candidate.parent
        return None if candidate == folders[0] else candidate
    try:
        common = Path(os.path.commonpath([str(f) for f in folders]))
    except ValueError:
        return None
    # Don't accidentally claim a drive root like D:\
    if common.parent == common:
        return None
    if os.path.isdir(win_long_path(common)) and not is_under_dir(common, media_dir):
        connection.execute("UPDATE formations SET source_folder=? WHERE id=?", (str(common), formation_id))
        return common
    return None


def _rewrite_path_prefix_in_db(connection, old_dir: Path, new_dir: Path) -> None:
    """Update all stored paths in SQLite that live inside old_dir to point into new_dir."""
    old_abs = Path(os.path.abspath(strip_win_long_prefix(str(old_dir))))
    new_abs = Path(os.path.abspath(strip_win_long_prefix(str(new_dir))))
    old_key = norm_path_key(old_abs)

    def _remap(val: str) -> str:
        if not val:
            return val
        clean = Path(os.path.abspath(strip_win_long_prefix(val)))
        if norm_path_key(clean) == old_key:
            return str(new_abs)
        if is_under_dir(clean, old_abs):
            rel = clean.relative_to(old_abs)
            return str(new_abs / rel)
        return val

    for table, cols in (
        ("formations", ("source_folder", "cover", "mobile_cover")),
        ("trails", ("source_folder", "cover")),
        ("courses", ("source_folder", "cover", "horizontal_cover", "copilot_video")),
        ("modules", ("source_folder", "cover", "copilot_video")),
        ("lessons", ("video",)),
        ("resources", ("path",)),
    ):
        col_list = ", ".join(cols)
        for row in connection.execute(f"SELECT id, {col_list} FROM {table}").fetchall():
            updates = {}
            for col in cols:
                cur_val = row[col] or ""
                if not cur_val:
                    continue
                nxt_val = _remap(cur_val)
                if nxt_val != cur_val:
                    updates[col] = nxt_val
            if updates:
                set_clause = ", ".join(f"{k}=?" for k in updates)
                connection.execute(
                    f"UPDATE {table} SET {set_clause} WHERE id=?",
                    (*updates.values(), row["id"]),
                )


# ---------------------------------------------------------------------------
# Self-Contained Acervo Root & Physical Materialization Helpers
# ---------------------------------------------------------------------------


def _sanitize_fs_name(raw: str, fallback: str = "Item", max_len: int = 96) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(raw or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].strip(" .")
    return cleaned or fallback


def _unique_child_path(parent: Path, name: str) -> Path:
    candidate = parent / name
    if not os.path.exists(win_long_path(candidate)):
        return candidate
    stem = Path(name).stem
    suffix = Path(name).suffix
    idx = 2
    while os.path.exists(win_long_path(candidate)):
        candidate = parent / f"{stem} ({idx}){suffix}"
        idx += 1
    return candidate


def _move_file_into(src: Path, dest: Path) -> Path:
    notify_internal_write()
    src_clean = Path(os.path.abspath(strip_win_long_prefix(str(src))))
    dest_clean = Path(os.path.abspath(strip_win_long_prefix(str(dest))))
    if norm_path_key(src_clean) == norm_path_key(dest_clean):
        return dest_clean
    os.makedirs(win_long_path(dest_clean.parent), exist_ok=True)
    if os.path.exists(win_long_path(dest_clean)):
        dest_clean = _unique_child_path(dest_clean.parent, dest_clean.name)
    tmp = dest_clean.with_name(f".{dest_clean.name}.{uuid4().hex[:8]}.part")
    try:
        try:
            os.replace(win_long_path(src_clean), win_long_path(dest_clean))
        except OSError:
            with open(win_long_path(src_clean), "rb") as rf, open(win_long_path(tmp), "wb") as wf:
                shutil.copyfileobj(rf, wf)
            os.replace(win_long_path(tmp), win_long_path(dest_clean))
            try:
                os.unlink(win_long_path(src_clean))
            except OSError:
                pass
    finally:
        if os.path.exists(win_long_path(tmp)):
            try:
                os.unlink(win_long_path(tmp))
            except OSError:
                pass
    return dest_clean


EXTERNAL_SHADOW_DIR_NAME = "_Externos"


def is_external_folder(
    path: Path | str | None,
    connection,
    data_dir: Path,
    media_dir: Path | None = None,
) -> bool:
    """Return True when ``path`` sits outside both the configured Acervo root and internal media dir."""
    if not path:
        return False
    raw = str(path).strip()
    if not raw:
        return False
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir or (Path(data_dir) / "arquivos")))))
    acervo_root = get_acervo_root(connection, data_dir, resolved_media)
    return not is_under_dir(raw, acervo_root) and not is_under_dir(raw, resolved_media)


def get_external_course_shadow_dir(
    connection,
    course_id: int,
    data_dir: Path,
    media_dir: Path | None = None,
    *,
    create: bool = False,
) -> Path | None:
    """Return the writable Acervo shadow folder for a course whose files sit outside Acervo."""
    crow = connection.execute("SELECT id, title, uid FROM courses WHERE id=?", (course_id,)).fetchone()
    if not crow:
        return None
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir or (Path(data_dir) / "arquivos")))))
    acervo_root = get_acervo_root(connection, data_dir, resolved_media)
    uid_short = re.sub(r"[^a-zA-Z0-9]", "", str(crow["uid"] or ""))[:8] or f"c{int(course_id)}"
    slug = _sanitize_fs_name(crow["title"] or f"Curso {course_id}", f"Curso {course_id}")[:60].strip(". ")
    ext_root = acervo_root / EXTERNAL_SHADOW_DIR_NAME
    shadow = ext_root / f"{slug} [{uid_short}]"
    # Reuse an existing shadow folder for the same course UID so renames never spawn duplicates
    if not os.path.isdir(win_long_path(shadow)) and os.path.isdir(win_long_path(ext_root)):
        suffix = f" [{uid_short}]"
        try:
            with os.scandir(win_long_path(ext_root)) as entries:
                for entry in entries:
                    if entry.is_dir() and not entry.name.startswith("Formacao - ") and entry.name.endswith(suffix):
                        shadow = ext_root / entry.name
                        break
        except OSError:
            pass
    if create:
        os.makedirs(win_long_path(shadow), exist_ok=True)
    return shadow


def get_external_formation_shadow_dir(
    connection,
    formation_id: int,
    data_dir: Path,
    media_dir: Path | None = None,
    *,
    create: bool = False,
) -> Path | None:
    """Return the writable Acervo shadow folder for a formation whose folder sits outside Acervo."""
    frow = connection.execute("SELECT id, title, uid FROM formations WHERE id=?", (formation_id,)).fetchone()
    if not frow:
        return None
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir or (Path(data_dir) / "arquivos")))))
    acervo_root = get_acervo_root(connection, data_dir, resolved_media)
    f_uid_short = re.sub(r"[^a-zA-Z0-9]", "", str(frow["uid"] or ""))[:8] or f"f{int(formation_id)}"
    f_slug = _sanitize_fs_name(frow["title"] or f"Formacao {formation_id}", f"Formacao {formation_id}")[:60].strip(". ")
    ext_root = acervo_root / EXTERNAL_SHADOW_DIR_NAME
    shadow = ext_root / f"Formacao - {f_slug} [{f_uid_short}]"
    if not os.path.isdir(win_long_path(shadow)) and os.path.isdir(win_long_path(ext_root)):
        suffix = f" [{f_uid_short}]"
        try:
            with os.scandir(win_long_path(ext_root)) as entries:
                for entry in entries:
                    if entry.is_dir() and entry.name.startswith("Formacao - ") and entry.name.endswith(suffix):
                        shadow = ext_root / entry.name
                        break
        except OSError:
            pass
    if create:
        os.makedirs(win_long_path(shadow), exist_ok=True)
    return shadow


def get_acervo_root(connection, data_dir: Path, media_dir: Path | None = None) -> Path:
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir or (Path(data_dir) / "arquivos")))))
    row = connection.execute("SELECT value FROM platform_settings WHERE key='acervo_root'").fetchone()
    configured = str(row["value"] if row else "").strip().strip('"').strip("'")
    if configured:
        cand = Path(os.path.abspath(strip_win_long_prefix(configured)))
        if cand.is_absolute() and not is_under_dir(cand, resolved_media):
            os.makedirs(win_long_path(cand), exist_ok=True)
            return cand
    default_root = Path(os.path.abspath(strip_win_long_prefix(str(Path(data_dir) / "Acervo"))))
    os.makedirs(win_long_path(default_root), exist_ok=True)
    return default_root


def set_acervo_root(connection, folder: str, data_dir: Path, media_dir: Path | None = None) -> Path:
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir or (Path(data_dir) / "arquivos")))))
    cleaned = str(folder or "").strip().strip('"').strip("'")
    if not cleaned:
        connection.execute("DELETE FROM platform_settings WHERE key='acervo_root'")
        return get_acervo_root(connection, data_dir, resolved_media)
    cand = Path(os.path.abspath(strip_win_long_prefix(cleaned)))
    if not cand.is_absolute():
        raise ValueError("Informe o caminho absoluto da pasta do Acervo no Windows.")
    if is_under_dir(cand, resolved_media):
        raise ValueError("A pasta do Acervo não pode ficar dentro da pasta interna dados/arquivos.")
    os.makedirs(win_long_path(cand), exist_ok=True)
    connection.execute(
        "INSERT INTO platform_settings(key, value) VALUES('acervo_root', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(cand),),
    )
    return cand


def ensure_formation_folder(
    connection, formation_id: int, data_dir: Path, media_dir: Path
) -> Path | None:
    frow = connection.execute("SELECT * FROM formations WHERE id=?", (formation_id,)).fetchone()
    if not frow:
        return None
    existing_dir = infer_formation_source_folder(connection, formation_id, media_dir)
    if existing_dir:
        return existing_dir

    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    all_forms = connection.execute(
        "SELECT id FROM formations WHERE archived=0 ORDER BY position, id"
    ).fetchall()
    total = max(1, len(all_forms))
    idx = next((i for i, r in enumerate(all_forms, 1) if r["id"] == formation_id), 1)
    folder_name = prefixed_name(_sanitize_fs_name(frow["title"], f"Formacao {formation_id}"), idx, total)
    dest = _unique_child_path(acervo_root, folder_name)
    os.makedirs(win_long_path(dest), exist_ok=True)
    connection.execute("UPDATE formations SET source_folder=? WHERE id=?", (str(dest), formation_id))
    return dest


def ensure_course_folder(
    connection, course_id: int, data_dir: Path, media_dir: Path
) -> Path | None:
    existing_dir = infer_course_source_folder(connection, course_id, media_dir)
    if existing_dir:
        return existing_dir

    crow = connection.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    if not crow:
        return None
    trow = connection.execute("SELECT * FROM trails WHERE id=?", (crow["trail_id"],)).fetchone()
    if not trow:
        return None
    fdir = ensure_formation_folder(connection, trow["formation"], data_dir, media_dir)
    if not fdir:
        return None

    catalog_trails = connection.execute(
        "SELECT id, title, source_folder FROM trails WHERE formation=? AND COALESCE(kind,'catalog')='catalog' ORDER BY position, id",
        (trow["formation"],),
    ).fetchall()
    use_group_dir = (
        trow["kind"] != "trilha"
        and (len(catalog_trails) > 1 or (trow["source_folder"] or "").strip() or (trow["title"] or "").strip() not in {"Geral", "Sem trilha", ""})
    )
    parent_dir = fdir
    if use_group_dir:
        g_sf = (trow["source_folder"] or "").strip()
        if g_sf and os.path.isdir(win_long_path(g_sf)) and not is_under_dir(g_sf, media_dir):
            parent_dir = Path(os.path.abspath(strip_win_long_prefix(g_sf)))
        else:
            g_total = max(1, len(catalog_trails))
            g_idx = next((i for i, r in enumerate(catalog_trails, 1) if r["id"] == trow["id"]), 1)
            g_name = prefixed_name(_sanitize_fs_name(trow["title"], f"Grupo {trow['id']}"), g_idx, g_total)
            parent_dir = _unique_child_path(fdir, g_name)
            os.makedirs(win_long_path(parent_dir), exist_ok=True)
            connection.execute("UPDATE trails SET source_folder=? WHERE id=?", (str(parent_dir), trow["id"]))

    sib_courses = connection.execute(
        "SELECT id FROM courses WHERE trail_id=? ORDER BY position, id", (trow["id"],)
    ).fetchall()
    c_total = max(1, len(sib_courses))
    c_idx = next((i for i, r in enumerate(sib_courses, 1) if r["id"] == course_id), 1)
    c_name = prefixed_name(_sanitize_fs_name(crow["title"], f"Curso {course_id}"), c_idx, c_total)
    dest = _unique_child_path(parent_dir, c_name)
    os.makedirs(win_long_path(dest), exist_ok=True)
    connection.execute("UPDATE courses SET source_folder=? WHERE id=?", (str(dest), course_id))
    return dest


def _is_generic_module_title(title: str) -> bool:
    return (title or "").strip().casefold() in {"aulas", "geral", ""}


def _find_topic_folder_under(
    base_dir: Path,
    parts: list[str],
    topics_list: list[str],
    *,
    create: bool = False,
) -> Path | None:
    """Resolve (and optionally create) nested Explorer subfolders for `topic` parts."""
    cur_dir = base_dir
    for depth, raw_part in enumerate(parts):
        clean_part = _sanitize_fs_name(strip_numeric_prefix(raw_part) or raw_part)
        matched = None
        for sub in _natural_subdirs(cur_dir):
            if strip_numeric_prefix(sub.name).casefold() == clean_part.casefold():
                matched = sub
                break
        if matched is None:
            if not create:
                return None
            if depth == 0:
                ordered_top: list[str] = []
                for item in topics_list:
                    first = str(item or "").split("/")[0].strip()
                    if first and first not in ordered_top:
                        ordered_top.append(first)
                if raw_part in ordered_top:
                    t_idx = ordered_top.index(raw_part) + 1
                    t_total = max(len(ordered_top), t_idx)
                else:
                    siblings = _natural_subdirs(cur_dir)
                    t_idx = len(siblings) + 1
                    t_total = t_idx
            else:
                siblings = _natural_subdirs(cur_dir)
                t_idx = len(siblings) + 1
                t_total = t_idx
            matched = _unique_child_path(cur_dir, prefixed_name(clean_part, t_idx, t_total))
            os.makedirs(win_long_path(matched), exist_ok=True)
        cur_dir = matched
    return cur_dir


def _move_lesson_files_into_dir(
    connection, lesson_row, target_dir: Path, course_dir: Path, media_dir: Path
) -> bool:
    """Move an existing lesson's video and companion siblings into `target_dir`."""
    lesson_id = lesson_row["id"]
    vpath_str = (lesson_row["video"] or "").strip()
    if not vpath_str or not os.path.isfile(win_long_path(vpath_str)):
        return False
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
    if norm_path_key(vp.parent) == norm_path_key(target_dir):
        return False
    os.makedirs(win_long_path(target_dir), exist_ok=True)
    old_stem = vp.stem
    dest_video = _move_file_into(vp, target_dir / vp.name)
    new_stem = dest_video.stem
    connection.execute("UPDATE lessons SET video=? WHERE id=?", (str(dest_video), lesson_id))

    for sub in find_all_matching_transcripts(vp, root=course_dir):
        sub_abs = Path(os.path.abspath(strip_win_long_prefix(str(sub))))
        if sub_abs.stem.casefold().startswith(old_stem.casefold()):
            tail = sub_abs.name[len(old_stem) :]
            _move_file_into(sub_abs, target_dir / f"{new_stem}{tail}")

    res_dirs = find_matching_resource_dirs(vp)
    moved_rdirs: list[tuple[Path, Path]] = []
    for rdir in res_dirs:
        rdir_abs = Path(os.path.abspath(strip_win_long_prefix(str(rdir))))
        if rdir_abs.name.casefold().startswith(old_stem.casefold()):
            tail = rdir_abs.name[len(old_stem) :]
            dest_rdir = _unique_child_path(target_dir, f"{new_stem}{tail}")
            atomic_two_phase_rename([(rdir_abs, dest_rdir)])
            moved_rdirs.append((rdir_abs, dest_rdir))
            _rewrite_path_prefix_in_db(connection, rdir_abs, dest_rdir)

    db_res_rows = connection.execute("SELECT id, title, path FROM resources WHERE lesson=?", (lesson_id,)).fetchall()
    db_res_by_key = {norm_path_key(r["path"]): r for r in db_res_rows if r["path"]}
    cand_files: dict[str, Path] = {}
    for sf in find_matching_attachments(vp):
        sf_abs = Path(os.path.abspath(strip_win_long_prefix(str(sf))))
        if any(is_under_dir(sf_abs, rd) for rd in res_dirs):
            continue
        cand_files[norm_path_key(sf_abs)] = sf_abs
    for dkey, drow in db_res_by_key.items():
        p = Path(os.path.abspath(strip_win_long_prefix(drow["path"])))
        if any(is_under_dir(p, rd) for rd in res_dirs):
            continue
        if norm_path_key(p.parent) == norm_path_key(vp.parent) and os.path.isfile(win_long_path(p)):
            if not is_under_dir(p, media_dir):
                cand_files[dkey] = p

    for ckey, sib in cand_files.items():
        if sib.stem.casefold().startswith(old_stem.casefold()):
            tail = sib.name[len(old_stem) :]
            dest_name = f"{new_stem}{tail}"
        else:
            dest_name = sib.name
        dest_sib = _move_file_into(sib, target_dir / dest_name)
        if ckey in db_res_by_key:
            drow = db_res_by_key[ckey]
            new_title = dest_sib.name if drow["title"] == sib.name else drow["title"]
            connection.execute("UPDATE resources SET path=?, title=? WHERE id=?", (str(dest_sib), new_title, drow["id"]))
    return True


def _migrate_flat_module_into_folder(
    connection, mod_row, mod_dir: Path, course_dir: Path, data_dir: Path, media_dir: Path
) -> None:
    """When a flat 'Aulas' module gains a sibling module, tidy its lessons into `mod_dir`."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    if not is_under_dir(course_dir, acervo_root):
        return
    try:
        topics_list = json.loads(mod_row["topics_json"] or "[]")
        if not isinstance(topics_list, list):
            topics_list = []
    except ValueError:
        topics_list = []
    lessons = connection.execute(
        "SELECT * FROM lessons WHERE module_id=? ORDER BY position, id", (mod_row["id"],)
    ).fetchall()
    for lr in lessons:
        t_parts = [p.strip() for p in ((lr["topic"] or "").split("/")) if p.strip()]
        t_dir = (
            _find_topic_folder_under(mod_dir, t_parts, topics_list, create=True)
            if t_parts
            else mod_dir
        ) or mod_dir
        _move_lesson_files_into_dir(connection, lr, t_dir, course_dir, media_dir)


def ensure_module_folder(
    connection, module_id: int, data_dir: Path, media_dir: Path, *, force_dir: bool = False
) -> Path | None:
    """Return (and optionally create) a numbered Windows Explorer folder for an outer module."""
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return None
    course_id = mod["course"]
    cdir = ensure_course_folder(connection, course_id, data_dir, media_dir)
    if not cdir:
        return None

    mods = connection.execute(
        "SELECT * FROM modules WHERE course=? ORDER BY position, id", (course_id,)
    ).fetchall()
    m_total = len(mods)
    mod_title = (mod["title"] or "").strip()
    m_sf = (mod["source_folder"] or "").strip()
    c_key = norm_path_key(cdir)

    if m_sf and os.path.isdir(win_long_path(m_sf)) and not is_under_dir(m_sf, media_dir) and norm_path_key(m_sf) != c_key:
        return Path(os.path.abspath(strip_win_long_prefix(m_sf)))

    if not force_dir and m_total <= 1 and _is_generic_module_title(mod_title):
        return cdir

    m_idx = next((i for i, m in enumerate(mods, 1) if m["id"] == module_id), 1)
    fallback_name = f"Modulo {m_idx}" if _is_generic_module_title(mod_title) else f"Sessao {m_idx}"
    clean_mod = _sanitize_fs_name(strip_numeric_prefix(mod_title) or mod_title or fallback_name)
    m_name = prefixed_name(clean_mod, m_idx, max(m_total, m_idx))

    mod_dir = None
    for sub in _natural_subdirs(cdir):
        if strip_numeric_prefix(sub.name).casefold() == clean_mod.casefold():
            mod_dir = sub
            break
    if mod_dir is None:
        mod_dir = _unique_child_path(cdir, m_name)
        os.makedirs(win_long_path(mod_dir), exist_ok=True)
    connection.execute("UPDATE modules SET source_folder=? WHERE id=?", (str(mod_dir), module_id))

    if m_total > 1:
        for sib in mods:
            if sib["id"] == module_id:
                continue
            sib_sf = (sib["source_folder"] or "").strip()
            if not sib_sf or norm_path_key(sib_sf) == c_key or not os.path.isdir(win_long_path(sib_sf)):
                sib_idx = next((i for i, m in enumerate(mods, 1) if m["id"] == sib["id"]), 1)
                sib_title = (sib["title"] or "").strip()
                sib_clean = _sanitize_fs_name(
                    strip_numeric_prefix(sib_title) or sib_title or f"Modulo {sib_idx}"
                )
                sib_dir = None
                for sub in _natural_subdirs(cdir):
                    if norm_path_key(sub) == norm_path_key(mod_dir):
                        continue
                    if strip_numeric_prefix(sub.name).casefold() == sib_clean.casefold():
                        sib_dir = sub
                        break
                if sib_dir is None:
                    sib_dir = _unique_child_path(cdir, prefixed_name(sib_clean, sib_idx, m_total))
                    os.makedirs(win_long_path(sib_dir), exist_ok=True)
                connection.execute("UPDATE modules SET source_folder=? WHERE id=?", (str(sib_dir), sib["id"]))
                _migrate_flat_module_into_folder(connection, sib, sib_dir, cdir, data_dir, media_dir)

    return mod_dir


def ensure_topic_folder(
    connection, module_id: int, topic: str, data_dir: Path, media_dir: Path
) -> Path | None:
    """Create numbered Explorer subfolders (unlimited depth via `/`) for an internal module."""
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return None
    mod_dir = ensure_module_folder(connection, module_id, data_dir, media_dir)
    if not mod_dir:
        return None
    topic_clean = (topic or "").strip()
    if not topic_clean:
        return mod_dir
    try:
        topics_list = json.loads(mod["topics_json"] or "[]")
        if not isinstance(topics_list, list):
            topics_list = []
    except ValueError:
        topics_list = []
    parts = [p.strip() for p in topic_clean.split("/") if p.strip()]
    if not parts:
        return mod_dir
    return _find_topic_folder_under(mod_dir, parts, topics_list, create=True)


def rename_module_folder_physically(
    connection, module_id: int, old_title: str, new_title: str, data_dir: Path, media_dir: Path
) -> None:
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return
    course_id = mod["course"]
    course_dir = infer_course_source_folder(connection, course_id, media_dir)
    if not course_dir:
        return
    mods = connection.execute("SELECT * FROM modules WHERE course=? ORDER BY position, id", (course_id,)).fetchall()
    m_total = max(1, len(mods))
    m_idx = next((i for i, m in enumerate(mods, 1) if m["id"] == module_id), 1)

    m_sf = (mod["source_folder"] or "").strip()
    old_dir: Path | None = None
    c_key = norm_path_key(course_dir)
    if m_sf and os.path.isdir(win_long_path(m_sf)) and not is_under_dir(m_sf, media_dir) and norm_path_key(m_sf) != c_key:
        old_dir = Path(os.path.abspath(strip_win_long_prefix(m_sf)))
    else:
        old_clean = _sanitize_fs_name(strip_numeric_prefix(old_title) or old_title).casefold()
        for sub in _natural_subdirs(course_dir):
            if strip_numeric_prefix(sub.name).casefold() == old_clean:
                old_dir = sub
                break

    if old_dir is not None and norm_path_key(old_dir.parent) == c_key:
        clean_new = _sanitize_fs_name(strip_numeric_prefix(new_title) or new_title or f"Modulo {m_idx}")
        new_dir = old_dir.with_name(prefixed_name(clean_new, m_idx, m_total))
        if norm_path_key(old_dir) != norm_path_key(new_dir):
            if os.path.exists(win_long_path(new_dir)):
                new_dir = _unique_child_path(course_dir, new_dir.name)
            completed = atomic_two_phase_rename([(old_dir, new_dir)])
            try:
                for src_d, dst_d in completed:
                    _rewrite_path_prefix_in_db(connection, src_d, dst_d)
                connection.execute("UPDATE modules SET source_folder=? WHERE id=?", (str(new_dir), module_id))
            except Exception:
                rollback_completed_renames(completed)
                raise
    elif not _is_generic_module_title(new_title):
        mod_dir = ensure_module_folder(connection, module_id, data_dir, media_dir, force_dir=True)
        if mod_dir and norm_path_key(mod_dir) != c_key:
            _migrate_flat_module_into_folder(connection, mod, mod_dir, course_dir, data_dir, media_dir)


def rename_inner_topic_physically(
    connection,
    module_id: int,
    old_topic: str,
    new_topic: str,
    data_dir: Path,
    media_dir: Path,
) -> list[str]:
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return []
    course_id = mod["course"]
    try:
        topics = json.loads(mod["topics_json"] or "[]")
        if not isinstance(topics, list):
            topics = []
    except ValueError:
        topics = []

    old_clean = (old_topic or "").strip()
    new_clean = (new_topic or "").strip()

    updated_topics: list[str] = []
    seen: set[str] = set()
    for item in topics:
        val = str(item or "").strip()
        if old_clean and val == old_clean:
            val = new_clean
        elif old_clean and val.startswith(f"{old_clean}/"):
            val = f"{new_clean}/{val[len(old_clean) + 1 :]}" if new_clean else val[len(old_clean) + 1 :]
        if val and val not in seen:
            seen.add(val)
            updated_topics.append(val)
    if new_clean and new_clean not in seen:
        updated_topics.append(new_clean)

    course_dir = infer_course_source_folder(connection, course_id, media_dir)
    if course_dir and old_clean and new_clean:
        base_dir = ensure_module_folder(connection, module_id, data_dir, media_dir) or course_dir
        old_parts = [p.strip() for p in old_clean.split("/") if p.strip()]
        new_parts = [p.strip() for p in new_clean.split("/") if p.strip()]
        old_dir = _find_topic_folder_under(base_dir, old_parts, topics, create=False)
        if old_dir is not None and len(old_parts) == len(new_parts):
            same_parent = [p.casefold() for p in old_parts[:-1]] == [p.casefold() for p in new_parts[:-1]]
            if same_parent:
                new_leaf = _sanitize_fs_name(strip_numeric_prefix(new_parts[-1]) or new_parts[-1])
                siblings = _natural_subdirs(old_dir.parent)
                idx = next((i for i, s in enumerate(siblings, 1) if norm_path_key(s) == norm_path_key(old_dir)), 1)
                new_dir = old_dir.with_name(prefixed_name(new_leaf, idx, max(1, len(siblings))))
                if norm_path_key(old_dir) != norm_path_key(new_dir):
                    if os.path.exists(win_long_path(new_dir)):
                        new_dir = _unique_child_path(old_dir.parent, new_dir.name)
                    completed = atomic_two_phase_rename([(old_dir, new_dir)])
                    try:
                        for src_d, dst_d in completed:
                            _rewrite_path_prefix_in_db(connection, src_d, dst_d)
                    except Exception:
                        rollback_completed_renames(completed)
                        raise

    connection.execute(
        "UPDATE lessons SET topic=? WHERE module_id=? AND topic=?",
        (new_clean, module_id, old_clean),
    )
    if old_clean:
        for lr in connection.execute(
            "SELECT id, topic FROM lessons WHERE module_id=? AND topic LIKE ?",
            (module_id, f"{old_clean}/%"),
        ).fetchall():
            suffix = lr["topic"][len(old_clean) + 1 :]
            mapped = f"{new_clean}/{suffix}" if new_clean else suffix
            connection.execute("UPDATE lessons SET topic=? WHERE id=?", (mapped, lr["id"]))

    connection.execute(
        "UPDATE modules SET topics_json=? WHERE id=?",
        (json.dumps(updated_topics, ensure_ascii=False), module_id),
    )
    write_course_manifest(connection, course_id, media_dir=media_dir)
    return updated_topics


def move_lesson_physically(
    connection,
    lesson_id: int,
    target_module_id: int,
    target_topic: str,
    data_dir: Path,
    media_dir: Path,
) -> None:
    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        return
    src_module_id = lrow["module_id"]
    target_mod = connection.execute("SELECT * FROM modules WHERE id=?", (target_module_id,)).fetchone()
    if not target_mod or target_mod["course"] != lrow["course"]:
        raise ValueError("Módulo inválido para este curso.")
    course_id = lrow["course"]
    clean_topic = (target_topic or "").strip()

    if int(target_module_id) != int(src_module_id):
        next_pos = connection.execute(
            "SELECT COALESCE(MAX(position), 0) + 1 FROM lessons WHERE module_id=?",
            (target_module_id,),
        ).fetchone()[0]
        connection.execute(
            "UPDATE lessons SET module_id=?, section=?, topic=?, position=? WHERE id=?",
            (target_module_id, target_mod["title"], clean_topic, next_pos, lesson_id),
        )
    else:
        connection.execute("UPDATE lessons SET topic=? WHERE id=?", (clean_topic, lesson_id))

    if clean_topic:
        try:
            cur_topics = json.loads(target_mod["topics_json"] or "[]")
            if not isinstance(cur_topics, list):
                cur_topics = []
        except ValueError:
            cur_topics = []
        if clean_topic not in cur_topics:
            cur_topics.append(clean_topic)
            connection.execute(
                "UPDATE modules SET topics_json=? WHERE id=?",
                (json.dumps(cur_topics, ensure_ascii=False), target_module_id),
            )

    crow = connection.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    course_dir = infer_course_source_folder(connection, course_id, media_dir) or ensure_course_folder(
        connection, course_id, data_dir, media_dir
    )
    target_dir = ensure_topic_folder(connection, target_module_id, clean_topic, data_dir, media_dir)
    updated_lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if updated_lrow and target_dir and course_dir:
        vstr = (updated_lrow["video"] or "").strip()
        if vstr and is_under_dir(vstr, media_dir):
            materialize_lesson_media_to_explorer(connection, lesson_id, data_dir, media_dir)
        elif vstr and os.path.isfile(win_long_path(vstr)):
            _move_lesson_files_into_dir(connection, updated_lrow, target_dir, course_dir, media_dir)

    for mid in ({int(src_module_id), int(target_module_id)}):
        m_ids = [
            r["id"]
            for r in connection.execute(
                "SELECT id FROM lessons WHERE module_id=? ORDER BY position, id", (mid,)
            ).fetchall()
        ]
        if m_ids:
            reorder_lessons_physically(connection, mid, m_ids, media_dir)

    write_course_manifest(connection, course_id, media_dir=media_dir)


def ensure_lesson_target_dir(
    connection, lesson_row, course_row, data_dir: Path, media_dir: Path
) -> Path | None:
    course_id = course_row["id"]
    cdir = ensure_course_folder(connection, course_id, data_dir, media_dir)
    if not cdir:
        return None
    mod_id = lesson_row["module_id"]
    mod_dir = ensure_module_folder(connection, mod_id, data_dir, media_dir)
    if not mod_dir:
        return cdir

    topic = (lesson_row["topic"] if "topic" in lesson_row.keys() else "") or ""
    if not topic.strip():
        return mod_dir

    mod = connection.execute("SELECT * FROM modules WHERE id=?", (mod_id,)).fetchone()
    try:
        topics_list = json.loads((mod["topics_json"] if mod else None) or "[]")
        if not isinstance(topics_list, list):
            topics_list = []
    except ValueError:
        topics_list = []

    parts = [p.strip() for p in topic.split("/") if p.strip()]
    if not parts:
        return mod_dir
    return _find_topic_folder_under(mod_dir, parts, topics_list, create=True)


def materialize_lesson_media_to_explorer(
    connection, lesson_id: int, data_dir: Path, media_dir: Path
) -> int:
    """Ensure a lesson's video, subtitle, and attachments sit in clean numbered Explorer folders."""
    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        return 0
    crow = connection.execute("SELECT * FROM courses WHERE id=?", (lrow["course"],)).fetchone()
    if not crow:
        return 0
    target_dir = ensure_lesson_target_dir(connection, lrow, crow, data_dir, media_dir)
    if not target_dir:
        return 0

    cur_topic = ((lrow["topic"] if "topic" in lrow.keys() else "") or "").strip()
    mod_lessons = [
        r
        for r in connection.execute(
            "SELECT id, position, topic FROM lessons WHERE module_id=? ORDER BY position, id",
            (lrow["module_id"],),
        ).fetchall()
        if ((r["topic"] if "topic" in r.keys() else "") or "").strip() == cur_topic
    ]
    total = max(1, len(mod_lessons))
    idx = next((i for i, r in enumerate(mod_lessons, 1) if r["id"] == lesson_id), 1)
    clean_stem = _sanitize_fs_name(strip_numeric_prefix(lrow["title"]) or lrow["title"], f"Aula {lesson_id}")
    target_stem = prefixed_name(clean_stem, idx, total)
    moved_count = 0

    vpath_str = (lrow["video"] or "").strip()
    active_video: Path | None = None
    if vpath_str and os.path.isfile(win_long_path(vpath_str)):
        vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
        if is_under_dir(vp, media_dir):
            dest_video = _move_file_into(vp, target_dir / f"{target_stem}{vp.suffix.lower()}")
            connection.execute("UPDATE lessons SET video=? WHERE id=?", (str(dest_video), lesson_id))
            active_video = dest_video
            moved_count += 1
        else:
            active_video = vp

    stem_for_siblings = active_video.stem if active_video else target_stem
    sub_dir = active_video.parent if active_video else target_dir
    if active_video and is_external_folder(active_video.parent, connection, data_dir, media_dir):
        # Never write generated/materialized subtitle files into an external folder outside Acervo!
        shadow_sub_dir = get_external_course_shadow_dir(connection, crow["id"], data_dir, media_dir, create=True)
        if shadow_sub_dir is not None:
            sub_dir = shadow_sub_dir
    transcript_txt = (lrow["transcript"] or "").strip()
    if transcript_txt:
        existing_sub = (
            find_matching_transcript(active_video, root=ensure_course_folder(connection, crow["id"], data_dir, media_dir))
            if active_video
            else None
        )
        if existing_sub is None and os.path.isdir(win_long_path(sub_dir)):
            is_timed = bool(re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", transcript_txt))
            sub_ext = ".srt" if is_timed else ".txt"
            sub_target = sub_dir / f"{stem_for_siblings}{sub_ext}"
            if not os.path.exists(win_long_path(sub_target)):
                os.makedirs(win_long_path(sub_target.parent), exist_ok=True)
                with open(win_long_path(sub_target), "w", encoding="utf-8") as fh:
                    fh.write(transcript_txt + "\n")

    for rrow in connection.execute("SELECT * FROM resources WHERE lesson=? ORDER BY id", (lesson_id,)).fetchall():
        rpath_str = (rrow["path"] or "").strip()
        if not rpath_str or not is_under_dir(rpath_str, media_dir):
            continue
        rp = Path(os.path.abspath(strip_win_long_prefix(rpath_str)))
        if not os.path.isfile(win_long_path(rp)):
            continue
        orig_name = Path(rrow["title"] or rp.name)
        clean_desc = _sanitize_fs_name(strip_numeric_prefix(orig_name.stem) or orig_name.stem, "Anexo")
        if clean_desc.casefold() == clean_stem.casefold():
            att_name = f"{stem_for_siblings}{orig_name.suffix}"
        else:
            att_name = f"{stem_for_siblings} - {clean_desc}{orig_name.suffix}"
        dest_att = _move_file_into(rp, sub_dir / att_name)
        connection.execute(
            "UPDATE resources SET path=?, title=? WHERE id=?",
            (str(dest_att), dest_att.name, rrow["id"]),
        )
        moved_count += 1

    return moved_count


def _consolidate_platform_ebooks_and_write_acervo_manifest(
    connection, data_dir: Path, media_dir: Path
) -> tuple[Path, int]:
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    ebooks_dir = acervo_root / EBOOKS_DIR_NAME
    moved = 0

    cats = [
        {
            "slug": r["slug"],
            "label": r["label"],
            "position": r["position"],
            "is_system": bool(r["is_system"]),
        }
        for r in connection.execute("SELECT * FROM portal_categories ORDER BY position, id").fetchall()
    ]

    resources_out = []
    for pr in connection.execute("SELECT * FROM platform_resources ORDER BY position, id").fetchall():
        fp = (pr["file_path"] or "").strip()
        rel_path = ""
        if fp and os.path.isfile(win_long_path(fp)):
            fp_abs = Path(os.path.abspath(strip_win_long_prefix(fp)))
            rel_existing = _safe_rel_path(fp_abs, acervo_root)
            if rel_existing:
                rel_path = rel_existing
            else:
                os.makedirs(win_long_path(ebooks_dir), exist_ok=True)
                clean_fn = _sanitize_fs_name(
                    Path(pr["file_name"] or pr["title"] or fp_abs.name).stem, f"ebook_{pr['id']}"
                ) + (Path(pr["file_name"] or fp_abs.name).suffix or fp_abs.suffix)
                if is_under_dir(fp_abs, media_dir):
                    dest = _move_file_into(fp_abs, ebooks_dir / clean_fn)
                    connection.execute(
                        "UPDATE platform_resources SET file_path=?, file_name=? WHERE id=?",
                        (str(dest), dest.name, pr["id"]),
                    )
                    moved += 1
                else:
                    dest = ebooks_dir / clean_fn
                    if not os.path.exists(win_long_path(dest)):
                        with open(win_long_path(fp_abs), "rb") as rf, open(win_long_path(dest), "wb") as wf:
                            shutil.copyfileobj(rf, wf)
                rel_path = _safe_rel_path(dest, acervo_root)

        resources_out.append(
            {
                "kind": pr["kind"],
                "title": pr["title"],
                "description": pr["description"] or "",
                "url": pr["url"] or "",
                "file_name": pr["file_name"] or "",
                "file_rel_path": rel_path,
                "icon": pr["icon"] or "sparkles",
                "show_in_menu": bool(pr["show_in_menu"]),
                "position": pr["position"],
            }
        )

    manifest = {
        "schema_version": 1,
        "acervo_root": str(acervo_root),
        "categorias": cats,
        "recursos_globais": resources_out,
        "preferencias": {
            r["key"]: r["value"]
            for r in connection.execute(
                """SELECT key, value FROM platform_settings
                   WHERE key IN (
                       'transcript_copy_format', 'auto_captions', 'show_student_transcript',
                       'image_provider', 'image_model', 'image_style',
                       'image_llm_model', 'image_use_llm_prompt',
                       'autosubs_model', 'autosubs_lang', 'autosubs_gpu_mode', 'autosubs_engine',
                       'subtitle_translate_provider', 'openai_model', 'deepseek_model'
                   )"""
            ).fetchall()
        },
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    target = acervo_root / "_acervo_meta.json"
    _atomic_write_json(target, manifest)
    return target, moved


# ---------------------------------------------------------------------------
# Physical Reordering Helpers (Formations, Trails, Courses, Modules, Topics, Lessons)
# ---------------------------------------------------------------------------


def reorder_formations_physically(connection, ordered_ids: list[int], media_dir: Path) -> None:
    rows = [
        connection.execute("SELECT * FROM formations WHERE id=?", (int(fid),)).fetchone()
        for fid in ordered_ids
    ]
    rows = [r for r in rows if r is not None]
    if not rows:
        return

    # Group folders that share the same parent directory on disk
    by_parent: dict[str, list[sqlite3.Row]] = {}
    for r in rows:
        sf = (r["source_folder"] or "").strip()
        if sf and os.path.isdir(win_long_path(sf)) and not is_under_dir(sf, media_dir):
            p = Path(os.path.abspath(strip_win_long_prefix(sf)))
            if p.parent != p:
                by_parent.setdefault(norm_path_key(p.parent), []).append(r)

    rename_pairs: list[tuple[Path, Path]] = []
    for _pkey, group_rows in by_parent.items():
        if len(group_rows) < 2:
            continue
        total = len(group_rows)
        for idx, r in enumerate(group_rows, 1):
            old_dir = Path(os.path.abspath(strip_win_long_prefix(r["source_folder"])))
            new_dir = old_dir.with_name(prefixed_name(old_dir.name, idx, total))
            rename_pairs.append((old_dir, new_dir))

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        for idx, fid in enumerate(ordered_ids, 1):
            connection.execute("UPDATE formations SET position=? WHERE id=?", (idx, int(fid)))
        for old_dir, new_dir in completed:
            _rewrite_path_prefix_in_db(connection, old_dir, new_dir)
    except Exception:
        rollback_completed_renames(completed)
        raise

    for fid in ordered_ids:
        write_formation_manifest(connection, int(fid), media_dir=media_dir)


def reorder_trails_physically(connection, ordered_ids: list[int], media_dir: Path) -> None:
    rows = [
        connection.execute("SELECT * FROM trails WHERE id=?", (int(tid),)).fetchone()
        for tid in ordered_ids
    ]
    rows = [r for r in rows if r is not None]
    if not rows:
        return

    by_parent: dict[str, list[sqlite3.Row]] = {}
    for r in rows:
        sf = (r["source_folder"] or "").strip()
        if sf and os.path.isdir(win_long_path(sf)) and not is_under_dir(sf, media_dir):
            p = Path(os.path.abspath(strip_win_long_prefix(sf)))
            if p.parent != p:
                by_parent.setdefault(norm_path_key(p.parent), []).append(r)

    rename_pairs: list[tuple[Path, Path]] = []
    for _pkey, group_rows in by_parent.items():
        total = len(group_rows)
        for idx, r in enumerate(group_rows, 1):
            old_dir = Path(os.path.abspath(strip_win_long_prefix(r["source_folder"])))
            new_dir = old_dir.with_name(prefixed_name(old_dir.name, idx, total))
            rename_pairs.append((old_dir, new_dir))

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        for idx, tid in enumerate(ordered_ids, 1):
            connection.execute("UPDATE trails SET position=? WHERE id=?", (idx, int(tid)))
        for old_dir, new_dir in completed:
            _rewrite_path_prefix_in_db(connection, old_dir, new_dir)
    except Exception:
        rollback_completed_renames(completed)
        raise

    touched_formations = {r["formation"] for r in rows}
    for fid in touched_formations:
        write_formation_manifest(connection, fid, media_dir=media_dir)


def reorder_courses_physically(
    connection,
    ordered_ids: list[int],
    media_dir: Path,
    trail_id: int | None = None,
    has_section: bool = False,
    section_id: int | None = None,
) -> None:
    rows = [
        connection.execute("SELECT * FROM courses WHERE id=?", (int(cid),)).fetchone()
        for cid in ordered_ids
    ]
    rows = [r for r in rows if r is not None]
    if not rows:
        return

    # Only rename physical folders when reordering catalog courses (not guided trilha cross-links)
    is_guided = False
    if trail_id:
        trow = connection.execute("SELECT kind FROM trails WHERE id=?", (trail_id,)).fetchone()
        if trow and (trow["kind"] or "catalog") == "trilha":
            is_guided = True

    rename_pairs: list[tuple[Path, Path]] = []
    if not is_guided:
        by_parent: dict[str, list[sqlite3.Row]] = {}
        for r in rows:
            sf = infer_course_source_folder(connection, r["id"], media_dir)
            if sf and os.path.isdir(win_long_path(sf)) and sf.parent != sf:
                by_parent.setdefault(norm_path_key(sf.parent), []).append((r, sf))

        for _pkey, items in by_parent.items():
            total = len(items)
            for idx, (_r, old_dir) in enumerate(items, 1):
                new_dir = old_dir.with_name(prefixed_name(old_dir.name, idx, total))
                rename_pairs.append((old_dir, new_dir))

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        for idx, cid in enumerate(ordered_ids, 1):
            if trail_id and has_section:
                connection.execute(
                    "UPDATE courses SET position=?, trail_id=?, trail_section_id=? WHERE id=?",
                    (idx, trail_id, section_id, int(cid)),
                )
                connection.execute(
                    "UPDATE trail_courses SET position=?, section_id=? WHERE trail_id=? AND course_id=?",
                    (idx, section_id, trail_id, int(cid)),
                )
            else:
                connection.execute("UPDATE courses SET position=? WHERE id=?", (idx, int(cid)))
        for old_dir, new_dir in completed:
            _rewrite_path_prefix_in_db(connection, old_dir, new_dir)
    except Exception:
        rollback_completed_renames(completed)
        raise

    touched_formations = set()
    for r in rows:
        tr = connection.execute("SELECT formation FROM trails WHERE id=?", (r["trail_id"],)).fetchone()
        if tr:
            touched_formations.add(tr["formation"])
        write_course_manifest(connection, r["id"], media_dir=media_dir)
    for fid in touched_formations:
        write_formation_manifest(connection, fid, media_dir=media_dir)


def reorder_modules_physically(
    connection, ordered_ids: list[int], media_dir: Path, data_dir: Path | None = None
) -> None:
    rows = [
        connection.execute("SELECT * FROM modules WHERE id=?", (int(mid),)).fetchone()
        for mid in ordered_ids
    ]
    rows = [r for r in rows if r is not None]
    if not rows:
        return

    course_id = rows[0]["course"]
    course_dir = infer_course_source_folder(connection, course_id, media_dir)
    if course_dir and data_dir and len(rows) >= 2:
        for r in rows:
            ensure_module_folder(connection, r["id"], data_dir, media_dir, force_dir=True)
        rows = [
            connection.execute("SELECT * FROM modules WHERE id=?", (r["id"],)).fetchone()
            for r in rows
        ]
        rows = [r for r in rows if r is not None]

    # Identify dedicated physical module subfolders inside course_dir
    mod_dirs: list[tuple[sqlite3.Row, Path]] = []
    if course_dir:
        course_key = norm_path_key(course_dir)
        for r in rows:
            msf = (r["source_folder"] or "").strip()
            candidate: Path | None = None
            if msf and os.path.isdir(win_long_path(msf)) and norm_path_key(msf) != course_key:
                candidate = Path(os.path.abspath(strip_win_long_prefix(msf)))
            else:
                # Try matching 1st-level folder under course_dir if lessons live inside it
                vpaths = [
                    Path(os.path.abspath(strip_win_long_prefix(vr["video"])))
                    for vr in connection.execute(
                        "SELECT video FROM lessons WHERE module_id=? AND video<>''", (r["id"],)
                    ).fetchall()
                    if vr["video"] and is_under_dir(vr["video"], course_dir)
                ]
                if vpaths:
                    rel_firsts = {vp.relative_to(course_dir).parts[0] for vp in vpaths if len(vp.relative_to(course_dir).parts) >= 2}
                    if len(rel_firsts) == 1:
                        only_sub = course_dir / next(iter(rel_firsts))
                        # Only claim this subfolder as the module's dedicated folder if no other module uses it
                        other_hits = connection.execute(
                            "SELECT video FROM lessons WHERE course=? AND module_id<>? AND video<>''",
                            (course_id, r["id"]),
                        ).fetchall()
                        shared = any(is_under_dir(oh["video"], only_sub) for oh in other_hits)
                        if not shared and os.path.isdir(win_long_path(only_sub)):
                            candidate = only_sub
                    elif not candidate:
                        clean_cf = _sanitize_fs_name(strip_numeric_prefix(r["title"]) or r["title"]).casefold()
                        for sub in _natural_subdirs(course_dir):
                            if strip_numeric_prefix(sub.name).casefold() == clean_cf:
                                candidate = sub
                                break
            if candidate and candidate.parent != candidate and norm_path_key(candidate.parent) == course_key:
                mod_dirs.append((r, candidate))

    rename_pairs: list[tuple[Path, Path]] = []
    if len(mod_dirs) >= 1:
        if len(mod_dirs) == len(rows) or len(mod_dirs) >= 2:
            total = len(mod_dirs)
            for idx, (r, old_dir) in enumerate(mod_dirs, 1):
                new_dir = old_dir.with_name(prefixed_name(old_dir.name, idx, total))
                rename_pairs.append((old_dir, new_dir))
                connection.execute("UPDATE modules SET source_folder=? WHERE id=?", (str(old_dir), r["id"]))

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        for idx, mid in enumerate(ordered_ids, 1):
            connection.execute("UPDATE modules SET position=? WHERE id=?", (idx, int(mid)))
        for old_dir, new_dir in completed:
            _rewrite_path_prefix_in_db(connection, old_dir, new_dir)
    except Exception:
        rollback_completed_renames(completed)
        raise

    write_course_manifest(connection, course_id, media_dir=media_dir)


def reorder_inner_topics_physically(
    connection, module_id: int, ordered_topics: list[str], media_dir: Path, data_dir: Path | None = None
) -> None:
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return
    course_id = mod["course"]
    course_dir = infer_course_source_folder(connection, course_id, media_dir)

    rename_pairs: list[tuple[Path, Path]] = []
    if course_dir:
        base_dir = (
            Path(os.path.abspath(strip_win_long_prefix(mod["source_folder"])))
            if (mod["source_folder"] or "").strip() and os.path.isdir(win_long_path(mod["source_folder"]))
            else course_dir
        )

        # Group ordered_topics by parent folder path so depth-1 AND nested subfolders all preserve order!
        by_parent_order: dict[tuple[str, ...], list[str]] = {}
        for raw_topic in ordered_topics:
            parts = [p.strip() for p in str(raw_topic or "").split("/") if p.strip()]
            for depth in range(len(parts)):
                parent_key = tuple(parts[:depth])
                leaf = parts[depth]
                bucket = by_parent_order.setdefault(parent_key, [])
                if leaf not in bucket:
                    bucket.append(leaf)

        # Collect matched directories per parent_key (from lessons OR matching folder name under base_dir)
        for parent_key, ordered_leaves in by_parent_order.items():
            parent_dir = (
                _find_topic_folder_under(base_dir, list(parent_key), ordered_topics, create=False)
                if parent_key
                else base_dir
            )
            if parent_dir is None or not os.path.isdir(win_long_path(parent_dir)):
                continue

            matched_dirs: list[tuple[str, Path]] = []
            seen_dirs: set[str] = set()
            for leaf in ordered_leaves:
                full_topic = "/".join([*parent_key, leaf])
                only_dir: Path | None = None

                # 1. Check lessons explicitly assigned to this topic / subtopic
                vrows = connection.execute(
                    "SELECT video FROM lessons WHERE module_id=? AND (topic=? OR topic LIKE ?) AND video<>''",
                    (module_id, full_topic, f"{full_topic}/%"),
                ).fetchall()
                subfolders: set[Path] = set()
                for vr in vrows:
                    vp = Path(os.path.abspath(strip_win_long_prefix(vr["video"])))
                    if is_under_dir(vp, parent_dir):
                        rel = vp.relative_to(parent_dir).parts
                        if len(rel) >= 2:
                            subfolders.add(parent_dir / rel[0])
                if len(subfolders) == 1:
                    cand = next(iter(subfolders))
                    other = connection.execute(
                        "SELECT video FROM lessons WHERE module_id=? AND topic<>? AND topic NOT LIKE ? AND video<>''",
                        (module_id, full_topic, f"{full_topic}/%"),
                    ).fetchall()
                    if not any(is_under_dir(o["video"], cand) for o in other) and os.path.isdir(win_long_path(cand)):
                        only_dir = cand

                # 2. Match existing empty/named subfolder by sanitized clean name
                if only_dir is None:
                    clean_cf = _sanitize_fs_name(strip_numeric_prefix(leaf) or leaf).casefold()
                    for sub in _natural_subdirs(parent_dir):
                        if strip_numeric_prefix(sub.name).casefold() == clean_cf:
                            only_dir = sub
                            break

                # 3. Create missing Explorer folder if inside self-contained Acervo
                if only_dir is None and data_dir is not None:
                    acervo_root = get_acervo_root(connection, data_dir, media_dir)
                    if is_under_dir(parent_dir, acervo_root):
                        only_dir = _unique_child_path(
                            parent_dir,
                            prefixed_name(_sanitize_fs_name(strip_numeric_prefix(leaf) or leaf), len(matched_dirs) + 1, len(ordered_leaves)),
                        )
                        os.makedirs(win_long_path(only_dir), exist_ok=True)

                if only_dir is not None:
                    dkey = norm_path_key(only_dir)
                    if dkey not in seen_dirs and os.path.isdir(win_long_path(only_dir)):
                        seen_dirs.add(dkey)
                        matched_dirs.append((leaf, only_dir))

            if len(matched_dirs) >= 1 and (parent_key or len(matched_dirs) >= 2 or len(ordered_leaves) >= 1):
                # Avoid colliding if an external raw course has only 1 topic without prefix yet?
                # If len(matched_dirs) >= 2 or any already has a numeric prefix or is inside managed Acervo, renumber cleanly
                total = len(matched_dirs)
                for idx, (_leaf, old_dir) in enumerate(matched_dirs, 1):
                    if total == 1 and not extract_numeric_prefix(old_dir.name) and not data_dir:
                        continue
                    new_dir = old_dir.with_name(prefixed_name(old_dir.name, idx, total))
                    rename_pairs.append((old_dir, new_dir))

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        connection.execute(
            "UPDATE modules SET topics_json=? WHERE id=?",
            (json.dumps(ordered_topics, ensure_ascii=False), module_id),
        )
        for old_dir, new_dir in completed:
            _rewrite_path_prefix_in_db(connection, old_dir, new_dir)
    except Exception:
        rollback_completed_renames(completed)
        raise

    write_course_manifest(connection, course_id, media_dir=media_dir)


def reorder_lessons_physically(
    connection, module_id: int, ordered_ids: list[int], media_dir: Path
) -> None:
    mod = connection.execute("SELECT * FROM modules WHERE id=?", (module_id,)).fetchone()
    if not mod:
        return
    course_id = mod["course"]
    course_dir = infer_course_source_folder(connection, course_id, media_dir)

    lessons = [
        connection.execute("SELECT * FROM lessons WHERE id=? AND course=?", (int(lid), course_id)).fetchone()
        for lid in ordered_ids
    ]
    lessons = [l for l in lessons if l is not None]
    if not lessons:
        return

    # Group physical video files by their containing folder so each folder gets 01..N prefixes
    by_parent: dict[str, list[tuple[sqlite3.Row, Path]]] = {}
    for l in lessons:
        vpath_str = (l["video"] or "").strip()
        if not vpath_str or is_under_dir(vpath_str, media_dir):
            continue
        vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
        if os.path.isfile(win_long_path(vp)):
            by_parent.setdefault(norm_path_key(vp.parent), []).append((l, vp))

    rename_pairs: list[tuple[Path, Path]] = []
    lesson_new_video: dict[int, Path] = {}
    resource_updates: list[tuple[int, str, str]] = []  # (res_id, new_path, new_title)
    res_dir_renames: list[tuple[Path, Path]] = []

    for _pkey, dir_items in by_parent.items():
        total = len(dir_items)
        for idx, (lrow, old_video) in enumerate(dir_items, 1):
            old_stem = old_video.stem
            new_stem = prefixed_name(old_stem, idx, total)
            new_video = old_video.with_name(f"{new_stem}{old_video.suffix}")
            lesson_new_video[lrow["id"]] = new_video
            if str(old_video) != str(new_video):
                rename_pairs.append((old_video, new_video))

            # 1. All matching subtitles (same folder + subs/ subfolders)
            for sub in find_all_matching_transcripts(old_video, root=course_dir):
                sub_abs = Path(os.path.abspath(strip_win_long_prefix(str(sub))))
                if sub_abs.stem.casefold().startswith(old_stem.casefold()):
                    tail = sub_abs.name[len(old_stem):]
                    new_sub = sub_abs.with_name(f"{new_stem}{tail}")
                    rename_pairs.append((sub_abs, new_sub))

            # 2. Companion resource folders (e.g. "03 - API - Recursos/")
            res_dirs = find_matching_resource_dirs(old_video)
            for rdir in res_dirs:
                rdir_abs = Path(os.path.abspath(strip_win_long_prefix(str(rdir))))
                if rdir_abs.name.casefold().startswith(old_stem.casefold()):
                    tail = rdir_abs.name[len(old_stem):]
                    new_rdir = rdir_abs.with_name(f"{new_stem}{tail}")
                    rename_pairs.append((rdir_abs, new_rdir))
                    res_dir_renames.append((rdir_abs, new_rdir))

            # 3. Companion sibling files on disk + DB resources rows
            db_res_rows = connection.execute(
                "SELECT id, title, path FROM resources WHERE lesson=?", (lrow["id"],)
            ).fetchall()
            db_res_by_key = {
                norm_path_key(r["path"]): r for r in db_res_rows if r["path"]
            }

            sibling_files = find_matching_attachments(old_video)
            candidate_files: dict[str, Path] = {}
            for sf in sibling_files:
                sf_abs = Path(os.path.abspath(strip_win_long_prefix(str(sf))))
                # Skip files inside a resource folder (the folder itself is renamed!)
                if any(is_under_dir(sf_abs, rd) for rd in res_dirs):
                    continue
                candidate_files[norm_path_key(sf_abs)] = sf_abs
            for dkey, drow in db_res_by_key.items():
                p = Path(os.path.abspath(strip_win_long_prefix(drow["path"])))
                if any(is_under_dir(p, rd) for rd in res_dirs):
                    continue
                if norm_path_key(p.parent) == norm_path_key(old_video.parent) and os.path.isfile(win_long_path(p)):
                    if p.stem.casefold().startswith(old_stem.casefold()):
                        candidate_files[dkey] = p

            for ckey, sib in candidate_files.items():
                if sib.stem.casefold().startswith(old_stem.casefold()):
                    tail = sib.name[len(old_stem):]
                    new_sib = sib.with_name(f"{new_stem}{tail}")
                    rename_pairs.append((sib, new_sib))
                    if ckey in db_res_by_key:
                        drow = db_res_by_key[ckey]
                        new_title = new_sib.name if drow["title"] == sib.name else drow["title"]
                        resource_updates.append((drow["id"], str(new_sib), new_title))

            # Update DB resources inside renamed resource folders
            for drow in db_res_rows:
                if not drow["path"]:
                    continue
                p = Path(os.path.abspath(strip_win_long_prefix(drow["path"])))
                for old_rd, new_rd in res_dir_renames:
                    if is_under_dir(p, old_rd):
                        rel = p.relative_to(old_rd)
                        resource_updates.append((drow["id"], str(new_rd / rel), drow["title"]))
                        break

    completed = atomic_two_phase_rename(rename_pairs)
    try:
        for idx, lid in enumerate(ordered_ids, 1):
            lid_int = int(lid)
            if lid_int in lesson_new_video:
                connection.execute(
                    "UPDATE lessons SET module_id=?, section=?, position=?, video=? WHERE id=? AND course=?",
                    (module_id, mod["title"], idx, str(lesson_new_video[lid_int]), lid_int, course_id),
                )
            else:
                connection.execute(
                    "UPDATE lessons SET module_id=?, section=?, position=? WHERE id=? AND course=?",
                    (module_id, mod["title"], idx, lid_int, course_id),
                )
        for res_id, new_path, new_title in resource_updates:
            connection.execute(
                "UPDATE resources SET path=?, title=? WHERE id=?",
                (new_path, new_title, res_id),
            )
    except Exception:
        rollback_completed_renames(completed)
        raise

    write_course_manifest(connection, course_id, media_dir=media_dir)


# ---------------------------------------------------------------------------
# Manual Attachment Storage inside Course/Lesson Folder
# ---------------------------------------------------------------------------


def store_lesson_attachment_in_course_folder(
    file_storage,
    lesson_row,
    course_row,
    media_dir: Path,
    *,
    target_dir_override: Path | None = None,
) -> tuple[str, str]:
    """Save an uploaded attachment directly next to the lesson's video if folder-backed.

    For external courses, pass target_dir_override pointing to Acervo/_Externos/<course>/ so the
    external folder is never modified.
    Returns (stored_path, display_title). Returns ('', '') if no course folder is linked.
    """
    raw_name = Path(file_storage.filename or "anexo").name
    clean_orig = re.sub(r'[<>:"/\\|?*]', "_", raw_name).strip(". ") or "anexo"
    orig_stem = Path(clean_orig).stem
    orig_suffix = Path(clean_orig).suffix

    video_path_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    course_sf = (course_row["source_folder"] or "").strip() if course_row else ""

    target_dir: Path | None = None
    lesson_stem = ""
    prefix = ""

    if video_path_str and not is_under_dir(video_path_str, media_dir):
        vp = Path(os.path.abspath(strip_win_long_prefix(video_path_str)))
        if os.path.isdir(win_long_path(vp.parent)):
            target_dir = vp.parent
            lesson_stem = vp.stem
            prefix = extract_numeric_prefix(lesson_stem)
    if target_dir is None and course_sf and not is_under_dir(course_sf, media_dir):
        cf = Path(os.path.abspath(strip_win_long_prefix(course_sf)))
        if os.path.isdir(win_long_path(cf)):
            target_dir = cf
            pos = int(lesson_row["position"] or 1) if lesson_row else 1
            prefix = f"{pos:02d} - "

    if target_dir_override is not None:
        target_dir = Path(os.path.abspath(strip_win_long_prefix(str(target_dir_override))))
        if not prefix and lesson_row:
            pos = int(lesson_row["position"] or 1)
            prefix = f"{pos:02d} - "

    if target_dir is None:
        return "", ""

    if lesson_stem:
        if orig_stem.casefold().startswith(lesson_stem.casefold()):
            candidate_name = clean_orig
        elif prefix and clean_orig.casefold().startswith(prefix.casefold()):
            candidate_name = clean_orig
        else:
            # Pair seamlessly with video stem while keeping descriptive attachment name
            clean_desc = strip_numeric_prefix(orig_stem)
            if clean_desc.casefold() == strip_numeric_prefix(lesson_stem).casefold():
                candidate_name = f"{lesson_stem}{orig_suffix}"
            else:
                candidate_name = f"{lesson_stem} - {clean_desc}{orig_suffix}"
    else:
        candidate_name = clean_orig if (prefix and clean_orig.startswith(prefix)) else f"{prefix}{clean_orig}"

    dest = target_dir / candidate_name
    counter = 2
    while os.path.exists(win_long_path(dest)):
        dest = target_dir / f"{Path(candidate_name).stem} ({counter}){orig_suffix}"
        counter += 1

    os.makedirs(win_long_path(dest.parent), exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.{uuid4().hex[:8]}.part")
    try:
        file_storage.save(win_long_path(tmp))
        os.replace(win_long_path(tmp), win_long_path(dest))
    finally:
        if os.path.exists(win_long_path(tmp)):
            try:
                os.unlink(win_long_path(tmp))
            except OSError:
                pass

    return str(dest), dest.name


# ---------------------------------------------------------------------------
# Manifest Writers (_formacao_meta.json & _curso_meta.json) + Debounce
# ---------------------------------------------------------------------------


def write_course_manifest(connection, course_id: int, media_dir: Path | None = None) -> Path | None:
    from app_state import MEDIA
    from services import parse_prompts, parse_tasks

    resolved_media = media_dir or MEDIA
    course_row = connection.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    if not course_row:
        return None
    course_dir = infer_course_source_folder(connection, course_id, resolved_media)
    if not course_dir:
        return None
    # Keep manifests and exported assets strictly inside Acervo for external course folders
    manifest_dir = course_dir
    try:
        from app_state import DATA as _APP_DATA
        if is_external_folder(course_dir, connection, _APP_DATA, resolved_media):
            shadow = get_external_course_shadow_dir(connection, course_id, _APP_DATA, resolved_media, create=True)
            if shadow is not None:
                manifest_dir = shadow
    except Exception:
        pass

    trail_row = connection.execute("SELECT * FROM trails WHERE id=?", (course_row["trail_id"],)).fetchone()
    modules = connection.execute(
        "SELECT * FROM modules WHERE course=? ORDER BY position, id", (course_id,)
    ).fetchall()
    lessons = connection.execute(
        """SELECT l.*, m.uid AS module_uid, m.title AS module_title
           FROM lessons l JOIN modules m ON m.id=l.module_id
           WHERE l.course=? ORDER BY m.position, m.id, l.position, l.id""",
        (course_id,),
    ).fetchall()
    res_rows = connection.execute(
        """SELECT r.*, l.aula_uid FROM resources r JOIN lessons l ON l.id=r.lesson
           WHERE l.course=? ORDER BY r.id""",
        (course_id,),
    ).fetchall()
    res_by_lesson: dict[int, list[dict]] = {}
    for rr in res_rows:
        rpath = (rr["path"] or "").strip()
        rel = _safe_rel_path(rpath, course_dir)
        res_by_lesson.setdefault(rr["lesson"], []).append(
            {
                "uid": rr["uid"] or uuid4().hex,
                "title": rr["title"],
                "rel_path": rel,
                "abs_path": rpath if not rel else "",
            }
        )

    cover_rel = _export_asset_to_folder(course_row["cover"], manifest_dir, "course_cover", resolved_media)
    hcover_rel = _export_asset_to_folder(course_row["horizontal_cover"], manifest_dir, "course_hcover", resolved_media)

    sessoes_data = []
    for m in modules:
        try:
            topics = json.loads(m["topics_json"] or "[]")
            if not isinstance(topics, list):
                topics = []
        except ValueError:
            topics = []
        m_cover_rel = _export_asset_to_folder(m["cover"], manifest_dir, f"module_{m['id']}_cover", resolved_media)
        m_folder_rel = _safe_rel_path(m["source_folder"], course_dir)
        sessoes_data.append(
            {
                "uid": m["uid"] or uuid4().hex,
                "titulo_original": m["title"],
                "pasta_fisica": m_folder_rel,
                "ordem": m["position"],
                "descricao": m["description"] or "",
                "capa": m_cover_rel,
                "copiloto_ia": {
                    "prompt": m["copilot"] or "",
                    "subtitulo": m["copilot_subtitle"] or "",
                    "video_rel_path": _safe_rel_path(m["copilot_video"], course_dir),
                },
                "modulos_internos": [
                    {"titulo_original": str(t), "ordem": idx}
                    for idx, t in enumerate(topics, 1)
                    if str(t).strip()
                ],
            }
        )

    aulas_data = []
    lesson_id_to_uid: dict[int, str] = {}
    for l in lessons:
        auid = l["aula_uid"] or uuid4().hex
        lesson_id_to_uid[l["id"]] = auid
        vpath = (l["video"] or "").strip()
        arquivo_fisico = _safe_rel_path(vpath, course_dir)
        legenda_rel = ""
        legendas_rels: list[str] = []
        if vpath and os.path.isfile(win_long_path(vpath)):
            vp_clean = Path(strip_win_long_prefix(vpath))
            best_sub = find_matching_transcript(vp_clean, root=course_dir)
            if best_sub:
                legenda_rel = _safe_rel_path(best_sub, course_dir)
            for sub_p in find_all_matching_transcripts(vp_clean, root=course_dir):
                rel_p = _safe_rel_path(sub_p, course_dir)
                if rel_p and rel_p not in legendas_rels:
                    legendas_rels.append(rel_p)
        try:
            links_raw = json.loads(l["resource_links"] or "[]")
            if not isinstance(links_raw, list):
                links_raw = []
        except ValueError:
            links_raw = []
        try:
            hidden_raw = json.loads(
                (l["hidden_subtitles_json"] if "hidden_subtitles_json" in l.keys() else "[]") or "[]"
            )
            hidden_list = [str(x).strip() for x in hidden_raw if str(x).strip()] if isinstance(hidden_raw, list) else []
        except ValueError:
            hidden_list = []
        shadow_subs_rels: list[str] = []
        if manifest_dir != course_dir and vpath:
            vp_stem_cf = Path(strip_win_long_prefix(vpath)).stem.casefold()
            try:
                for dp, _dn, fns in os.walk(win_long_path(manifest_dir)):
                    c_dp = Path(strip_win_long_prefix(dp))
                    if c_dp.name.casefold() == ASSETS_DIR_NAME:
                        continue
                    for fn in fns:
                        fp = c_dp / fn
                        if fp.suffix.lower() not in {".srt", ".vtt", ".txt", ".idx"}:
                            continue
                        if fn.lower().endswith(".idx.srt"):
                            continue
                        fs_cf = fp.stem.casefold()
                        if fs_cf == vp_stem_cf or any(
                            fs_cf.startswith(f"{vp_stem_cf}{sep}") and " " not in fs_cf[len(vp_stem_cf) + 1 :]
                            for sep in (".", "_", "-")
                        ):
                            rel_s = _safe_rel_path(fp, manifest_dir)
                            if rel_s and rel_s not in shadow_subs_rels:
                                shadow_subs_rels.append(rel_s)
            except OSError:
                pass
        links_clean = [
            {
                "title": str(lk.get("title") or ""),
                "url": str(lk.get("url") or ""),
                "description": str(lk.get("description") or ""),
            }
            for lk in links_raw
            if isinstance(lk, dict) and str(lk.get("url") or "").strip()
        ]
        aulas_data.append(
            {
                "aula_uid": auid,
                "titulo_original": l["title"],
                "arquivo_fisico": arquivo_fisico,
                "ordem": l["position"],
                "sessao_uid": l["module_uid"] or "",
                "sessao_titulo": l["module_title"] or l["section"] or "Aulas",
                "modulo_interno": l["topic"] or "",
                "duration": float(l["duration"] or 0),
                "subtitulo": (l["subtitle"] if "subtitle" in l.keys() else "") or "",
                "descricao": l["description"] or "",
                "descricao_inferior": (l["footer_description"] if "footer_description" in l.keys() else "") or "",
                "legenda_rel_path": legenda_rel,
                "legendas_rel_paths": legendas_rels,
                "legendas_shadow_rel_paths": shadow_subs_rels,
                "hidden_subtitles": hidden_list,
                "transcricao": l["transcript"] or "",
                "visual_text": l["visual_text"] or "",
                "prompts": parse_prompts(l),
                "tasks": l["tasks"] or "",
                "tasks_items": parse_tasks(l),
                "links_externos": links_clean,
                "anexos": res_by_lesson.get(l["id"], []),
            }
        )

    # Export student progress keyed by stable aula_uid
    users_map = {
        u["id"]: {"name": u["name"], "role": u["role"]}
        for u in connection.execute("SELECT id, name, role FROM users").fetchall()
    }
    study_rows = connection.execute(
        """SELECT s.* FROM study s JOIN lessons l ON l.id=s.lesson WHERE l.course=?""",
        (course_id,),
    ).fetchall()
    xp_rows = connection.execute(
        """SELECT x.* FROM xp x JOIN lessons l ON l.id=x.lesson WHERE l.course=?""",
        (course_id,),
    ).fetchall()
    question_rows = connection.execute(
        """SELECT q.* FROM questions q JOIN lessons l ON l.id=q.lesson WHERE l.course=? ORDER BY q.id""",
        (course_id,),
    ).fetchall()

    progress_by_user: dict[int, dict] = {}
    for sr in study_rows:
        auid = lesson_id_to_uid.get(sr["lesson"])
        if not auid:
            continue
        uentry = progress_by_user.setdefault(sr["user"], {})
        try:
            task_ans_raw = json.loads((sr["task_answers"] if "task_answers" in sr.keys() else "{}") or "{}")
            if not isinstance(task_ans_raw, dict):
                task_ans_raw = {}
        except ValueError:
            task_ans_raw = {}
        uentry[auid] = {
            "done": bool(sr["done"]),
            "position": float(sr["position"] or 0),
            "favorite": bool(sr["favorite"]),
            "reaction": int(sr["reaction"] or 0),
            "note": sr["note"] or "",
            "tasks": sr["tasks"] or "",
            "task_answers": task_ans_raw,
            "touched": sr["touched"] or "",
            "xp_activities": [],
            "questions": [],
        }
    for xr in xp_rows:
        auid = lesson_id_to_uid.get(xr["lesson"])
        if not auid:
            continue
        uentry = progress_by_user.setdefault(xr["user"], {})
        aentry = uentry.setdefault(
            auid,
            {"done": False, "position": 0.0, "favorite": False, "reaction": 0, "note": "", "tasks": "", "touched": "", "xp_activities": [], "questions": []},
        )
        if xr["activity"]:
            aentry["xp_activities"].append(xr["activity"])
    for qr in question_rows:
        auid = lesson_id_to_uid.get(qr["lesson"])
        if not auid:
            continue
        uentry = progress_by_user.setdefault(qr["user"], {})
        aentry = uentry.setdefault(
            auid,
            {"done": False, "position": 0.0, "favorite": False, "reaction": 0, "note": "", "tasks": "", "touched": "", "xp_activities": [], "questions": []},
        )
        aentry["questions"].append({"body": qr["body"], "resolved": bool(qr["resolved"])})

    progresso_alunos = []
    for uid_int, aulas_map in progress_by_user.items():
        uinfo = users_map.get(uid_int)
        if not uinfo:
            continue
        progresso_alunos.append(
            {
                "user_name": uinfo["name"],
                "user_role": uinfo["role"],
                "aulas": aulas_map,
            }
        )

    manifest = {
        "schema_version": 1,
        "uid": course_row["uid"] or uuid4().hex,
        "titulo_original": course_row["title"],
        "pasta_fisica": course_dir.name,
        "is_external": manifest_dir != course_dir,
        "external_source_folder": str(course_dir) if manifest_dir != course_dir else "",
        "ordem": course_row["position"],
        "grupo_titulo": trail_row["title"] if trail_row else "",
        "grupo_uid": trail_row["uid"] if trail_row else "",
        "descricao": course_row["description"] or "",
        "level": course_row["level"] or "",
        "badge": course_row["badge"] or "",
        "display_mode": course_row["display_mode"] or "auto",
        "nested_mode": (course_row["nested_mode"] if "nested_mode" in course_row.keys() else "split") or "split",
        "direct": bool(course_row["direct"]),
        "cover_focus": course_row["cover_focus"] or "center",
        "cover_alt": course_row["cover_alt"] or "",
        "capa": cover_rel,
        "capa_horizontal": hcover_rel,
        "copiloto_ia": {
            "prompt": course_row["copilot"] or "",
            "subtitulo": course_row["copilot_subtitle"] or "",
            "video_rel_path": _safe_rel_path(course_row["copilot_video"], course_dir),
        },
        "sessoes": sessoes_data,
        "aulas": aulas_data,
        "progresso_alunos": progresso_alunos,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    target = manifest_dir / "_curso_meta.json"
    _atomic_write_json(target, manifest)
    return target


def write_formation_manifest(connection, formation_id: int, media_dir: Path | None = None) -> Path | None:
    from app_state import MEDIA

    resolved_media = media_dir or MEDIA
    frow = connection.execute("SELECT * FROM formations WHERE id=?", (formation_id,)).fetchone()
    if not frow:
        return None
    fdir = infer_formation_source_folder(connection, formation_id, resolved_media)
    if not fdir:
        return None
    manifest_fdir = fdir
    try:
        from app_state import DATA as _APP_DATA
        if is_external_folder(fdir, connection, _APP_DATA, resolved_media):
            shadow_fdir = get_external_formation_shadow_dir(connection, formation_id, _APP_DATA, resolved_media, create=True)
            if shadow_fdir is not None:
                manifest_fdir = shadow_fdir
    except Exception:
        pass

    cover_rel = _export_asset_to_folder(frow["cover"], manifest_fdir, "formation_cover", resolved_media)
    mobile_rel = _export_asset_to_folder(frow["mobile_cover"], manifest_fdir, "formation_mobile_cover", resolved_media)

    catalog_trails = connection.execute(
        "SELECT * FROM trails WHERE formation=? AND kind='catalog' ORDER BY position, id",
        (formation_id,),
    ).fetchall()
    grupos_data = []
    for tr in catalog_trails:
        tr_cover = _export_asset_to_folder(tr["cover"], manifest_fdir, f"grupo_{tr['id']}_cover", resolved_media)
        courses = connection.execute(
            "SELECT id, uid, title, source_folder, position FROM courses WHERE trail_id=? ORDER BY position, id",
            (tr["id"],),
        ).fetchall()
        grupos_data.append(
            {
                "uid": tr["uid"] or uuid4().hex,
                "titulo_original": tr["title"],
                "pasta_fisica": _safe_rel_path(tr["source_folder"], fdir),
                "ordem": tr["position"],
                "descricao": tr["description"] or "",
                "icone": tr["icon"] or "",
                "capa": tr_cover,
                "cursos": [
                    {
                        "uid": c["uid"],
                        "titulo_original": c["title"],
                        "rel_path": _safe_rel_path(c["source_folder"], fdir),
                        "ordem": c["position"],
                    }
                    for c in courses
                ],
            }
        )

    guided_trails = connection.execute(
        """SELECT t.* FROM trails t
           JOIN formation_trails ft ON ft.trail_id=t.id
           WHERE ft.formation_id=? AND t.kind='trilha'
           ORDER BY t.position, t.id""",
        (formation_id,),
    ).fetchall()
    trilhas_data = []
    for gt in guided_trails:
        gt_cover = _export_asset_to_folder(gt["cover"], manifest_fdir, f"trilha_{gt['id']}_cover", resolved_media)
        sections = connection.execute(
            "SELECT * FROM trail_sections WHERE trail_id=? ORDER BY position, id",
            (gt["id"],),
        ).fetchall()
        sec_map = {s["id"]: s["title"] for s in sections}
        steps = connection.execute(
            """SELECT tc.course_id, tc.section_id, tc.position, c.uid, c.title, c.source_folder
               FROM trail_courses tc
               JOIN courses c ON c.id=tc.course_id
               WHERE tc.trail_id=?
               ORDER BY tc.position, tc.course_id""",
            (gt["id"],),
        ).fetchall()
        trilhas_data.append(
            {
                "uid": gt["uid"] or uuid4().hex,
                "titulo_original": gt["title"],
                "ordem": gt["position"],
                "descricao": gt["description"] or "",
                "icone": gt["icon"] or "",
                "capa": gt_cover,
                "lock_progression": bool(gt["lock_progression"]),
                "secoes": [
                    {"titulo_original": s["title"], "ordem": s["position"]} for s in sections
                ],
                "etapas": [
                    {
                        "course_uid": st["uid"],
                        "course_titulo": st["title"],
                        "course_rel_path": _safe_rel_path(st["source_folder"], fdir),
                        "secao_titulo": sec_map.get(st["section_id"], ""),
                        "ordem": st["position"],
                    }
                    for st in steps
                ],
            }
        )

    cat_slug = (frow["category"] or "formacao").strip() or "formacao"
    if cat_slug == "trilha":
        cat_slug = "formacao"
    cat_row = connection.execute(
        "SELECT label FROM portal_categories WHERE slug=?",
        (cat_slug,),
    ).fetchone()
    cat_label = (cat_row["label"] if cat_row else "") or cat_slug

    manifest = {
        "schema_version": 1,
        "uid": frow["uid"] or uuid4().hex,
        "titulo_original": frow["title"],
        "pasta_fisica": fdir.name,
        "ordem": frow["position"],
        "categoria": cat_slug,
        "categoria_label": cat_label,
        "descricao": frow["description"] or "",
        "cover_alt": frow["cover_alt"] or "",
        "capa": cover_rel,
        "capa_mobile": mobile_rel,
        "archived": bool(frow["archived"]),
        "grupos": grupos_data,
        "trilhas_guiadas": trilhas_data,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    target = manifest_fdir / "_formacao_meta.json"
    _atomic_write_json(target, manifest)
    return target


def sync_course_manifest_for_lesson(connection, lesson_id: int, media_dir: Path | None = None) -> None:
    row = connection.execute("SELECT course FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if row:
        write_course_manifest(connection, row["course"], media_dir=media_dir)


def schedule_course_manifest_sync(
    course_id: int, db_path: Path, media_dir: Path, delay: float = 12.0, immediate: bool = False
) -> None:
    """Debounce _curso_meta.json writes during continuous playback position updates."""
    if immediate or os.environ.get("ATELIER_DISABLE_DEBOUNCE") == "1":
        with _DEBOUNCE_LOCK:
            existing = _DEBOUNCE_TIMERS.pop(course_id, None)
            if existing:
                existing.cancel()
        with closing(sqlite3.connect(db_path)) as conn:
            conn.row_factory = sqlite3.Row
            write_course_manifest(conn, course_id, media_dir=media_dir)
        return

    def _run():
        with _DEBOUNCE_LOCK:
            _DEBOUNCE_TIMERS.pop(course_id, None)
        try:
            with closing(sqlite3.connect(db_path)) as conn:
                conn.row_factory = sqlite3.Row
                write_course_manifest(conn, course_id, media_dir=media_dir)
        except Exception:
            logger.exception("Debounced manifest sync failed for course %s", course_id)

    with _DEBOUNCE_LOCK:
        existing = _DEBOUNCE_TIMERS.pop(course_id, None)
        if existing:
            existing.cancel()
        timer = threading.Timer(delay, _run)
        timer.daemon = True
        _DEBOUNCE_TIMERS[course_id] = timer
        timer.start()


def flush_course_manifest_sync(connection, course_id: int, media_dir: Path | None = None) -> None:
    with _DEBOUNCE_LOCK:
        existing = _DEBOUNCE_TIMERS.pop(course_id, None)
        if existing:
            existing.cancel()
    write_course_manifest(connection, course_id, media_dir=media_dir)


# ---------------------------------------------------------------------------
# Force Sync All Manifests (SQLite -> Disk)
# ---------------------------------------------------------------------------


def _merge_duplicate_lessons(connection, primary_id: int, dup_id: int) -> None:
    """Merge study progress, XP, questions, resources, and non-empty metadata from dup_id into primary_id, then delete dup_id."""
    p = connection.execute("SELECT * FROM lessons WHERE id=?", (primary_id,)).fetchone()
    d = connection.execute("SELECT * FROM lessons WHERE id=?", (dup_id,)).fetchone()
    if not p or not d or primary_id == dup_id:
        return

    connection.execute(
        """UPDATE lessons SET
             video = CASE WHEN COALESCE(video,'')='' THEN ? ELSE video END,
             transcript = CASE WHEN COALESCE(transcript,'')='' THEN ? ELSE transcript END,
             prompt = CASE WHEN COALESCE(prompt,'')='' THEN ? ELSE prompt END,
             prompts_json = CASE WHEN COALESCE(prompts_json,'') IN ('','[]') THEN ? ELSE prompts_json END,
             tasks = CASE WHEN COALESCE(tasks,'')='' THEN ? ELSE tasks END,
             description = CASE WHEN COALESCE(description,'')='' THEN ? ELSE description END,
             resource_links = CASE WHEN COALESCE(resource_links,'') IN ('','[]') THEN ? ELSE resource_links END,
             visual_text = CASE WHEN COALESCE(visual_text,'')='' THEN ? ELSE visual_text END,
             duration = CASE WHEN COALESCE(duration,0)<=0 THEN ? ELSE duration END
           WHERE id=?""",
        (
            d["video"],
            d["transcript"],
            d["prompt"],
            d["prompts_json"],
            d["tasks"],
            d["description"],
            d["resource_links"],
            d["visual_text"],
            d["duration"],
            primary_id,
        ),
    )

    existing_res_keys = {
        norm_path_key(r["path"])
        for r in connection.execute("SELECT path FROM resources WHERE lesson=?", (primary_id,)).fetchall()
        if r["path"]
    }
    for rr in connection.execute("SELECT * FROM resources WHERE lesson=?", (dup_id,)).fetchall():
        rkey = norm_path_key(rr["path"]) if rr["path"] else ""
        if rkey and rkey in existing_res_keys:
            connection.execute("DELETE FROM resources WHERE id=?", (rr["id"],))
        else:
            connection.execute("UPDATE resources SET lesson=? WHERE id=?", (primary_id, rr["id"]))
            if rkey:
                existing_res_keys.add(rkey)

    for st in connection.execute("SELECT * FROM study WHERE lesson=?", (dup_id,)).fetchall():
        p_st = connection.execute(
            "SELECT * FROM study WHERE user=? AND lesson=?", (st["user"], primary_id)
        ).fetchone()
        if not p_st:
            connection.execute("UPDATE study SET lesson=? WHERE user=? AND lesson=?", (primary_id, st["user"], dup_id))
        else:
            connection.execute(
                """UPDATE study SET
                     done = MAX(done, ?),
                     favorite = MAX(favorite, ?),
                     position = MAX(position, ?),
                     reaction = CASE WHEN reaction=0 THEN ? ELSE reaction END,
                     note = CASE WHEN COALESCE(note,'')='' THEN ? ELSE note END,
                     tasks = CASE WHEN COALESCE(tasks,'')='' THEN ? ELSE tasks END
                   WHERE user=? AND lesson=?""",
                (
                    st["done"],
                    st["favorite"],
                    st["position"],
                    st["reaction"],
                    st["note"],
                    st["tasks"],
                    st["user"],
                    primary_id,
                ),
            )
            connection.execute("DELETE FROM study WHERE user=? AND lesson=?", (st["user"], dup_id))

    for xr in connection.execute("SELECT * FROM xp WHERE lesson=?", (dup_id,)).fetchall():
        connection.execute(
            "INSERT OR IGNORE INTO xp(user, lesson, activity, points) VALUES(?, ?, ?, ?)",
            (xr["user"], primary_id, xr["activity"], xr["points"]),
        )
    connection.execute("DELETE FROM xp WHERE lesson=?", (dup_id,))
    connection.execute("UPDATE questions SET lesson=? WHERE lesson=?", (primary_id, dup_id))
    connection.execute("DELETE FROM media_jobs WHERE lesson=?", (dup_id,))
    for tbl in ("subtitle_jobs",):
        if connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (tbl,)).fetchone():
            connection.execute(f"DELETE FROM {tbl} WHERE lesson_id=?", (dup_id,))
    connection.execute("DELETE FROM lesson_uploads WHERE lesson=?", (dup_id,))
    connection.execute("DELETE FROM lessons WHERE id=?", (dup_id,))


def deduplicate_catalog(connection, media_dir: Path | None = None) -> dict:
    """Merge duplicate resources, lessons, trails, courses, and formations inherited from legacy imports."""
    merged_resources = 0
    merged_lessons = 0
    merged_trails = 0
    merged_courses = 0
    merged_formations = 0

    # 1. Duplicate resources per lesson pointing to identical normalized path
    seen_res: dict[tuple[int, str], int] = {}
    for rr in connection.execute("SELECT id, lesson, path, uid FROM resources ORDER BY id").fetchall():
        rp = (rr["path"] or "").strip()
        if not rp:
            continue
        k = (rr["lesson"], norm_path_key(rp))
        if k in seen_res:
            connection.execute("DELETE FROM resources WHERE id=?", (rr["id"],))
            merged_resources += 1
        else:
            seen_res[k] = rr["id"]

    # 2. Duplicate lessons inside the same course pointing to exact same video file on disk
    by_course_vid: dict[tuple[int, str], list[sqlite3.Row]] = {}
    for lr in connection.execute("SELECT * FROM lessons ORDER BY id").fetchall():
        vp = (lr["video"] or "").strip()
        if vp:
            by_course_vid.setdefault((lr["course"], norm_path_key(vp)), []).append(lr)
    for _k, rows in by_course_vid.items():
        if len(rows) <= 1:
            continue
        def _lesson_score(r):
            res_cnt = connection.execute("SELECT COUNT(*) FROM resources WHERE lesson=?", (r["id"],)).fetchone()[0]
            has_tr = 1 if (r["transcript"] or "").strip() else 0
            st_cnt = connection.execute("SELECT COUNT(*) FROM study WHERE lesson=?", (r["id"],)).fetchone()[0]
            return (-(res_cnt + has_tr * 2 + st_cnt * 3), r["id"])
        ordered = sorted(rows, key=_lesson_score)
        primary_id = ordered[0]["id"]
        for dup in ordered[1:]:
            _merge_duplicate_lessons(connection, primary_id, dup["id"])
            merged_lessons += 1

    # 3. Duplicate lessons in same module & title where one has valid video on disk and another has missing/empty video
    by_mod_title: dict[tuple[int, str], list[sqlite3.Row]] = {}
    for lr in connection.execute("SELECT * FROM lessons ORDER BY id").fetchall():
        tkey = (lr["title"] or "").strip().casefold()
        if tkey:
            by_mod_title.setdefault((lr["module_id"], tkey), []).append(lr)
    for _k, rows in by_mod_title.items():
        if len(rows) <= 1:
            continue
        valid = [r for r in rows if (r["video"] or "").strip() and os.path.isfile(win_long_path(r["video"]))]
        invalid = [r for r in rows if r["id"] not in {v["id"] for v in valid}]
        if valid and invalid:
            primary_id = valid[0]["id"]
            for dup in invalid:
                _merge_duplicate_lessons(connection, primary_id, dup["id"])
                merged_lessons += 1

    # 4. Duplicate catalog trails inside the same formation with same normalized title
    seen_trails: dict[tuple[int, str], int] = {}
    for tr in connection.execute(
        "SELECT id, formation, title FROM trails WHERE COALESCE(kind,'catalog')='catalog' ORDER BY position, id"
    ).fetchall():
        tk = (tr["formation"], (tr["title"] or "").strip().casefold())
        if tk in seen_trails:
            keep_tid = seen_trails[tk]
            keep_row = connection.execute("SELECT title FROM trails WHERE id=?", (keep_tid,)).fetchone()
            connection.execute(
                "UPDATE courses SET trail_id=?, trail=? WHERE trail_id=?",
                (keep_tid, keep_row["title"], tr["id"]),
            )
            connection.execute(
                "UPDATE OR IGNORE formation_trails SET trail_id=? WHERE trail_id=?",
                (keep_tid, tr["id"]),
            )
            connection.execute("DELETE FROM formation_trails WHERE trail_id=?", (tr["id"],))
            connection.execute("DELETE FROM trails WHERE id=?", (tr["id"],))
            merged_trails += 1
        else:
            seen_trails[tk] = tr["id"]

    # 5. Duplicate courses pointing to exact same source_folder
    by_course_sf: dict[str, list[sqlite3.Row]] = {}
    for cr in connection.execute("SELECT * FROM courses WHERE COALESCE(source_folder,'')<>'' ORDER BY id").fetchall():
        if media_dir and is_under_dir(cr["source_folder"], media_dir):
            continue
        by_course_sf.setdefault(norm_path_key(cr["source_folder"]), []).append(cr)
    for _sfk, rows in by_course_sf.items():
        if len(rows) <= 1:
            continue
        def _course_score(r):
            lcnt = connection.execute("SELECT COUNT(*) FROM lessons WHERE course=?", (r["id"],)).fetchone()[0]
            return (-lcnt, r["id"])
        ordered = sorted(rows, key=_course_score)
        keep_cid = ordered[0]["id"]
        for dup in ordered[1:]:
            dcid = dup["id"]
            for lr in connection.execute("SELECT id, module_id, title, video FROM lessons WHERE course=?", (dcid,)).fetchall():
                vp = (lr["video"] or "").strip()
                match = None
                if vp:
                    for cand in connection.execute("SELECT id, video FROM lessons WHERE course=? AND video<>''", (keep_cid,)).fetchall():
                        if norm_path_key(cand["video"]) == norm_path_key(vp):
                            match = cand["id"]
                            break
                if match:
                    _merge_duplicate_lessons(connection, match, lr["id"])
                    merged_lessons += 1
            connection.execute(
                "INSERT OR IGNORE INTO course_enrollments(user_id, course_id) SELECT user_id, ? FROM course_enrollments WHERE course_id=?",
                (keep_cid, dcid),
            )
            connection.execute("DELETE FROM course_enrollments WHERE course_id=?", (dcid,))
            connection.execute(
                "INSERT OR IGNORE INTO trail_courses(trail_id, course_id, section_id, position) SELECT trail_id, ?, section_id, position FROM trail_courses WHERE course_id=?",
                (keep_cid, dcid),
            )
            connection.execute("DELETE FROM trail_courses WHERE course_id=?", (dcid,))
            # Delete remaining lessons/modules of duplicate course if empty/duplicates
            rem = connection.execute("SELECT COUNT(*) FROM lessons WHERE course=?", (dcid,)).fetchone()[0]
            if rem == 0:
                connection.execute("DELETE FROM modules WHERE course=?", (dcid,))
                connection.execute("DELETE FROM courses WHERE id=?", (dcid,))
                merged_courses += 1

    # 6. Duplicate non-archived formations pointing to exact same source_folder
    by_form_sf: dict[str, list[sqlite3.Row]] = {}
    for fr in connection.execute(
        "SELECT * FROM formations WHERE archived=0 AND COALESCE(source_folder,'')<>'' ORDER BY position, id"
    ).fetchall():
        if media_dir and is_under_dir(fr["source_folder"], media_dir):
            continue
        by_form_sf.setdefault(norm_path_key(fr["source_folder"]), []).append(fr)
    for _fk, rows in by_form_sf.items():
        if len(rows) <= 1:
            continue
        keep_fid = rows[0]["id"]
        for dup in rows[1:]:
            dfid = dup["id"]
            connection.execute("UPDATE trails SET formation=? WHERE formation=?", (keep_fid, dfid))
            connection.execute(
                "INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position) SELECT ?, trail_id, position FROM formation_trails WHERE formation_id=?",
                (keep_fid, dfid),
            )
            connection.execute("DELETE FROM formation_trails WHERE formation_id=?", (dfid,))
            connection.execute(
                "INSERT OR IGNORE INTO formation_enrollments(user_id, formation_id) SELECT user_id, ? FROM formation_enrollments WHERE formation_id=?",
                (keep_fid, dfid),
            )
            connection.execute("DELETE FROM formation_enrollments WHERE formation_id=?", (dfid,))
            connection.execute("DELETE FROM formations WHERE id=?", (dfid,))
            merged_formations += 1

    return {
        "merged_resources": merged_resources,
        "merged_lessons": merged_lessons,
        "merged_trails": merged_trails,
        "merged_courses": merged_courses,
        "merged_formations": merged_formations,
        "merged_total": merged_resources + merged_lessons + merged_trails + merged_courses + merged_formations,
    }


def _consolidate_media_asset_to_folder(
    connection,
    table: str,
    col: str,
    row_id: int,
    cur_path: str,
    folder: Path,
    asset_name: str,
    media_dir: Path,
    *,
    external_source_dir: Path | None = None,
) -> int:
    """Move a cover/asset file from media_dir into <folder>/_atelier_assets/, or copy out of a legacy external _atelier_assets/."""
    if not cur_path:
        return 0
    in_media = is_under_dir(cur_path, media_dir)
    in_ext_assets = (
        external_source_dir is not None
        and is_under_dir(cur_path, external_source_dir / ASSETS_DIR_NAME)
        and not is_under_dir(cur_path, folder)
    )
    if not in_media and not in_ext_assets:
        return 0
    src = Path(os.path.abspath(strip_win_long_prefix(cur_path)))
    if not os.path.isfile(win_long_path(src)):
        return 0
    dest = folder / ASSETS_DIR_NAME / f"{asset_name}{src.suffix.lower() or '.webp'}"
    # Only move (instead of copying) if inside media_dir and no other row references this exact source path
    refs = 0
    if in_media:
        src_k = norm_path_key(src)
        for tbl, cols in (
            ("formations", ("cover", "mobile_cover")),
            ("trails", ("cover",)),
            ("courses", ("cover", "horizontal_cover", "copilot_video")),
            ("modules", ("cover", "copilot_video")),
        ):
            for c_name in cols:
                for r in connection.execute(f"SELECT id, {c_name} AS v FROM {tbl} WHERE {c_name}<>''").fetchall():
                    if not (tbl == table and c_name == col and r["id"] == row_id):
                        if norm_path_key(r["v"]) == src_k:
                            refs += 1
    if in_media and refs == 0:
        final_path = _move_file_into(src, dest)
    else:
        os.makedirs(win_long_path(dest.parent), exist_ok=True)
        final_path = dest
        if norm_path_key(src) != norm_path_key(final_path):
            with open(win_long_path(src), "rb") as rf, open(win_long_path(final_path), "wb") as wf:
                shutil.copyfileobj(rf, wf)
    connection.execute(f"UPDATE {table} SET {col}=? WHERE id=?", (str(final_path), row_id))
    return 1


def consolidate_formation_assets(connection, formation_id: int, data_dir: Path, media_dir: Path) -> int:
    """Move a formation's (and its trails') covers out of dados/arquivos/ into its _atelier_assets/ (shadow in Acervo/_Externos/ for external folders)."""
    resolved_media = Path(_canon_abs_path(media_dir))
    resolved_data = Path(_canon_abs_path(data_dir))
    f = connection.execute("SELECT * FROM formations WHERE id=?", (formation_id,)).fetchone()
    if not f:
        return 0
    fdir = ensure_formation_folder(connection, formation_id, resolved_data, resolved_media)
    if not fdir:
        return 0
    ext_src: Path | None = None
    asset_dir = fdir
    if is_external_folder(fdir, connection, resolved_data, resolved_media):
        shadow_fdir = get_external_formation_shadow_dir(connection, formation_id, resolved_data, resolved_media, create=True)
        if shadow_fdir is not None:
            asset_dir = shadow_fdir
            ext_src = fdir
    moved = 0
    moved += _consolidate_media_asset_to_folder(
        connection, "formations", "cover", f["id"], f["cover"] or "", asset_dir, "formation_cover", resolved_media, external_source_dir=ext_src
    )
    moved += _consolidate_media_asset_to_folder(
        connection, "formations", "mobile_cover", f["id"], f["mobile_cover"] or "", asset_dir, "formation_mobile_cover", resolved_media, external_source_dir=ext_src
    )
    for tr in connection.execute("SELECT id, kind, cover FROM trails WHERE formation=?", (formation_id,)).fetchall():
        if (tr["cover"] or "").strip():
            prefix = "trilha" if (tr["kind"] or "catalog") == "trilha" else "grupo"
            moved += _consolidate_media_asset_to_folder(
                connection, "trails", "cover", tr["id"], tr["cover"], asset_dir, f"{prefix}_{tr['id']}_cover", resolved_media, external_source_dir=ext_src
            )
    return moved


def consolidate_course_assets(connection, course_id: int, data_dir: Path, media_dir: Path) -> int:
    """Move a course's (and its modules') covers/copilot videos out of dados/arquivos/ into _atelier_assets/ (shadow in Acervo/_Externos/ for external folders)."""
    resolved_media = Path(_canon_abs_path(media_dir))
    resolved_data = Path(_canon_abs_path(data_dir))
    c = connection.execute("SELECT * FROM courses WHERE id=?", (course_id,)).fetchone()
    if not c:
        return 0
    cdir = ensure_course_folder(connection, course_id, resolved_data, resolved_media)
    if not cdir:
        return 0
    ext_src: Path | None = None
    asset_dir = cdir
    if is_external_folder(cdir, connection, resolved_data, resolved_media):
        shadow_cdir = get_external_course_shadow_dir(connection, course_id, resolved_data, resolved_media, create=True)
        if shadow_cdir is not None:
            asset_dir = shadow_cdir
            ext_src = cdir
    moved = 0
    moved += _consolidate_media_asset_to_folder(
        connection, "courses", "cover", c["id"], c["cover"] or "", asset_dir, "course_cover", resolved_media, external_source_dir=ext_src
    )
    moved += _consolidate_media_asset_to_folder(
        connection, "courses", "horizontal_cover", c["id"], c["horizontal_cover"] or "", asset_dir, "course_hcover", resolved_media, external_source_dir=ext_src
    )
    moved += _consolidate_media_asset_to_folder(
        connection, "courses", "copilot_video", c["id"], c["copilot_video"] or "", asset_dir, "course_copilot", resolved_media, external_source_dir=ext_src
    )
    for mod in connection.execute("SELECT id, cover, copilot_video FROM modules WHERE course=?", (course_id,)).fetchall():
        moved += _consolidate_media_asset_to_folder(
            connection, "modules", "cover", mod["id"], mod["cover"] or "", asset_dir, f"module_{mod['id']}_cover", resolved_media, external_source_dir=ext_src
        )
        moved += _consolidate_media_asset_to_folder(
            connection, "modules", "copilot_video", mod["id"], mod["copilot_video"] or "", asset_dir, f"module_{mod['id']}_copilot", resolved_media, external_source_dir=ext_src
        )
    return moved


def purge_orphaned_media_dir(connection, media_dir: Path) -> int:
    """Remove stale unreferenced files inside legacy dados/arquivos/ so nothing duplicates outside Acervo."""
    resolved_media = Path(_canon_abs_path(media_dir))
    if not resolved_media.is_dir():
        return 0
    refs: set[str] = set()
    for tbl, cols in (
        ("formations", ("cover", "mobile_cover")),
        ("trails", ("cover",)),
        ("courses", ("cover", "horizontal_cover", "copilot_video")),
        ("modules", ("cover", "copilot_video")),
        ("lessons", ("video",)),
        ("resources", ("path",)),
        ("platform_resources", ("file_path",)),
    ):
        for col in cols:
            for (val,) in connection.execute(f"SELECT {col} FROM {tbl} WHERE COALESCE({col},'')<>''").fetchall():
                refs.add(norm_path_key(val))
    purged = 0
    try:
        entries = list(resolved_media.iterdir())
    except OSError:
        return 0
    for entry in entries:
        if not entry.is_file() or entry.name.endswith(".part"):
            continue
        if norm_path_key(entry) not in refs:
            try:
                entry.unlink(missing_ok=True)
                purged += 1
            except OSError:
                pass
    return purged


def quarantine_acervo_item(
    connection,
    target_path: str | Path,
    data_dir: Path,
    media_dir: Path,
    companion_paths: list[str | Path] | None = None,
) -> Path | None:
    """Safely move a deleted Acervo-managed folder or lesson files into <AcervoRoot>/_Lixeira so live_sync never resurrects it."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    trash_root = acervo_root / "_Lixeira"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    notify_internal_write(4.0)

    def _move_to_trash(src_item: str | Path, subfolder: str = "") -> Path | None:
        raw = str(src_item or "").strip()
        if not raw:
            return None
        cand = Path(_canon_abs_path(raw))
        if norm_path_key(cand) in {norm_path_key(acervo_root), norm_path_key(trash_root)}:
            return None
        if not is_under_dir(cand, acervo_root) or is_under_dir(cand, trash_root):
            return None
        if not os.path.exists(win_long_path(cand)):
            return None
        dest_parent = trash_root / subfolder if subfolder else trash_root
        os.makedirs(win_long_path(dest_parent), exist_ok=True)
        dest = _unique_child_path(dest_parent, f"{stamp}_{cand.name}")
        try:
            os.rename(win_long_path(cand), win_long_path(dest))
            return dest
        except OSError:
            return None

    moved_main = None
    raw_main = str(target_path or "").strip()
    if raw_main:
        cand_main = Path(_canon_abs_path(raw_main))
        if os.path.isdir(win_long_path(cand_main)):
            moved_main = _move_to_trash(cand_main)
        elif os.path.isfile(win_long_path(cand_main)):
            moved_main = _move_to_trash(cand_main, subfolder="aulas")

    for cp in companion_paths or []:
        if cp:
            _move_to_trash(cp, subfolder="aulas")

    return moved_main


def _calc_path_size_and_files(path: Path) -> tuple[int, int]:
    """Return (total_bytes, file_count) for a file or folder, long-path safe."""
    if fs_is_file(path):
        return fs_stat_size(path), 1
    total_bytes = 0
    file_count = 0
    try:
        for dirpath, _dirnames, filenames in os.walk(win_long_path(path)):
            for fn in filenames:
                fp = Path(strip_win_long_prefix(dirpath)) / fn
                total_bytes += fs_stat_size(fp)
                file_count += 1
    except OSError:
        pass
    return total_bytes, file_count


def _force_remove_tree_or_file(path: Path) -> None:
    """Permanently delete a file or folder tree on Windows (Shift+Del, handles >260 chars & readonly)."""
    import stat

    def _clear_readonly(func, target_path, _exc_info=None):
        try:
            os.chmod(target_path, stat.S_IWRITE)
            func(target_path)
        except OSError:
            raise

    lp = win_long_path(path)
    if fs_is_file(path):
        try:
            os.chmod(lp, stat.S_IWRITE)
        except OSError:
            pass
        os.unlink(lp)
    elif fs_is_dir(path):
        try:
            shutil.rmtree(lp, onexc=_clear_readonly)
        except TypeError:
            shutil.rmtree(lp, onerror=_clear_readonly)


def list_acervo_trash(connection, data_dir: Path, media_dir: Path) -> dict:
    """List items quarantined in <AcervoRoot>/_Lixeira with counts and disk usage."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    trash_root = acervo_root / "_Lixeira"
    items: list[dict] = []
    total_bytes = 0
    total_files = 0

    if not fs_is_dir(trash_root):
        return {
            "trash_root": str(trash_root),
            "exists": False,
            "items": [],
            "item_count": 0,
            "total_files": 0,
            "total_bytes": 0,
        }

    def _collect_entry(entry_path: Path, rel_path: str) -> None:
        nonlocal total_bytes, total_files
        sz, cnt = _calc_path_size_and_files(entry_path)
        try:
            mtime = os.stat(win_long_path(entry_path)).st_mtime
        except OSError:
            mtime = 0.0
        total_bytes += sz
        total_files += cnt
        items.append(
            {
                "name": entry_path.name,
                "rel_path": rel_path.replace("\\", "/"),
                "kind": "folder" if fs_is_dir(entry_path) else "file",
                "size_bytes": sz,
                "file_count": cnt,
                "modified_at": datetime.fromtimestamp(mtime, timezone.utc).isoformat() if mtime else "",
            }
        )

    try:
        with os.scandir(win_long_path(trash_root)) as it:
            top_entries = sorted(
                (Path(strip_win_long_prefix(e.path)) for e in it),
                key=lambda p: natural_sort_key(p.name),
            )
    except OSError:
        top_entries = []

    for entry in top_entries:
        if entry.name.casefold() == "aulas" and fs_is_dir(entry):
            try:
                with os.scandir(win_long_path(entry)) as sub_it:
                    sub_entries = sorted(
                        (Path(strip_win_long_prefix(se.path)) for se in sub_it),
                        key=lambda p: natural_sort_key(p.name),
                    )
            except OSError:
                sub_entries = []
            for sub_entry in sub_entries:
                _collect_entry(sub_entry, f"aulas/{sub_entry.name}")
        else:
            _collect_entry(entry, entry.name)

    items.sort(key=lambda item: item.get("modified_at") or "", reverse=True)
    return {
        "trash_root": str(trash_root),
        "exists": True,
        "items": items,
        "item_count": len(items),
        "total_files": total_files,
        "total_bytes": total_bytes,
    }


def delete_acervo_trash_item(
    connection, data_dir: Path, media_dir: Path, rel_path: str
) -> dict:
    """Permanently delete a single item inside <AcervoRoot>/_Lixeira."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    trash_root = acervo_root / "_Lixeira"
    clean_rel = str(rel_path or "").strip().lstrip("/\\")
    if not clean_rel:
        raise ValueError("Informe o item da lixeira para excluir.")
    cand = _resolve_rel_path(trash_root, clean_rel)
    if cand is None or norm_path_key(cand) == norm_path_key(trash_root) or not is_under_dir(cand, trash_root):
        raise ValueError("Caminho inválido dentro da lixeira.")
    if not fs_exists(cand):
        return {"deleted_items": 0, "freed_bytes": 0}
    freed_bytes, _ = _calc_path_size_and_files(cand)
    notify_internal_write(4.0)
    try:
        _force_remove_tree_or_file(cand)
    except PermissionError as exc:
        raise FileInUseError(cand) from exc
    aulas_dir = trash_root / "aulas"
    if fs_is_dir(aulas_dir):
        try:
            with os.scandir(win_long_path(aulas_dir)) as it:
                if next(it, None) is None:
                    os.rmdir(win_long_path(aulas_dir))
        except OSError:
            pass
    return {"deleted_items": 1, "freed_bytes": freed_bytes}


def empty_acervo_trash(connection, data_dir: Path, media_dir: Path) -> dict:
    """Permanently delete everything inside <AcervoRoot>/_Lixeira (Shift+Del all)."""
    acervo_root = get_acervo_root(connection, data_dir, media_dir)
    trash_root = acervo_root / "_Lixeira"
    if not fs_is_dir(trash_root):
        return {"deleted_items": 0, "freed_bytes": 0, "errors": []}

    notify_internal_write(5.0)
    deleted_items = 0
    freed_bytes = 0
    errors: list[str] = []

    try:
        with os.scandir(win_long_path(trash_root)) as it:
            entries = [Path(strip_win_long_prefix(e.path)) for e in it]
    except OSError as exc:
        raise OSError(f"Não foi possível acessar a lixeira: {exc}") from exc

    for entry in entries:
        if entry.name.casefold() == "aulas" and fs_is_dir(entry):
            try:
                with os.scandir(win_long_path(entry)) as sub_it:
                    sub_entries = [Path(strip_win_long_prefix(se.path)) for se in sub_it]
            except OSError:
                sub_entries = []
            for sub in sub_entries:
                sz, _ = _calc_path_size_and_files(sub)
                try:
                    _force_remove_tree_or_file(sub)
                    deleted_items += 1
                    freed_bytes += sz
                except OSError as exc:
                    errors.append(f"{sub.name}: {exc}")
            try:
                with os.scandir(win_long_path(entry)) as sub_it:
                    if next(sub_it, None) is None:
                        os.rmdir(win_long_path(entry))
            except OSError:
                pass
        else:
            sz, _ = _calc_path_size_and_files(entry)
            try:
                _force_remove_tree_or_file(entry)
                deleted_items += 1
                freed_bytes += sz
            except OSError as exc:
                errors.append(f"{entry.name}: {exc}")

    return {
        "deleted_items": deleted_items,
        "freed_bytes": freed_bytes,
        "errors": errors,
    }


def sync_all_manifests(connection, media_dir: Path, data_dir: Path | None = None) -> dict:
    """Consolidate loose media into Explorer folders, deduplicate legacy rows, pair attachments, and write all manifests."""
    resolved_media = Path(os.path.abspath(strip_win_long_prefix(str(media_dir))))
    resolved_data = Path(os.path.abspath(strip_win_long_prefix(str(data_dir or resolved_media.parent))))
    dedup = deduplicate_catalog(connection, resolved_media)
    formations_synced = 0
    courses_synced = 0
    lessons_synced = 0
    attachments_paired = 0
    files_consolidated = 0
    warnings: list[str] = []

    acervo_root = get_acervo_root(connection, resolved_data, resolved_media)

    # First ensure every non-empty or non-placeholder formation gets an Explorer folder
    formations = connection.execute("SELECT * FROM formations ORDER BY position, id").fetchall()
    for f in formations:
        course_cnt = connection.execute(
            "SELECT COUNT(*) FROM courses c JOIN trails t ON t.id=c.trail_id WHERE t.formation=?",
            (f["id"],),
        ).fetchone()[0]
        if f["title"] == "Minha biblioteca" and course_cnt == 0 and not infer_formation_source_folder(connection, f["id"], resolved_media):
            continue
        fdir = ensure_formation_folder(connection, f["id"], resolved_data, resolved_media)
        if fdir:
            files_consolidated += consolidate_formation_assets(connection, f["id"], resolved_data, resolved_media)

    courses = connection.execute("SELECT * FROM courses ORDER BY position, id").fetchall()
    for c in courses:
        cdir = ensure_course_folder(connection, c["id"], resolved_data, resolved_media)
        if not cdir:
            warnings.append(f"Curso '{c['title']}' não pôde ter pasta física criada.")
            continue

        files_consolidated += consolidate_course_assets(connection, c["id"], resolved_data, resolved_media)

        lessons = connection.execute(
            "SELECT id, video, transcript FROM lessons WHERE course=? ORDER BY position, id",
            (c["id"],),
        ).fetchall()
        for l in lessons:
            lessons_synced += 1
            files_consolidated += materialize_lesson_media_to_explorer(
                connection, l["id"], resolved_data, resolved_media
            )
            l_fresh = connection.execute(
                "SELECT id, video, transcript FROM lessons WHERE id=?", (l["id"],)
            ).fetchone()
            vpath_str = (l_fresh["video"] or "").strip()
            if not vpath_str or is_under_dir(vpath_str, resolved_media) or not os.path.isfile(win_long_path(vpath_str)):
                continue
            vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
            matched_sub = find_matching_transcript(vp, root=cdir)
            if not (l_fresh["transcript"] or "").strip() and matched_sub and os.path.isfile(win_long_path(matched_sub)):
                try:
                    with open(win_long_path(matched_sub), "rb") as stream:
                        connection.execute(
                            "UPDATE lessons SET transcript=? WHERE id=?",
                            (read_transcript(stream), l["id"]),
                        )
                except (OSError, ValueError):
                    pass
            existing_res_keys = {
                norm_path_key(r["path"])
                for r in connection.execute("SELECT path FROM resources WHERE lesson=?", (l["id"],)).fetchall()
                if r["path"]
            }
            for att in find_matching_attachments(vp, matched_transcript=matched_sub):
                att_abs = str(Path(os.path.abspath(strip_win_long_prefix(str(att)))))
                if norm_path_key(att_abs) not in existing_res_keys:
                    connection.execute(
                        "INSERT INTO resources(lesson, title, path, uid) VALUES(?, ?, ?, ?)",
                        (l["id"], att.name, att_abs, uuid4().hex),
                    )
                    existing_res_keys.add(norm_path_key(att_abs))
                    attachments_paired += 1

        if write_course_manifest(connection, c["id"], media_dir=resolved_media):
            courses_synced += 1

    for f in formations:
        if write_formation_manifest(connection, f["id"], media_dir=resolved_media):
            formations_synced += 1

    _, ebooks_moved = _consolidate_platform_ebooks_and_write_acervo_manifest(
        connection, resolved_data, resolved_media
    )
    files_consolidated += ebooks_moved
    orphans_purged = purge_orphaned_media_dir(connection, resolved_media)

    return {
        "formations_synced": formations_synced,
        "courses_synced": courses_synced,
        "lessons_synced": lessons_synced,
        "attachments_paired": attachments_paired,
        "files_consolidated": files_consolidated,
        "duplicates_merged": dedup["merged_total"],
        "orphans_purged": orphans_purged,
        "acervo_root": str(acervo_root),
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# 3-Level Discovery, Preview & Idempotent Restoration (Disk -> SQLite)
# ---------------------------------------------------------------------------


def _natural_subdirs(folder: Path) -> list[Path]:
    try:
        with os.scandir(win_long_path(folder)) as it:
            children = [
                Path(strip_win_long_prefix(e.path))
                for e in it
                if e.is_dir(follow_symlinks=False)
                and not e.name.startswith((".", "_"))
                and e.name.casefold() not in (IGNORED_DIR_NAMES | SUBTITLE_DIR_NAMES)
            ]
    except OSError:
        return []
    children.sort(key=lambda p: natural_sort_key(p.name))
    return children


def _has_direct_videos(folder: Path) -> bool:
    try:
        with os.scandir(win_long_path(folder)) as it:
            return any(
                e.is_file(follow_symlinks=False) and Path(e.name).suffix.lower() in VIDEO
                for e in it
            )
    except OSError:
        return False


def _has_any_videos(folder: Path) -> bool:
    try:
        for dirpath, dirnames, filenames in os.walk(win_long_path(folder)):
            dirnames[:] = [
                d for d in dirnames
                if not d.startswith(("_", ".")) and d.casefold() not in IGNORED_DIR_NAMES
            ]
            for fn in filenames:
                if Path(fn).suffix.lower() in VIDEO:
                    return True
    except OSError:
        return False
    return False


def detect_folder_scope(root: Path, requested_scope: str = "auto") -> str:
    if requested_scope in {"course", "formation", "acervo"}:
        return requested_scope
    if fs_is_file(root / "_acervo_meta.json"):
        return "acervo"
    if fs_is_file(root / "_curso_meta.json"):
        return "course"
    if fs_is_file(root / "_formacao_meta.json"):
        return "formation"

    subdirs = _natural_subdirs(root)
    if any(fs_is_file(d / "_formacao_meta.json") for d in subdirs):
        return "acervo"
    if any(fs_is_file(d / "_curso_meta.json") for d in subdirs):
        return "formation"
    for d in subdirs:
        sub2 = _natural_subdirs(d)
        if any(fs_is_file(s2 / "_curso_meta.json") for s2 in sub2):
            return "formation"
        for s2 in sub2:
            if any(fs_is_file(s3 / "_curso_meta.json") for s3 in _natural_subdirs(s2)):
                return "acervo"

    if _has_direct_videos(root):
        return "course"
    return "course"


def _collect_course_videos_ordered(course_dir: Path) -> list[Path]:
    videos: list[Path] = []
    try:
        for dirpath, dirnames, filenames in os.walk(win_long_path(course_dir)):
            dirnames[:] = [
                d for d in dirnames
                if not d.startswith(("_", ".")) and d.casefold() not in IGNORED_DIR_NAMES
            ]
            clean_dir = Path(strip_win_long_prefix(dirpath))
            for fn in filenames:
                if Path(fn).suffix.lower() in VIDEO:
                    videos.append(clean_dir / fn)
    except OSError:
        return []
    videos.sort(key=lambda p: tuple(natural_sort_key(part) for part in p.relative_to(course_dir).parts))
    return videos


def _is_course_folder_heuristic(folder: Path) -> bool:
    if fs_is_file(folder / "_curso_meta.json"):
        return True
    if _has_direct_videos(folder):
        return True
    subdirs = _natural_subdirs(folder)
    if subdirs and any(_has_direct_videos(sd) for sd in subdirs):
        return True
    return False


_MODULE_LIKE_FOLDER_RE = re.compile(
    r"^(?:m[oó]dulo|module|sess[aã]o|session|aulas|cap[ií]tulo|parte|unidade)\b",
    re.I,
)


def _discover_formation_courses(formation_dir: Path) -> tuple[dict | None, list[dict]]:
    """Return (formacao_meta_or_None, list_of_course_entries) for a formation directory."""
    f_meta = _read_json_file(formation_dir / "_formacao_meta.json")
    discovered: list[dict] = []
    seen_course_keys: set[str] = set()

    def _add_course(cdir: Path, group_title: str = "", group_meta: dict | None = None):
        ckey = norm_path_key(cdir)
        if ckey in seen_course_keys or not os.path.isdir(win_long_path(cdir)):
            return
        if not fs_is_file(cdir / "_curso_meta.json") and not _has_any_videos(cdir):
            return
        seen_course_keys.add(ckey)
        discovered.append(
            {
                "dir": cdir,
                "group_title": group_title or "Geral",
                "group_meta": group_meta or {},
                "group_dir": cdir.parent if group_title and cdir.parent != formation_dir else None,
            }
        )

    # 1. If _formacao_meta.json lists grupos & cursos, inspect them in declared order first
    if f_meta and isinstance(f_meta.get("grupos"), list):
        for g in f_meta["grupos"]:
            if not isinstance(g, dict):
                continue
            g_title = str(g.get("titulo_original") or "Geral").strip()
            for c_entry in g.get("cursos") or []:
                if not isinstance(c_entry, dict):
                    continue
                rel = str(c_entry.get("rel_path") or "").strip()
                if rel:
                    cdir = _resolve_rel_path(formation_dir, rel)
                    if cdir:
                        _add_course(cdir, group_title=g_title, group_meta=g)

    # 2. Also scan filesystem subdirectories in Natural Sort order for any new/unlisted courses
    for sub in _natural_subdirs(formation_dir):
        if norm_path_key(sub) in seen_course_keys:
            continue
        if fs_is_file(sub / "_curso_meta.json") or _has_direct_videos(sub):
            _add_course(sub, group_title=strip_numeric_prefix(formation_dir.name) if f_meta is None else "Geral")
        else:
            # Could be a Group folder (e.g. Sungmoo Heo/Curso 1) OR a Course with nested Module/Topic subfolders!
            sub_children = _natural_subdirs(sub)
            has_child_manifests = any(fs_is_file(sc / "_curso_meta.json") for sc in sub_children)
            if has_child_manifests:
                for sc in sub_children:
                    _add_course(sc, group_title=strip_numeric_prefix(sub.name))
            elif _has_any_videos(sub):
                looks_like_modules = any(
                    _MODULE_LIKE_FOLDER_RE.match(strip_numeric_prefix(sc.name)) for sc in sub_children
                )
                grandchild_dirs_with_videos = (
                    not looks_like_modules
                    and any(_natural_subdirs(sc) and _has_any_videos(sc) for sc in sub_children)
                )
                if grandchild_dirs_with_videos:
                    for sc in sub_children:
                        _add_course(sc, group_title=strip_numeric_prefix(sub.name))
                else:
                    _add_course(sub, group_title="Geral")

    return f_meta, discovered


def _parse_course_preview(
    course_dir: Path,
    nested_mode: str = "split",
    session_title: str = "Aulas",
    manifest_dir: Path | None = None,
) -> dict:
    meta_root = manifest_dir or course_dir
    c_meta = _read_json_file(meta_root / "_curso_meta.json")
    videos = _collect_course_videos_ordered(course_dir)
    meta_aulas_by_rel: dict[str, dict] = {}
    if c_meta and isinstance(c_meta.get("aulas"), list):
        for a in c_meta["aulas"]:
            if isinstance(a, dict) and a.get("arquivo_fisico"):
                rel_norm = str(a["arquivo_fisico"]).replace("\\", "/").casefold()
                meta_aulas_by_rel[rel_norm] = a

    mode = (c_meta.get("nested_mode") if c_meta else None) or nested_mode
    if mode not in {"internal", "split", "join"}:
        mode = "split"
    container_name = str(session_title or "Aulas").strip()[:255] or "Aulas"

    items = []
    warnings = []
    matched_video_rels: set[str] = set()
    total_attachments = 0
    total_links = 0
    total_prompts = 0
    total_subs = 0

    for vpath in videos:
        rel_str = str(vpath.relative_to(course_dir)).replace("\\", "/")
        rel_cf = rel_str.casefold()
        matched_video_rels.add(rel_cf)
        a_meta = meta_aulas_by_rel.get(rel_cf)

        parent_parts = vpath.parent.relative_to(course_dir).parts
        clean_parts = [strip_numeric_prefix(pt) for pt in parent_parts]
        topic_name = ""
        if a_meta:
            module_name = str(a_meta.get("sessao_titulo") or container_name).strip() or container_name
            topic_name = str(a_meta.get("modulo_interno") or "").strip()
            clean_title = str(a_meta.get("titulo_original") or strip_numeric_prefix(vpath.stem)).strip()
        else:
            if mode == "internal":
                module_name = container_name
                topic_name = " / ".join(clean_parts) if clean_parts else ""
            elif not clean_parts:
                module_name = container_name
            elif len(clean_parts) == 1 or mode == "join":
                module_name = " / ".join(clean_parts)
            else:
                module_name = clean_parts[0]
                topic_name = " / ".join(clean_parts[1:])
            clean_title = strip_numeric_prefix(vpath.stem)

        try:
            duration = float(a_meta.get("duration") or 0) if a_meta else 0.0
            if duration <= 0:
                duration = float(inspect_video(vpath))
        except ValueError:
            duration = 0.0

        transcript_file = None
        if a_meta and a_meta.get("legenda_rel_path"):
            cand = _resolve_rel_path(course_dir, a_meta["legenda_rel_path"])
            if cand and fs_is_file(cand):
                transcript_file = cand
        if transcript_file is None:
            transcript_file = find_matching_transcript(vpath, root=course_dir)

        has_transcript = bool(transcript_file) or bool(a_meta and str(a_meta.get("transcricao") or "").strip())
        if has_transcript:
            total_subs += 1

        att_paths = find_matching_attachments(vpath, matched_transcript=transcript_file)
        att_names = [p.name for p in att_paths]
        if a_meta and isinstance(a_meta.get("anexos"), list):
            seen_att = {n.casefold() for n in att_names}
            for ax in a_meta["anexos"]:
                if isinstance(ax, dict):
                    rel = str(ax.get("rel_path") or "").strip()
                    cand = _resolve_rel_path(course_dir, rel) if rel else None
                    if cand and fs_is_file(cand) and cand.name.casefold() not in seen_att:
                        att_names.append(cand.name)
                        seen_att.add(cand.name.casefold())

        links_list = (a_meta.get("links_externos") or []) if a_meta else []
        prompts_list = (a_meta.get("prompts") or []) if a_meta else []
        total_attachments += len(att_names)
        total_links += len(links_list)
        total_prompts += len(prompts_list)

        items.append(
            {
                "aula_uid": (a_meta.get("aula_uid") if a_meta else "") or "",
                "relative_path": rel_str,
                "video_path": str(Path(os.path.abspath(strip_win_long_prefix(str(vpath))))),
                "title": clean_title,
                "raw_stem": vpath.stem,
                "module": module_name,
                "topic": topic_name,
                "duration": duration,
                "has_transcript_file": bool(transcript_file),
                "transcript_path": str(transcript_file.resolve()) if transcript_file else None,
                "transcript_name": transcript_file.name if transcript_file else "",
                "has_manifest_transcript": bool(a_meta and str(a_meta.get("transcricao") or "").strip()),
                "attachments": att_names,
                "links_count": len(links_list),
                "prompts_count": len(prompts_list),
            }
        )

    # Sort items if manifest specifies explicit order, keeping new disk items in natural order
    if c_meta and isinstance(c_meta.get("aulas"), list):
        order_index = {}
        for idx, a in enumerate(c_meta["aulas"]):
            if isinstance(a, dict) and a.get("arquivo_fisico"):
                order_index[str(a["arquivo_fisico"]).replace("\\", "/").casefold()] = idx
                if not fs_is_file(course_dir / str(a["arquivo_fisico"])):
                    warnings.append(f"Vídeo referenciado no manifesto não encontrado: {a['arquivo_fisico']}")
        items.sort(key=lambda it: (0, order_index[it["relative_path"].casefold()]) if it["relative_path"].casefold() in order_index else (1, natural_sort_key(it["relative_path"])))

    course_title = (
        str(c_meta.get("titulo_original") or "").strip()
        if c_meta
        else strip_numeric_prefix(course_dir.name)
    ) or course_dir.name

    copilot_count = 0
    if c_meta:
        if str((c_meta.get("copiloto_ia") or {}).get("prompt") or "").strip():
            copilot_count += 1
        for s in c_meta.get("sessoes") or []:
            if isinstance(s, dict) and str((s.get("copiloto_ia") or {}).get("prompt") or "").strip():
                copilot_count += 1

    return {
        "dir": str(course_dir),
        "title": course_title,
        "has_manifest": c_meta is not None,
        "meta": c_meta,
        "items": items,
        "warnings": warnings,
        "stats": {
            "lessons": len(items),
            "subtitles": total_subs,
            "attachments": total_attachments,
            "links": total_links,
            "prompts": total_prompts,
            "copilots": copilot_count,
            "progress_users": len(c_meta.get("progresso_alunos") or []) if c_meta else 0,
        },
    }


def scan_folder_tree(
    folder: str,
    scope: str = "auto",
    nested_mode: str = "split",
    session_title: str = "Aulas",
) -> dict:
    cleaned = str(folder or "").strip().strip('"').strip("'")
    root = Path(cleaned).expanduser()
    if not cleaned or not root.is_absolute() or not fs_is_dir(root):
        raise ValueError("Informe o caminho absoluto de uma pasta existente.")

    resolved_scope = detect_folder_scope(root, requested_scope=scope)
    formations_preview = []
    warnings: list[str] = []

    if resolved_scope == "course":
        c_prev = _parse_course_preview(root, nested_mode=nested_mode, session_title=session_title)
        if not c_prev["items"] and not c_prev["has_manifest"]:
            raise ValueError("Nenhum vídeo compatível nesta pasta.")
        formations_preview.append(
            {
                "dir": str(root.parent),
                "title": "Curso Individual",
                "has_manifest": False,
                "courses": [c_prev],
            }
        )
    elif resolved_scope == "formation":
        f_meta, course_entries = _discover_formation_courses(root)
        courses_list = []
        for ce in course_entries:
            c_prev = _parse_course_preview(ce["dir"], nested_mode=nested_mode, session_title=session_title)
            c_prev["group_title"] = ce["group_title"]
            courses_list.append(c_prev)
            warnings.extend(c_prev["warnings"])
        if not courses_list:
            raise ValueError("Nenhum curso ou vídeo compatível encontrado dentro desta formação.")
        f_title = (
            str(f_meta.get("titulo_original") or "").strip()
            if f_meta
            else strip_numeric_prefix(root.name)
        ) or root.name
        formations_preview.append(
            {
                "dir": str(root),
                "title": f_title,
                "has_manifest": f_meta is not None,
                "guided_trails_count": len(f_meta.get("trilhas_guiadas") or []) if f_meta else 0,
                "courses": courses_list,
            }
        )
    else:  # acervo
        for fdir in _natural_subdirs(root):
            f_meta, course_entries = _discover_formation_courses(fdir)
            if not course_entries and f_meta is None:
                continue
            courses_list = []
            for ce in course_entries:
                c_prev = _parse_course_preview(ce["dir"], nested_mode=nested_mode, session_title=session_title)
                c_prev["group_title"] = ce["group_title"]
                courses_list.append(c_prev)
                warnings.extend(c_prev["warnings"])
            if not courses_list and f_meta is None:
                continue
            f_title = (
                str(f_meta.get("titulo_original") or "").strip()
                if f_meta
                else strip_numeric_prefix(fdir.name)
            ) or fdir.name
            formations_preview.append(
                {
                    "dir": str(fdir),
                    "title": f_title,
                    "has_manifest": f_meta is not None,
                    "guided_trails_count": len(f_meta.get("trilhas_guiadas") or []) if f_meta else 0,
                    "courses": courses_list,
                }
            )
        if not formations_preview:
            raise ValueError("Nenhuma formação ou curso compatível encontrado na pasta de acervo.")

    summary = {
        "formations": len(formations_preview) if resolved_scope != "course" else 0,
        "courses": sum(len(f["courses"]) for f in formations_preview),
        "lessons": sum(c["stats"]["lessons"] for f in formations_preview for c in f["courses"]),
        "videos": sum(c["stats"]["lessons"] for f in formations_preview for c in f["courses"]),
        "subtitles": sum(c["stats"]["subtitles"] for f in formations_preview for c in f["courses"]),
        "attachments": sum(c["stats"]["attachments"] for f in formations_preview for c in f["courses"]),
        "links": sum(c["stats"]["links"] for f in formations_preview for c in f["courses"]),
        "prompts": sum(c["stats"]["prompts"] for f in formations_preview for c in f["courses"]),
        "copilots": sum(c["stats"]["copilots"] for f in formations_preview for c in f["courses"]),
        "progress_users": max(
            (c["stats"]["progress_users"] for f in formations_preview for c in f["courses"]),
            default=0,
        ),
        "guided_trails": sum(f.get("guided_trails_count", 0) for f in formations_preview),
    }

    flat_items = formations_preview[0]["courses"][0]["items"] if (resolved_scope == "course" and formations_preview and formations_preview[0]["courses"]) else []

    return {
        "root": str(root),
        "detected_scope": resolved_scope,
        "summary": summary,
        "formations": formations_preview,
        "items": flat_items,
        "warnings": warnings,
    }


def _import_cover_if_exists(base_dir: Path, rel_path: str) -> str:
    cand = _resolve_rel_path(base_dir, rel_path)
    if cand and os.path.isfile(win_long_path(cand)):
        return str(Path(os.path.abspath(strip_win_long_prefix(str(cand)))))
    return ""


def _upsert_course_from_disk(
    connection,
    course_dir: Path,
    trail_id: int,
    media_dir: Path,
    nested_mode: str = "split",
    session_title: str = "Aulas",
    override_title: str = "",
    override_description: str = "",
    position: int | None = None,
    manifest_dir: Path | None = None,
) -> tuple[int, int, int]:
    """Idempotently create or update a course and all its modules, lessons, attachments, links, and progress."""
    from services import serialize_prompts, serialize_tasks

    meta_root = manifest_dir or course_dir
    preview = _parse_course_preview(
        course_dir,
        nested_mode=nested_mode,
        session_title=session_title,
        manifest_dir=manifest_dir,
    )
    c_meta = preview["meta"]
    course_dir_abs = str(Path(os.path.abspath(strip_win_long_prefix(str(course_dir)))))
    raw_meta_uid = str((c_meta.get("uid") if c_meta else "") or "").strip()
    raw_meta_title = str((c_meta.get("titulo_original") if c_meta else "") or "").strip()
    course_uid = raw_meta_uid or uuid4().hex
    title = (override_title or raw_meta_title or preview["title"]).strip()[:300]
    description = override_description if override_description else str((c_meta.get("descricao") if c_meta else "") or "")

    trail_row = connection.execute("SELECT title FROM trails WHERE id=?", (trail_id,)).fetchone()
    trail_title = trail_row["title"] if trail_row else "Geral"

    # Idempotent match: by uid -> by source_folder -> by (trail_id, title)
    existing = connection.execute("SELECT * FROM courses WHERE uid=?", (raw_meta_uid,)).fetchone() if raw_meta_uid else None
    if not existing:
        for row in connection.execute("SELECT * FROM courses WHERE source_folder<>''").fetchall():
            if norm_path_key(row["source_folder"]) == norm_path_key(course_dir_abs):
                existing = row
                break
    if not existing:
        existing = connection.execute(
            "SELECT * FROM courses WHERE trail_id=? AND title=?", (trail_id, title)
        ).fetchone()

    # Never clobber an existing course's UID or custom DB title when no _curso_meta.json is present
    if existing:
        if not raw_meta_uid and (existing["uid"] or "").strip():
            course_uid = existing["uid"]
        if not override_title and not raw_meta_title and (existing["title"] or "").strip():
            title = existing["title"]

    cop_meta = (c_meta.get("copiloto_ia") if c_meta else {}) or {}
    copilot_prompt = str(cop_meta.get("prompt") or "")
    copilot_sub = str(cop_meta.get("subtitulo") or "")
    copilot_video = _import_cover_if_exists(course_dir, str(cop_meta.get("video_rel_path") or ""))
    cover = _import_cover_if_exists(meta_root, str((c_meta.get("capa") if c_meta else "") or ""))
    hcover = _import_cover_if_exists(meta_root, str((c_meta.get("capa_horizontal") if c_meta else "") or ""))
    level = str((c_meta.get("level") if c_meta else "") or "")
    badge = str((c_meta.get("badge") if c_meta else "") or "")
    display_mode = str((c_meta.get("display_mode") if c_meta else "") or (existing["display_mode"] if existing and existing["display_mode"] else "auto"))
    eff_nested_mode = str((c_meta.get("nested_mode") if c_meta else "") or (existing["nested_mode"] if existing and "nested_mode" in existing.keys() and existing["nested_mode"] else (nested_mode or "split")))
    direct = (
        (1 if c_meta.get("direct") else 0)
        if c_meta and "direct" in c_meta
        else (existing["direct"] if existing else 1)
    )
    cover_focus = str((c_meta.get("cover_focus") if c_meta else "") or (existing["cover_focus"] if existing and existing["cover_focus"] else "center"))
    cover_alt = str((c_meta.get("cover_alt") if c_meta else "") or "")
    pos_val = position if position is not None else int((c_meta.get("ordem") if c_meta else 0) or 0)

    if existing:
        course_id = existing["id"]
        connection.execute(
            """UPDATE courses SET title=?, trail=?, trail_id=?, description=?, copilot=?, copilot_subtitle=?,
               copilot_video=?, cover=?, horizontal_cover=?, cover_alt=?, cover_focus=?, direct=?,
               display_mode=?, nested_mode=?, level=?, badge=?, source_folder=?, uid=?,
               position=CASE WHEN ?>0 THEN ? ELSE position END
               WHERE id=?""",
            (
                title,
                trail_title,
                trail_id,
                description or existing["description"],
                copilot_prompt or existing["copilot"],
                copilot_sub or existing["copilot_subtitle"],
                copilot_video or existing["copilot_video"],
                cover or existing["cover"],
                hcover or existing["horizontal_cover"],
                cover_alt or existing["cover_alt"],
                cover_focus,
                direct,
                display_mode,
                eff_nested_mode,
                level or existing["level"],
                badge or existing["badge"],
                course_dir_abs,
                course_uid,
                pos_val,
                pos_val,
                course_id,
            ),
        )
    else:
        course_id = connection.execute(
            """INSERT INTO courses(title, trail, description, copilot, copilot_subtitle, copilot_video,
                                   trail_id, cover, horizontal_cover, cover_alt, cover_focus, direct,
                                   display_mode, nested_mode, level, badge, source_folder, uid, position)
               SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                      CASE WHEN ?>0 THEN ? ELSE COALESCE(MAX(position), 0)+1 END
               FROM courses WHERE trail_id=?""",
            (
                title,
                trail_title,
                description,
                copilot_prompt,
                copilot_sub,
                copilot_video,
                trail_id,
                cover,
                hcover,
                cover_alt,
                cover_focus,
                direct,
                display_mode,
                eff_nested_mode,
                level,
                badge,
                course_dir_abs,
                course_uid,
                pos_val,
                pos_val,
                trail_id,
            ),
        ).lastrowid

    # 1. Restore/upsert modules (sessoes) from manifest if present
    sessoes_by_uid: dict[str, int] = {}
    sessoes_by_title: dict[str, int] = {}
    if c_meta and isinstance(c_meta.get("sessoes"), list):
        for s_idx, s in enumerate(c_meta["sessoes"], 1):
            if not isinstance(s, dict):
                continue
            s_title = str(s.get("titulo_original") or "Aulas").strip()[:255] or "Aulas"
            s_uid = str(s.get("uid") or "").strip() or uuid4().hex
            s_desc = str(s.get("descricao") or "")
            s_cop = (s.get("copiloto_ia") or {})
            s_cop_prompt = str(s_cop.get("prompt") or "")
            s_cop_sub = str(s_cop.get("subtitulo") or "")
            s_cop_vid = _import_cover_if_exists(course_dir, str(s_cop.get("video_rel_path") or ""))
            s_cov = _import_cover_if_exists(course_dir, str(s.get("capa") or ""))
            s_folder_rel = str(s.get("pasta_fisica") or "").strip()
            s_folder_abs = str(_resolve_rel_path(course_dir, s_folder_rel)) if s_folder_rel else ""
            s_topics = [
                str(t.get("titulo_original") or "").strip()
                for t in (s.get("modulos_internos") or [])
                if isinstance(t, dict) and str(t.get("titulo_original") or "").strip()
            ]
            s_ord = int(s.get("ordem") or s_idx)

            m_existing = connection.execute(
                "SELECT * FROM modules WHERE course=? AND (uid=? OR title=?)",
                (course_id, s_uid, s_title),
            ).fetchone()
            if m_existing:
                mod_id = m_existing["id"]
                connection.execute(
                    """UPDATE modules SET title=?, position=?, description=?, copilot=?, copilot_subtitle=?,
                       copilot_video=?, cover=?, topics_json=?, source_folder=?, uid=? WHERE id=?""",
                    (
                        s_title,
                        s_ord,
                        s_desc or m_existing["description"],
                        s_cop_prompt or m_existing["copilot"],
                        s_cop_sub or m_existing["copilot_subtitle"],
                        s_cop_vid or m_existing["copilot_video"],
                        s_cov or m_existing["cover"],
                        json.dumps(s_topics, ensure_ascii=False) if s_topics else m_existing["topics_json"],
                        s_folder_abs or m_existing["source_folder"],
                        s_uid,
                        mod_id,
                    ),
                )
            else:
                mod_id = connection.execute(
                    """INSERT INTO modules(course, title, position, description, copilot, copilot_subtitle,
                                           copilot_video, cover, topics_json, source_folder, uid)
                       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        course_id,
                        s_title,
                        s_ord,
                        s_desc,
                        s_cop_prompt,
                        s_cop_sub,
                        s_cop_vid,
                        s_cov,
                        json.dumps(s_topics, ensure_ascii=False),
                        s_folder_abs,
                        s_uid,
                    ),
                ).lastrowid
            sessoes_by_uid[s_uid] = mod_id
            sessoes_by_title[s_title] = mod_id

    # 2. Upsert lessons (from manifest + any unmanifested disk videos)
    meta_aulas_by_rel: dict[str, dict] = {}
    if c_meta and isinstance(c_meta.get("aulas"), list):
        for a in c_meta["aulas"]:
            if isinstance(a, dict) and a.get("arquivo_fisico"):
                meta_aulas_by_rel[str(a["arquivo_fisico"]).replace("\\", "/").casefold()] = a

    aula_uid_to_lesson_id: dict[str, int] = {}
    imported_lessons = 0
    restored_attachments = 0

    for item_idx, item in enumerate(preview["items"], 1):
        vpath = Path(item["video_path"])
        rel_cf = item["relative_path"].replace("\\", "/").casefold()
        a_meta = meta_aulas_by_rel.get(rel_cf)
        auid = str((a_meta.get("aula_uid") if a_meta else "") or item.get("aula_uid") or "").strip() or uuid4().hex

        mod_name = item["module"] or "Aulas"
        if a_meta and a_meta.get("sessao_uid") in sessoes_by_uid:
            mod_id = sessoes_by_uid[a_meta["sessao_uid"]]
            mod_name = connection.execute("SELECT title FROM modules WHERE id=?", (mod_id,)).fetchone()["title"]
        elif mod_name in sessoes_by_title:
            mod_id = sessoes_by_title[mod_name]
        else:
            mod_id = named_group(connection, "modules", "course", course_id, mod_name)
            sessoes_by_title[mod_name] = mod_id

        topic_name = item["topic"] or ""
        if topic_name:
            mrow = connection.execute("SELECT topics_json FROM modules WHERE id=?", (mod_id,)).fetchone()
            try:
                cur_topics = json.loads((mrow["topics_json"] if mrow else "[]") or "[]")
                if not isinstance(cur_topics, list):
                    cur_topics = []
            except ValueError:
                cur_topics = []
            if topic_name not in cur_topics:
                cur_topics.append(topic_name)
                connection.execute(
                    "UPDATE modules SET topics_json=? WHERE id=?",
                    (json.dumps(cur_topics, ensure_ascii=False), mod_id),
                )

        transcript = ""
        if item["transcript_path"] and os.path.isfile(win_long_path(item["transcript_path"])):
            try:
                with open(win_long_path(item["transcript_path"]), "rb") as stream:
                    transcript = read_transcript(stream)
            except (OSError, ValueError):
                transcript = ""
        if not transcript and a_meta:
            transcript = str(a_meta.get("transcricao") or "")

        prompts_json, combined_prompt = serialize_prompts(a_meta.get("prompts") if a_meta else [])
        links_list = []
        if a_meta and isinstance(a_meta.get("links_externos"), list):
            for lk in a_meta["links_externos"]:
                if isinstance(lk, dict) and str(lk.get("url") or "").strip():
                    links_list.append(
                        {
                            "title": str(lk.get("title") or lk.get("url"))[:200],
                            "url": str(lk.get("url")).strip(),
                            "description": str(lk.get("description") or "")[:400],
                        }
                    )
        links_json = json.dumps(links_list, ensure_ascii=False)
        raw_tasks_items = a_meta.get("tasks_items") if a_meta else None
        raw_tasks_txt = str((a_meta.get("tasks") if a_meta else "") or "")
        tasks_json_str, tasks_str = serialize_tasks(
            raw_tasks_items if isinstance(raw_tasks_items, list) else None,
            fallback_tasks=raw_tasks_txt,
        )
        subtitle_str = str((a_meta.get("subtitulo") if a_meta else "") or "")
        desc_str = str((a_meta.get("descricao") if a_meta else "") or "")
        footer_desc_str = str((a_meta.get("descricao_inferior") if a_meta else "") or "")
        vis_text = str((a_meta.get("visual_text") if a_meta else "") or "")
        pos_val = int((a_meta.get("ordem") if a_meta else 0) or item_idx)
        raw_hidden = a_meta.get("hidden_subtitles") if (a_meta and isinstance(a_meta.get("hidden_subtitles"), list)) else None
        hidden_json_val = (
            json.dumps(sorted({str(x).strip().lower() for x in raw_hidden if str(x).strip()}), ensure_ascii=False)
            if raw_hidden is not None
            else None
        )

        # Idempotent match by aula_uid -> normalized video path -> (module_id, title)
        l_existing = connection.execute(
            "SELECT * FROM lessons WHERE course=? AND aula_uid=?", (course_id, auid)
        ).fetchone()
        if not l_existing:
            for cand in connection.execute("SELECT * FROM lessons WHERE course=? AND video<>''", (course_id,)).fetchall():
                if norm_path_key(cand["video"]) == norm_path_key(vpath):
                    l_existing = cand
                    break
        if not l_existing:
            l_existing = connection.execute(
                "SELECT * FROM lessons WHERE module_id=? AND LOWER(TRIM(COALESCE(topic,'')))=LOWER(TRIM(?)) AND title=?",
                (mod_id, topic_name, item["title"]),
            ).fetchone()

        if l_existing:
            lesson_id = l_existing["id"]
            existing_hidden = (
                l_existing["hidden_subtitles_json"] if "hidden_subtitles_json" in l_existing.keys() else "[]"
            )
            connection.execute(
                """UPDATE lessons SET section=?, topic=?, title=?, video=?, transcript=?, prompt=?, prompts_json=?,
                   tasks=?, tasks_json=?, module_id=?, duration=?, subtitle=?, description=?, footer_description=?, resource_links=?, visual_text=?,
                   position=?, aula_uid=?, hidden_subtitles_json=? WHERE id=?""",
                (
                    mod_name,
                    topic_name,
                    item["title"],
                    str(vpath),
                    transcript or l_existing["transcript"],
                    combined_prompt or l_existing["prompt"],
                    prompts_json if (a_meta and a_meta.get("prompts")) else l_existing["prompts_json"],
                    tasks_str if a_meta else l_existing["tasks"],
                    tasks_json_str if (a_meta and isinstance(a_meta.get("tasks_items"), list)) else (l_existing["tasks_json"] if "tasks_json" in l_existing.keys() else "[]"),
                    mod_id,
                    float(item["duration"] or l_existing["duration"] or 0),
                    subtitle_str if a_meta else (l_existing["subtitle"] if "subtitle" in l_existing.keys() else ""),
                    desc_str if a_meta else l_existing["description"],
                    footer_desc_str if (a_meta and "descricao_inferior" in a_meta) else (l_existing["footer_description"] if "footer_description" in l_existing.keys() else ""),
                    links_json if a_meta else l_existing["resource_links"],
                    vis_text or l_existing["visual_text"],
                    pos_val,
                    auid,
                    hidden_json_val if hidden_json_val is not None else existing_hidden,
                    lesson_id,
                ),
            )
        else:
            lesson_id = connection.execute(
                """INSERT INTO lessons(course, section, topic, title, video, transcript, prompt, prompts_json,
                                       tasks, tasks_json, module_id, duration, subtitle, description, footer_description, resource_links, visual_text,
                                       position, aula_uid, hidden_subtitles_json)
                   VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    course_id,
                    mod_name,
                    topic_name,
                    item["title"],
                    str(vpath),
                    transcript,
                    combined_prompt,
                    prompts_json,
                    tasks_str,
                    tasks_json_str,
                    mod_id,
                    float(item["duration"] or 0),
                    subtitle_str,
                    desc_str,
                    footer_desc_str,
                    links_json,
                    vis_text,
                    pos_val,
                    auid,
                    hidden_json_val if hidden_json_val is not None else "[]",
                ),
            ).lastrowid

        aula_uid_to_lesson_id[auid] = lesson_id
        imported_lessons += 1

        # Idempotent attachment pairing (manifest attachments + disk sibling files & resource dirs)
        existing_res = connection.execute(
            "SELECT id, uid, path, title FROM resources WHERE lesson=?", (lesson_id,)
        ).fetchall()
        existing_by_path = {norm_path_key(r["path"]): r for r in existing_res if r["path"]}
        existing_by_uid = {r["uid"]: r for r in existing_res if r["uid"]}

        desired_attachments: list[tuple[str, str, str]] = []  # (uid, title, abs_path)
        seen_att_keys: set[str] = set()
        if a_meta and isinstance(a_meta.get("anexos"), list):
            for ax in a_meta["anexos"]:
                if not isinstance(ax, dict):
                    continue
                rel = str(ax.get("rel_path") or "").strip()
                cand = _resolve_rel_path(course_dir, rel) if rel else None
                if cand and os.path.isfile(win_long_path(cand)):
                    cabs = str(Path(os.path.abspath(strip_win_long_prefix(str(cand)))))
                    ckey = norm_path_key(cabs)
                    if ckey not in seen_att_keys:
                        seen_att_keys.add(ckey)
                        desired_attachments.append(
                            (str(ax.get("uid") or uuid4().hex), str(ax.get("title") or cand.name), cabs)
                        )

        tfile = Path(item["transcript_path"]) if item["transcript_path"] else None
        for att in find_matching_attachments(vpath, matched_transcript=tfile):
            cabs = str(Path(os.path.abspath(strip_win_long_prefix(str(att)))))
            ckey = norm_path_key(cabs)
            if ckey not in seen_att_keys:
                seen_att_keys.add(ckey)
                desired_attachments.append((uuid4().hex, att.name, cabs))

        for ax_uid, ax_title, ax_path in desired_attachments:
            pkey = norm_path_key(ax_path)
            if ax_uid in existing_by_uid:
                connection.execute(
                    "UPDATE resources SET title=?, path=? WHERE id=?",
                    (ax_title, ax_path, existing_by_uid[ax_uid]["id"]),
                )
            elif pkey in existing_by_path:
                connection.execute(
                    "UPDATE resources SET title=?, uid=? WHERE id=?",
                    (ax_title, ax_uid, existing_by_path[pkey]["id"]),
                )
            else:
                connection.execute(
                    "INSERT INTO resources(lesson, title, path, uid) VALUES(?, ?, ?, ?)",
                    (lesson_id, ax_title, ax_path, ax_uid),
                )
            restored_attachments += 1

    # 3. Restore student progress idempotently
    if c_meta and isinstance(c_meta.get("progresso_alunos"), list):
        root_user = connection.execute(
            "SELECT id FROM users WHERE role='root' AND active=1 ORDER BY id LIMIT 1"
        ).fetchone()
        for entry in c_meta["progresso_alunos"]:
            if not isinstance(entry, dict):
                continue
            uname = str(entry.get("user_name") or "").strip()
            urole = str(entry.get("user_role") or "").strip()
            urow = connection.execute("SELECT id FROM users WHERE name=?", (uname,)).fetchone() if uname else None
            if not urow and urole == "root":
                urow = root_user
            if not urow:
                continue
            uid_int = urow["id"]
            aulas_map = entry.get("aulas") or {}
            if not isinstance(aulas_map, dict):
                continue
            for auid, st in aulas_map.items():
                lid_int = aula_uid_to_lesson_id.get(auid)
                if not lid_int or not isinstance(st, dict):
                    continue
                connection.execute("INSERT OR IGNORE INTO study(user, lesson) VALUES(?, ?)", (uid_int, lid_int))
                task_ans_dict = st.get("task_answers") if isinstance(st.get("task_answers"), dict) else {}
                connection.execute(
                    """UPDATE study SET done=?, position=?, favorite=?, reaction=?, note=?, tasks=?, task_answers=?,
                       touched=CASE WHEN ?<>'' THEN ? ELSE touched END
                       WHERE user=? AND lesson=?""",
                    (
                        1 if st.get("done") else 0,
                        float(st.get("position") or 0),
                        1 if st.get("favorite") else 0,
                        int(st.get("reaction") or 0),
                        str(st.get("note") or ""),
                        str(st.get("tasks") or ""),
                        json.dumps(task_ans_dict, ensure_ascii=False),
                        str(st.get("touched") or ""),
                        str(st.get("touched") or ""),
                        uid_int,
                        lid_int,
                    ),
                )
                for act in st.get("xp_activities") or []:
                    pts = 20 if act == "lesson" else 10
                    connection.execute(
                        "INSERT OR IGNORE INTO xp(user, lesson, activity, points) VALUES(?, ?, ?, ?)",
                        (uid_int, lid_int, str(act), pts),
                    )
                for q in st.get("questions") or []:
                    if not isinstance(q, dict) or not str(q.get("body") or "").strip():
                        continue
                    qbody = str(q["body"]).strip()
                    exists_q = connection.execute(
                        "SELECT id FROM questions WHERE user=? AND lesson=? AND body=?",
                        (uid_int, lid_int, qbody),
                    ).fetchone()
                    if not exists_q:
                        connection.execute(
                            "INSERT INTO questions(user, lesson, body, resolved) VALUES(?, ?, ?, ?)",
                            (uid_int, lid_int, qbody, 1 if q.get("resolved") else 0),
                        )

    write_course_manifest(connection, course_id, media_dir=media_dir)
    return course_id, imported_lessons, restored_attachments


def _upsert_formation_from_disk(
    connection,
    formation_dir: Path,
    media_dir: Path,
    nested_mode: str = "split",
    position: int | None = None,
) -> dict:
    f_meta, course_entries = _discover_formation_courses(formation_dir)
    if not course_entries and f_meta is None:
        return {"formation_id": None, "courses": 0, "lessons": 0, "attachments": 0}

    f_dir_abs = str(Path(os.path.abspath(strip_win_long_prefix(str(formation_dir)))))
    f_uid = str((f_meta.get("uid") if f_meta else "") or "").strip() or uuid4().hex
    f_title = (
        str((f_meta.get("titulo_original") if f_meta else "") or "").strip()
        or strip_numeric_prefix(formation_dir.name)
    ) or formation_dir.name
    f_cat = str((f_meta.get("categoria") if f_meta else "") or "formacao").strip() or "formacao"
    if f_cat == "trilha":
        f_cat = "formacao"
    f_cat_label = str((f_meta.get("categoria_label") if f_meta else "") or "").strip()
    if f_cat and not connection.execute("SELECT 1 FROM portal_categories WHERE slug=?", (f_cat,)).fetchone():
        human_label = f_cat_label or f_cat.replace("-", " ").replace("_", " ").strip().title()
        is_sys = 1 if f_cat in {"formacao", "especializacao"} else 0
        connection.execute(
            """INSERT OR IGNORE INTO portal_categories(slug, label, position, is_system)
               SELECT ?, ?, COALESCE(MAX(position), 0)+1, ? FROM portal_categories""",
            (f_cat, human_label[:60], is_sys),
        )
    f_desc = str((f_meta.get("descricao") if f_meta else "") or "")
    f_alt = str((f_meta.get("cover_alt") if f_meta else "") or "")
    f_cov = _import_cover_if_exists(formation_dir, str((f_meta.get("capa") if f_meta else "") or ""))
    f_mob = _import_cover_if_exists(formation_dir, str((f_meta.get("capa_mobile") if f_meta else "") or ""))
    f_arch = 1 if (f_meta and f_meta.get("archived")) else 0
    f_pos = position if position is not None else int((f_meta.get("ordem") if f_meta else 0) or 0)

    existing_f = connection.execute("SELECT * FROM formations WHERE uid=?", (f_uid,)).fetchone()
    if not existing_f:
        for row in connection.execute("SELECT * FROM formations WHERE source_folder<>''").fetchall():
            if norm_path_key(row["source_folder"]) == norm_path_key(f_dir_abs):
                existing_f = row
                break
    if not existing_f:
        existing_f = connection.execute("SELECT * FROM formations WHERE title=?", (f_title,)).fetchone()

    if existing_f:
        formation_id = existing_f["id"]
        connection.execute(
            """UPDATE formations SET title=?, category=?, description=?, cover_alt=?, cover=?, mobile_cover=?,
               archived=?, source_folder=?, uid=?, position=CASE WHEN ?>0 THEN ? ELSE position END
               WHERE id=?""",
            (
                f_title,
                f_cat,
                f_desc or existing_f["description"],
                f_alt or existing_f["cover_alt"],
                f_cov or existing_f["cover"],
                f_mob or existing_f["mobile_cover"],
                f_arch,
                f_dir_abs,
                f_uid,
                f_pos,
                f_pos,
                formation_id,
            ),
        )
    else:
        formation_id = connection.execute(
            """INSERT INTO formations(title, category, description, cover_alt, cover, mobile_cover,
                                      archived, source_folder, uid, position)
               SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?,
                      CASE WHEN ?>0 THEN ? ELSE COALESCE(MAX(position), 0)+1 END
               FROM formations""",
            (
                f_title,
                f_cat,
                f_desc,
                f_alt,
                f_cov,
                f_mob,
                f_arch,
                f_dir_abs,
                f_uid,
                f_pos,
                f_pos,
            ),
        ).lastrowid

    # Upsert catalog groups & courses
    group_map: dict[str, int] = {}
    if f_meta and isinstance(f_meta.get("grupos"), list):
        for g_idx, g in enumerate(f_meta["grupos"], 1):
            if not isinstance(g, dict):
                continue
            g_title = str(g.get("titulo_original") or "Geral").strip()
            g_uid = str(g.get("uid") or "").strip() or uuid4().hex
            g_desc = str(g.get("descricao") or "")
            g_icon = str(g.get("icone") or "")
            g_cov = _import_cover_if_exists(formation_dir, str(g.get("capa") or ""))
            g_rel = str(g.get("pasta_fisica") or "").strip()
            g_abs = str(_resolve_rel_path(formation_dir, g_rel)) if g_rel else ""
            g_ord = int(g.get("ordem") or g_idx)

            t_row = connection.execute(
                "SELECT * FROM trails WHERE formation=? AND kind='catalog' AND (uid=? OR title=?)",
                (formation_id, g_uid, g_title),
            ).fetchone()
            if t_row:
                tid = t_row["id"]
                connection.execute(
                    """UPDATE trails SET title=?, position=?, description=?, icon=?, cover=?, source_folder=?, uid=?
                       WHERE id=?""",
                    (
                        g_title,
                        g_ord,
                        g_desc or t_row["description"],
                        g_icon or t_row["icon"],
                        g_cov or t_row["cover"],
                        g_abs or t_row["source_folder"],
                        g_uid,
                        tid,
                    ),
                )
            else:
                tid = connection.execute(
                    """INSERT INTO trails(formation, title, position, description, icon, cover, kind, source_folder, uid)
                       VALUES(?, ?, ?, ?, ?, ?, 'catalog', ?, ?)""",
                    (formation_id, g_title, g_ord, g_desc, g_icon, g_cov, g_abs, g_uid),
                ).lastrowid
            connection.execute(
                "INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position) VALUES(?, ?, ?)",
                (formation_id, tid, g_ord),
            )
            group_map[g_title] = tid

    courses_count = 0
    lessons_count = 0
    attachments_count = 0
    course_uid_to_id: dict[str, int] = {}
    course_rel_to_id: dict[str, int] = {}

    for c_idx, ce in enumerate(course_entries, 1):
        g_title = ce["group_title"] or "Geral"
        if g_title not in group_map:
            t_row = connection.execute(
                "SELECT id FROM trails WHERE formation=? AND kind='catalog' AND title=?",
                (formation_id, g_title),
            ).fetchone()
            if t_row:
                tid = t_row["id"]
            else:
                g_abs = str(ce["group_dir"]) if ce.get("group_dir") else ""
                tid = connection.execute(
                    """INSERT INTO trails(formation, title, position, kind, source_folder, uid)
                       SELECT ?, ?, COALESCE(MAX(position), 0)+1, 'catalog', ?, ?
                       FROM trails WHERE formation=?""",
                    (formation_id, g_title, g_abs, uuid4().hex, formation_id),
                ).lastrowid
                connection.execute(
                    "INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position) VALUES(?, ?, 1)",
                    (formation_id, tid),
                )
            group_map[g_title] = tid

        cid, l_cnt, a_cnt = _upsert_course_from_disk(
            connection,
            ce["dir"],
            group_map[g_title],
            media_dir,
            nested_mode=nested_mode,
            position=c_idx if not fs_is_file(ce["dir"] / "_curso_meta.json") else None,
        )
        crow = connection.execute("SELECT uid FROM courses WHERE id=?", (cid,)).fetchone()
        if crow and crow["uid"]:
            course_uid_to_id[crow["uid"]] = cid
        rel_c = _safe_rel_path(ce["dir"], formation_dir).casefold()
        if rel_c:
            course_rel_to_id[rel_c] = cid
        courses_count += 1
        lessons_count += l_cnt
        attachments_count += a_cnt

    # Restore guided trails (trilhas_guiadas)
    if f_meta and isinstance(f_meta.get("trilhas_guiadas"), list):
        for gt_idx, gt in enumerate(f_meta["trilhas_guiadas"], 1):
            if not isinstance(gt, dict):
                continue
            gt_uid = str(gt.get("uid") or "").strip() or uuid4().hex
            gt_title = str(gt.get("titulo_original") or "Trilha").strip()
            gt_desc = str(gt.get("descricao") or "")
            gt_icon = str(gt.get("icone") or "")
            gt_cov = _import_cover_if_exists(formation_dir, str(gt.get("capa") or ""))
            gt_lock = 1 if gt.get("lock_progression", True) else 0
            gt_ord = int(gt.get("ordem") or gt_idx)

            gt_row = connection.execute(
                "SELECT * FROM trails WHERE kind='trilha' AND (uid=? OR (formation=? AND title=?))",
                (gt_uid, formation_id, gt_title),
            ).fetchone()
            if gt_row:
                gt_id = gt_row["id"]
                connection.execute(
                    """UPDATE trails SET title=?, position=?, description=?, icon=?, cover=?, lock_progression=?, uid=?
                       WHERE id=?""",
                    (gt_title, gt_ord, gt_desc or gt_row["description"], gt_icon or gt_row["icon"], gt_cov or gt_row["cover"], gt_lock, gt_uid, gt_id),
                )
            else:
                gt_id = connection.execute(
                    """INSERT INTO trails(formation, title, position, description, icon, cover, kind, lock_progression, uid)
                       VALUES(?, ?, ?, ?, ?, ?, 'trilha', ?, ?)""",
                    (formation_id, gt_title, gt_ord, gt_desc, gt_icon, gt_cov, gt_lock, gt_uid),
                ).lastrowid
            connection.execute(
                "INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position) VALUES(?, ?, ?)",
                (formation_id, gt_id, gt_ord),
            )

            sec_map: dict[str, int] = {}
            for s_idx, sec in enumerate(gt.get("secoes") or [], 1):
                if not isinstance(sec, dict):
                    continue
                s_title = str(sec.get("titulo_original") or "").strip()
                if not s_title:
                    continue
                s_ord = int(sec.get("ordem") or s_idx)
                s_row = connection.execute(
                    "SELECT id FROM trail_sections WHERE trail_id=? AND title=?",
                    (gt_id, s_title),
                ).fetchone()
                if s_row:
                    sec_id = s_row["id"]
                    connection.execute("UPDATE trail_sections SET position=? WHERE id=?", (s_ord, sec_id))
                else:
                    sec_id = connection.execute(
                        "INSERT INTO trail_sections(trail_id, title, position) VALUES(?, ?, ?)",
                        (gt_id, s_title, s_ord),
                    ).lastrowid
                sec_map[s_title] = sec_id

            for st_idx, st in enumerate(gt.get("etapas") or [], 1):
                if not isinstance(st, dict):
                    continue
                target_cid = course_uid_to_id.get(str(st.get("course_uid") or ""))
                if not target_cid and st.get("course_rel_path"):
                    target_cid = course_rel_to_id.get(str(st["course_rel_path"]).replace("\\", "/").casefold())
                if not target_cid and st.get("course_titulo"):
                    found_c = connection.execute("SELECT id FROM courses WHERE title=? LIMIT 1", (str(st["course_titulo"]),)).fetchone()
                    if found_c:
                        target_cid = found_c["id"]
                if not target_cid:
                    continue
                sec_id = sec_map.get(str(st.get("secao_titulo") or ""))
                st_ord = int(st.get("ordem") or st_idx)
                connection.execute(
                    """INSERT INTO trail_courses(trail_id, course_id, section_id, position)
                       VALUES(?, ?, ?, ?)
                       ON CONFLICT(trail_id, course_id) DO UPDATE SET section_id=excluded.section_id, position=excluded.position""",
                    (gt_id, target_cid, sec_id, st_ord),
                )

    write_formation_manifest(connection, formation_id, media_dir=media_dir)
    return {
        "formation_id": formation_id,
        "courses": courses_count,
        "lessons": lessons_count,
        "attachments": attachments_count,
    }


def restore_from_folder(
    connection,
    folder: str,
    media_dir: Path,
    scope: str = "auto",
    nested_mode: str = "split",
    target_formation_id: int | None = None,
    target_trail_id: int | None = None,
) -> dict:
    """Idempotently restore a Course, Formation, or full Acervo from disk into SQLite."""
    cleaned = str(folder or "").strip().strip('"').strip("'")
    root = Path(cleaned).expanduser()
    if not cleaned or not root.is_absolute() or not fs_is_dir(root):
        raise ValueError("Informe o caminho absoluto de uma pasta existente.")

    resolved_scope = detect_folder_scope(root, requested_scope=scope)
    formations_restored = 0
    courses_restored = 0
    lessons_restored = 0
    attachments_restored = 0
    course_ids: list[int] = []
    formation_ids: list[int] = []

    if resolved_scope == "course":
        trail_id = target_trail_id
        if not trail_id:
            if target_formation_id:
                fid = target_formation_id
            else:
                f_row = connection.execute(
                    "SELECT id FROM formations WHERE archived=0 ORDER BY CASE WHEN title='Minha biblioteca' THEN 1 ELSE 0 END, id LIMIT 1"
                ).fetchone()
                if f_row:
                    fid = f_row["id"]
                else:
                    fid = connection.execute(
                        "INSERT INTO formations(title, position, uid) VALUES('Minha biblioteca', 1, ?)",
                        (uuid4().hex,),
                    ).lastrowid
            c_meta = _read_json_file(root / "_curso_meta.json")
            g_title = str((c_meta.get("grupo_titulo") if c_meta else "") or "Geral").strip() or "Geral"
            t_row = connection.execute(
                "SELECT id FROM trails WHERE formation=? AND kind='catalog' AND title=?",
                (fid, g_title),
            ).fetchone()
            if t_row:
                trail_id = t_row["id"]
            else:
                trail_id = connection.execute(
                    """INSERT INTO trails(formation, title, position, kind, uid)
                       SELECT ?, ?, COALESCE(MAX(position), 0)+1, 'catalog', ? FROM trails WHERE formation=?""",
                    (fid, g_title, uuid4().hex, fid),
                ).lastrowid
                connection.execute(
                    "INSERT OR IGNORE INTO formation_trails(formation_id, trail_id, position) VALUES(?, ?, 1)",
                    (fid, trail_id),
                )
        cid, l_cnt, a_cnt = _upsert_course_from_disk(
            connection, root, trail_id, media_dir, nested_mode=nested_mode
        )
        course_ids.append(cid)
        courses_restored = 1
        lessons_restored = l_cnt
        attachments_restored = a_cnt

        # Clean default empty 'Minha biblioteca' placeholder when restoring a real Acervo/Formation
        restored_fids = set(formation_ids)
        for ph in connection.execute(
            "SELECT * FROM formations WHERE title='Minha biblioteca' AND archived=0"
        ).fetchall():
            if ph["id"] in restored_fids:
                continue
            has_content = (
                connection.execute(
                    "SELECT COUNT(*) FROM courses c JOIN trails t ON t.id=c.trail_id WHERE t.formation=?",
                    (ph["id"],),
                ).fetchone()[0]
                or connection.execute(
                    "SELECT COUNT(*) FROM trails WHERE formation=? AND kind='trilha'",
                    (ph["id"],),
                ).fetchone()[0]
                or (ph["cover"] or "").strip()
                or (ph["mobile_cover"] or "").strip()
                or (ph["source_folder"] or "").strip()
            )
            if not has_content:
                connection.execute("DELETE FROM formation_enrollments WHERE formation=?", (ph["id"],))
                connection.execute("DELETE FROM formation_trails WHERE formation_id=?", (ph["id"],))
                connection.execute(
                    "DELETE FROM formation_trails WHERE trail_id IN (SELECT id FROM trails WHERE formation=?)",
                    (ph["id"],),
                )
                connection.execute("DELETE FROM trails WHERE formation=?", (ph["id"],))
                connection.execute("DELETE FROM formations WHERE id=?", (ph["id"],))

    elif resolved_scope == "formation":
        res = _upsert_formation_from_disk(connection, root, media_dir, nested_mode=nested_mode)
        if not res["formation_id"]:
            raise ValueError("Nenhum curso ou manifesto encontrado nesta pasta de formação.")
        formation_ids.append(res["formation_id"])
        formations_restored = 1
        courses_restored = res["courses"]
        lessons_restored = res["lessons"]
        attachments_restored = res["attachments"]

    else:  # acervo
        a_meta = _read_json_file(root / "_acervo_meta.json")
        if a_meta:
            for cat in a_meta.get("categorias") or []:
                slug = str(cat.get("slug") or "").strip()
                label = str(cat.get("label") or "").strip()
                if not slug or not label or slug == "trilha":
                    continue
                is_sys = 1 if (cat.get("is_system") or slug in {"formacao", "especializacao"}) else 0
                pos = int(cat.get("position") or 0)
                connection.execute(
                    """INSERT INTO portal_categories(slug, label, position, is_system)
                       VALUES(?, ?, ?, ?)
                       ON CONFLICT(slug) DO UPDATE SET label=excluded.label""",
                    (slug, label[:60], pos or 1, is_sys),
                )
            for res in a_meta.get("recursos_globais") or []:
                r_title = str(res.get("title") or "").strip()
                r_kind = str(res.get("kind") or "link")
                if not r_title:
                    continue
                f_rel = str(res.get("file_rel_path") or "").strip()
                resolved_file = _resolve_rel_path(root, f_rel) if f_rel else None
                fp_str = str(resolved_file) if (resolved_file and os.path.isfile(win_long_path(resolved_file))) else ""
                existing_pr = connection.execute(
                    "SELECT id FROM platform_resources WHERE kind=? AND title=?", (r_kind, r_title)
                ).fetchone()
                if existing_pr:
                    if fp_str:
                        connection.execute(
                            "UPDATE platform_resources SET file_path=?, file_name=? WHERE id=?",
                            (fp_str, str(res.get("file_name") or Path(fp_str).name), existing_pr["id"]),
                        )
                else:
                    connection.execute(
                        """INSERT INTO platform_resources(kind, title, description, url, file_path, file_name, icon, show_in_menu, position)
                           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            r_kind,
                            r_title,
                            str(res.get("description") or ""),
                            str(res.get("url") or ""),
                            fp_str,
                            str(res.get("file_name") or (Path(fp_str).name if fp_str else "")),
                            str(res.get("icon") or "sparkles")[:32],
                            1 if res.get("show_in_menu", True) else 0,
                            int(res.get("position") or 0),
                        ),
                    )
            allowed_pref_keys = {
                "transcript_copy_format",
                "auto_captions",
                "show_student_transcript",
                "image_provider",
                "image_model",
                "image_style",
                "image_llm_model",
                "image_use_llm_prompt",
                "autosubs_model",
                "autosubs_lang",
                "autosubs_gpu_mode",
                "autosubs_engine",
                "subtitle_translate_provider",
                "openai_model",
                "deepseek_model",
            }
            prefs_meta = a_meta.get("preferencias")
            if isinstance(prefs_meta, dict):
                for pk, pv in prefs_meta.items():
                    if pk in allowed_pref_keys and pv is not None and str(pv).strip() != "":
                        connection.execute(
                            "INSERT INTO platform_settings(key, value) VALUES(?, ?) "
                            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                            (pk, str(pv)),
                        )

        for f_idx, fdir in enumerate(_natural_subdirs(root), 1):
            res = _upsert_formation_from_disk(
                connection, fdir, media_dir, nested_mode=nested_mode, position=f_idx
            )
            if res["formation_id"]:
                formation_ids.append(res["formation_id"])
                formations_restored += 1
                courses_restored += res["courses"]
                lessons_restored += res["lessons"]
                attachments_restored += res["attachments"]
        # Also restore external course shadow manifests from Acervo/_Externos when their source folder exists on disk
        ext_root = root / EXTERNAL_SHADOW_DIR_NAME
        if fs_is_dir(ext_root):
            shadow_candidates: dict[str, tuple[str, Path, dict, Path]] = {}
            for sdir in _natural_subdirs(ext_root):
                if sdir.name.startswith("Formacao - "):
                    continue
                s_meta = _read_json_file(sdir / "_curso_meta.json")
                if not isinstance(s_meta, dict):
                    continue
                ext_src_raw = str(s_meta.get("external_source_folder") or "").strip()
                if not ext_src_raw or not fs_is_dir(ext_src_raw):
                    continue
                ext_src = Path(os.path.abspath(strip_win_long_prefix(ext_src_raw)))
                dedup_key = str(s_meta.get("uid") or "").strip() or norm_path_key(ext_src)
                updated_key = str(s_meta.get("updated_at") or "")
                prev = shadow_candidates.get(dedup_key)
                if prev is None or updated_key >= prev[0]:
                    shadow_candidates[dedup_key] = (updated_key, sdir, s_meta, ext_src)
            for _updated, sdir, s_meta, ext_src in shadow_candidates.values():
                target_trail_id = None
                g_uid = str(s_meta.get("grupo_uid") or "").strip()
                if g_uid:
                    t_row = connection.execute("SELECT id FROM trails WHERE uid=?", (g_uid,)).fetchone()
                    if t_row:
                        target_trail_id = t_row["id"]
                if not target_trail_id:
                    if formation_ids:
                        base_fid = formation_ids[0]
                    else:
                        ph = connection.execute(
                            "SELECT id FROM formations WHERE archived=0 ORDER BY position, id LIMIT 1"
                        ).fetchone()
                        if ph:
                            base_fid = ph["id"]
                        else:
                            base_fid = connection.execute(
                                "INSERT INTO formations(title, description, position) VALUES('Minha biblioteca', '', 1)"
                            ).lastrowid
                            formation_ids.append(base_fid)
                    t_row = connection.execute(
                        "SELECT id FROM trails WHERE formation=? AND kind='grupo' ORDER BY position, id LIMIT 1",
                        (base_fid,),
                    ).fetchone()
                    if t_row:
                        target_trail_id = t_row["id"]
                    else:
                        target_trail_id = connection.execute(
                            "INSERT INTO trails(formation, title, kind, position) VALUES(?, 'Cursos externos', 'grupo', 1)",
                            (base_fid,),
                        ).lastrowid
                c_id, l_cnt, a_cnt = _upsert_course_from_disk(
                    connection,
                    ext_src,
                    target_trail_id,
                    media_dir,
                    nested_mode=nested_mode,
                    manifest_dir=sdir,
                )
                if c_id:
                    course_ids.append(c_id)
                    courses_restored += 1
                    lessons_restored += l_cnt
                    attachments_restored += a_cnt

        if formations_restored == 0 and courses_restored == 0:
            raise ValueError("Nenhuma formação ou curso encontrado na pasta de acervo.")

        # Clean default empty 'Minha biblioteca' placeholder after restoring Acervo formations
        restored_fids = set(formation_ids)
        for ph in connection.execute(
            "SELECT * FROM formations WHERE title='Minha biblioteca' AND archived=0"
        ).fetchall():
            if ph["id"] in restored_fids:
                continue
            has_content = (
                connection.execute(
                    "SELECT COUNT(*) FROM courses c JOIN trails t ON t.id=c.trail_id WHERE t.formation=?",
                    (ph["id"],),
                ).fetchone()[0]
                or connection.execute(
                    "SELECT COUNT(*) FROM trails WHERE formation=? AND kind='trilha'",
                    (ph["id"],),
                ).fetchone()[0]
                or (ph["cover"] or "").strip()
                or (ph["mobile_cover"] or "").strip()
                or (ph["source_folder"] or "").strip()
            )
            if not has_content:
                connection.execute("DELETE FROM formation_enrollments WHERE formation=?", (ph["id"],))
                connection.execute("DELETE FROM formation_trails WHERE formation_id=?", (ph["id"],))
                connection.execute(
                    "DELETE FROM formation_trails WHERE trail_id IN (SELECT id FROM trails WHERE formation=?)",
                    (ph["id"],),
                )
                connection.execute("DELETE FROM trails WHERE formation=?", (ph["id"],))
                connection.execute("DELETE FROM formations WHERE id=?", (ph["id"],))

        # Bind restored Acervo folder as default acervo_root on clean setups if unset
        cfg_row = connection.execute("SELECT value FROM platform_settings WHERE key='acervo_root'").fetchone()
        if not cfg_row or not (cfg_row["value"] or "").strip():
            root_clean = Path(os.path.abspath(strip_win_long_prefix(str(root))))
            if not is_under_dir(root_clean, media_dir):
                connection.execute(
                    "INSERT INTO platform_settings(key, value) VALUES('acervo_root', ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (str(root_clean),),
                )

    deduplicate_catalog(connection, media_dir)

    return {
        "scope": resolved_scope,
        "formations_restored": formations_restored,
        "courses_restored": courses_restored,
        "lessons_restored": lessons_restored,
        "attachments_restored": attachments_restored,
        "formation_ids": formation_ids,
        "course_ids": course_ids,
    }
