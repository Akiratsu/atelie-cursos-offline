"""Hybrid SRT subtitle translator: Google Translate GTX API, Google Cloud API v2, Argos Translate (offline), and MyMemory fallback."""

from __future__ import annotations

import html
import json
import os
import re
import time
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from fs_sync import norm_path_key, strip_win_long_prefix, win_long_path
from uploads import find_all_matching_transcripts, find_matching_transcript, read_transcript

ARGOS_REPO_URL = "https://github.com/argosopentech/argos-translate"

SUPPORTED_LANGUAGES = [
    {"code": "pt", "label": "Português (PT)"},
    {"code": "en", "label": "Inglês (EN)"},
    {"code": "es", "label": "Espanhol (ES)"},
    {"code": "fr", "label": "Francês (FR)"},
    {"code": "de", "label": "Alemão (DE)"},
    {"code": "it", "label": "Italiano (IT)"},
    {"code": "ja", "label": "Japonês (JA)"},
    {"code": "ko", "label": "Coreano (KO)"},
    {"code": "zh", "label": "Chinês (ZH)"},
    {"code": "ru", "label": "Russo (RU)"},
]

_TIMING_RE = re.compile(
    r"^\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})(.*)$"
)
_DELIM_MARKER = "<<<9821>>>"
_DELIM_SPLIT_RE = re.compile(r"<\s*<\s*<\s*9\s*8\s*2\s*1\s*>\s*>\s*>")


def _norm_srt_stamp(h: str | None, m: str, s: str, ms: str) -> str:
    return f"{int(h or 0):02d}:{m}:{s},{ms.ljust(3, '0')[:3]}"


def parse_srt_blocks(raw_text: str) -> list[dict]:
    """Parse SRT (or WebVTT) text into blocks preserving numeric index and exact timestamps."""
    text = (raw_text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff").strip()
    if not text:
        return []
    text = re.sub(r"^WEBVTT[^\n]*\n+", "", text, flags=re.IGNORECASE)

    blocks: list[dict] = []
    auto_idx = 1
    for chunk in re.split(r"\n\s*\n", text):
        lines = [ln.rstrip() for ln in chunk.splitlines() if ln.strip()]
        if not lines:
            continue
        timing_pos = next((i for i, ln in enumerate(lines) if _TIMING_RE.match(ln.strip())), -1)
        if timing_pos == -1:
            continue

        idx_line = lines[timing_pos - 1].strip() if timing_pos > 0 and lines[timing_pos - 1].strip().isdigit() else str(auto_idx)
        raw_timing = lines[timing_pos].strip()
        m = _TIMING_RE.match(raw_timing)
        if not m:
            continue
        h1, m1, s1, ms1, h2, m2, s2, ms2, tail = m.groups()
        # Keep exact SRT timing if already HH:MM:SS,mmm --> HH:MM:SS,mmm; normalize VTT dot stamps
        if "," in raw_timing and h1 is not None and h2 is not None:
            timing_line = raw_timing
        else:
            timing_line = f"{_norm_srt_stamp(h1, m1, s1, ms1)} --> {_norm_srt_stamp(h2, m2, s2, ms2)}{tail or ''}".strip()

        cue_text = "\n".join(lines[timing_pos + 1 :]).strip()
        if not cue_text:
            continue
        blocks.append({"index": idx_line, "timing": timing_line, "text": cue_text})
        auto_idx += 1
    return blocks


def render_srt_blocks(blocks: list[dict]) -> str:
    if not blocks:
        return ""
    rendered = [f"{b['index']}\n{b['timing']}\n{b['text']}" for b in blocks]
    return "\n\n".join(rendered) + "\n"


def _normalize_lang_code(code: str, for_google: bool = False) -> str:
    c = str(code or "").strip().lower().replace("_", "-")
    if not c or c == "auto":
        return "auto"
    base = c.split("-")[0]
    if for_google and c in {"zh", "zh-cn", "zh-hans"}:
        return "zh-CN"
    if for_google and c in {"zh-tw", "zh-hant"}:
        return "zh-TW"
    return base


_LANG_STOPWORDS: dict[str, set[str]] = {
    "pt": {
        "não", "nao", "você", "voce", "vocês", "voces", "para", "com", "uma", "como", "mais",
        "isso", "está", "esta", "estão", "estao", "tudo", "aqui", "então", "entao", "porque",
        "também", "tambem", "fazer", "pode", "vamos", "nosso", "nossa", "aula", "sobre",
        "muito", "agora", "já", "são", "sao", "ser", "tem", "meu", "sua", "seu", "pelo",
        "pela", "dos", "das", "aos", "nas", "nos", "essa", "esse", "isto", "olá", "ola",
        "bem", "vindo", "hoje", "entender", "voce", "entendendo", "quando", "entre",
    },
    "en": {
        "the", "and", "you", "that", "this", "with", "for", "are", "not", "have", "from",
        "they", "will", "would", "can", "what", "when", "here", "our", "lesson", "going",
        "just", "like", "your", "into", "about", "there", "their", "which", "hello", "welcome",
        "today", "make", "how", "should", "need", "want", "because", "then",
    },
    "es": {
        "para", "pero", "está", "están", "estan", "muy", "aquí", "ahora", "porque", "también",
        "tambien", "hacer", "puede", "vamos", "nuestro", "nuestra", "clase", "sobre", "los",
        "las", "del", "con", "una", "como", "más", "mas", "esto", "hola", "bienvenido",
        "hoy", "ustedes", "nosotros", "qué", "que", "ese", "esa",
    },
    "fr": {
        "les", "des", "une", "est", "vous", "nous", "pour", "avec", "dans", "sur", "mais",
        "pas", "c'est", "très", "bonjour", "bienvenue", "cours", "alors", "donc", "qui",
    },
    "de": {
        "der", "die", "das", "und", "ist", "nicht", "wir", "sie", "mit", "für", "auf",
        "eine", "ein", "auch", "wie", "hallo", "willkommen", "heute", "lernen", "kann",
    },
    "it": {
        "che", "non", "per", "con", "una", "sono", "questa", "questo", "come", "più",
        "anche", "ciao", "benvenuto", "lezione", "della", "degli", "abbiamo", "fare",
    },
}


def detect_text_language(texts_or_raw: str | list[str]) -> str:
    """Lightweight offline language detector for subtitle cues ('pt', 'en', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh', 'ru')."""
    if isinstance(texts_or_raw, str):
        sample = " ".join(b["text"] for b in parse_srt_blocks(texts_or_raw)[:40]) or texts_or_raw[:4000]
    else:
        sample = " ".join(texts_or_raw[:40])[:4000]
    sample = sample.strip()
    if not sample:
        return ""

    if re.search(r"[\u3040-\u30ff]", sample):
        return "ja"
    if re.search(r"[\uac00-\ud7af]", sample):
        return "ko"
    if re.search(r"[\u0400-\u04ff]", sample):
        return "ru"
    if re.search(r"[\u4e00-\u9fff]", sample):
        return "zh"

    low = sample.lower()
    scores: dict[str, int] = {k: 0 for k in _LANG_STOPWORDS}

    # Strong script/diacritic signals
    scores["pt"] += 3 * len(re.findall(r"[ãõç]", low))
    scores["pt"] += len(re.findall(r"[êâô]", low))
    scores["es"] += 4 * len(re.findall(r"[ñ¿¡]", low))
    scores["de"] += 4 * len(re.findall(r"[ßäöü]", low))
    scores["fr"] += 2 * len(re.findall(r"[àâçèéêëîïôùûüÿœæ]", low))

    tokens = re.findall(r"[a-zà-öø-ÿ']+", low)
    for tok in tokens:
        clean = tok.strip("'")
        if len(clean) < 2:
            continue
        for lang, sw in _LANG_STOPWORDS.items():
            if clean in sw:
                scores[lang] += 2

    ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    best_lang, best_score = ranked[0]
    second_score = ranked[1][1] if len(ranked) > 1 else 0
    if best_score < 2:
        return ""
    if best_score == second_score:
        return ""
    return best_lang


def _infer_lang_from_filename(file_path: Path, video_stem: str) -> str:
    alias_map = {
        "pt-br": "pt",
        "pt_br": "pt",
        "ptbr": "pt",
        "por": "pt",
        "br": "pt",
        "portuguese": "pt",
        "portugues": "pt",
        "português": "pt",
        "en-us": "en",
        "en_us": "en",
        "en-gb": "en",
        "eng": "en",
        "english": "en",
        "ingles": "en",
        "inglês": "en",
        "es-es": "es",
        "es-la": "es",
        "spa": "es",
        "spanish": "es",
        "espanhol": "es",
        "espanol": "es",
        "español": "es",
        "fr": "fr",
        "fre": "fr",
        "fra": "fr",
        "french": "fr",
        "frances": "fr",
        "francês": "fr",
        "de": "de",
        "ger": "de",
        "deu": "de",
        "german": "de",
        "alemao": "de",
        "alemão": "de",
        "it": "it",
        "ita": "it",
        "italian": "it",
        "italiano": "it",
        "ja": "ja",
        "jpn": "ja",
        "jp": "ja",
        "japanese": "ja",
        "japones": "ja",
        "japonês": "ja",
        "ko": "ko",
        "kor": "ko",
        "kr": "ko",
        "korean": "ko",
        "coreano": "ko",
        "zh": "zh",
        "zho": "zh",
        "chi": "zh",
        "chinese": "zh",
        "chines": "zh",
        "chinês": "zh",
        "ru": "ru",
        "rus": "ru",
        "russian": "ru",
        "russo": "ru",
    }
    fstem = file_path.stem.casefold()
    vstem = video_stem.casefold()
    if fstem != vstem:
        for sep in (".", "_", "-"):
            pref = f"{vstem}{sep}"
            if fstem.startswith(pref):
                hint = fstem[len(pref) :].strip("._- []()")
                if hint in alias_map:
                    return alias_map[hint]
                norm = hint.split("-")[0].split("_")[0][:8]
                if norm in alias_map:
                    return alias_map[norm]
                if norm:
                    return norm
    # Also detect bracketed/trailing language hints like "(PT-BR)" or "[EN]"
    tail_match = re.search(r"[\.\s_\-\[\(](pt[-_]?br|en[-_]?us|en[-_]?gb|es[-_]?es|es[-_]?la|pt|en|es|fr|de|it|ja|jp|ko|kr|zh|ru|por|eng|spa|fre|fra|ger|deu|ita|jpn|kor|zho|rus)[\]\)]?\s*$", fstem)
    if tail_match:
        tok = tail_match.group(1)
        if tok in alias_map:
            return alias_map[tok]
        return tok.split("-")[0].split("_")[0]
    parent_cf = file_path.parent.name.casefold().strip()
    if parent_cf in alias_map:
        return alias_map[parent_cf]
    return ""


def _detect_lang_from_subtitle_file(file_path: Path) -> str:
    """Safely peek at a subtitle file on disk and detect its language code."""
    try:
        with open(win_long_path(file_path), "r", encoding="utf-8-sig", errors="replace") as fh:
            snippet = fh.read(16000)
        return detect_text_language(snippet)
    except OSError:
        return ""


LANG_DISPLAY_NAMES = {
    "pt": "Português (PT)",
    "en": "Inglês (EN)",
    "es": "Espanhol (ES)",
    "fr": "Francês (FR)",
    "de": "Alemão (DE)",
    "it": "Italiano (IT)",
    "ja": "Japonês (JA)",
    "ko": "Coreano (KO)",
    "zh": "Chinês (ZH)",
    "ru": "Russo (RU)",
}


def detect_lesson_subtitle_tracks(lesson_row, course_dir: Path | None = None) -> list[dict]:
    """Discover all subtitle files (.srt/.vtt/.txt) on disk for a lesson, detecting language tags accurately."""
    vpath_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    if not vpath_str:
        return []
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
    if not os.path.isfile(win_long_path(vp)):
        return []
    files = find_all_matching_transcripts(vp, root=course_dir)
    tracks = []
    for f in files:
        fabs = Path(os.path.abspath(strip_win_long_prefix(str(f))))
        lang = _infer_lang_from_filename(fabs, vp.stem)
        if not lang and fabs.suffix.lower() in {".srt", ".vtt", ".txt"}:
            lang = _detect_lang_from_subtitle_file(fabs)
        lang = _normalize_lang_code(lang) if lang else ""
        if lang == "auto":
            lang = ""
        tracks.append(
            {
                "name": fabs.name,
                "path": str(fabs),
                "ext": fabs.suffix.lower(),
                "lang": lang,
            }
        )
    return tracks


def build_student_subtitle_tracks(lesson_row, course_dir: Path | None = None) -> list[dict]:
    """Return ordered, labeled playable WebVTT track descriptors for the student VideoPlayer."""
    if not lesson_row:
        return []
    lesson_id = lesson_row["id"]
    disk_tracks = [
        t for t in detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir)
        if t["ext"] in {".vtt", ".srt"}
    ]
    if not disk_tracks:
        raw_txt = (lesson_row["transcript"] or "").strip()
        if raw_txt and re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", raw_txt):
            detected_lg = detect_text_language(raw_txt) or "pt"
            return [
                {
                    "id": "default",
                    "name": "legendas.vtt",
                    "lang": detected_lg,
                    "label": LANG_DISPLAY_NAMES.get(detected_lg, detected_lg.upper()),
                    "ext": ".vtt",
                    "url": f"/aula/{lesson_id}/legendas.vtt",
                    "default": True,
                }
            ]
        return []

    # Sort: Portuguese first, then alphabetical by language code / filename, .vtt before .srt
    def _sort_key(item: dict):
        lg = (item["lang"] or "").lower()
        prio = 0 if lg == "pt" else (1 if lg == "en" else (2 if lg else 3))
        ext_prio = 0 if item["ext"] == ".vtt" else 1
        return (prio, lg, ext_prio, item["name"].casefold())

    ordered = sorted(disk_tracks, key=_sort_key)
    lang_counts: dict[str, int] = {}
    for t in ordered:
        k = (t["lang"] or "").lower()
        lang_counts[k] = lang_counts.get(k, 0) + 1

    has_pt = any((t["lang"] or "").lower() == "pt" for t in ordered)
    out: list[dict] = []
    seen_ids: set[str] = set()
    for idx, t in enumerate(ordered):
        lg = (t["lang"] or "").lower()
        base_label = LANG_DISPLAY_NAMES.get(lg, lg.upper() if lg else "Padrão")
        if lang_counts.get(lg, 0) > 1:
            label = f"{base_label} ({t['ext'].lstrip('.').upper()})"
        else:
            label = base_label
        track_id = t["name"]
        if track_id in seen_ids:
            track_id = f"{idx}-{t['name']}"
        seen_ids.add(track_id)
        is_default = (lg == "pt") if has_pt else (idx == 0)
        # Only mark first matching language as default
        if is_default and any(item["default"] for item in out):
            is_default = False
        out.append(
            {
                "id": track_id,
                "name": t["name"],
                "lang": lg or "und",
                "label": label,
                "ext": t["ext"],
                "url": f"/aula/{lesson_id}/legendas.vtt?track={quote(t['name'])}",
                "default": is_default,
            }
        )
    return out


def save_lesson_subtitle_track_file(
    lesson_row,
    course_row,
    media_dir: Path,
    raw_bytes: bytes,
    orig_filename: str,
    lang_hint: str = "",
) -> Path | None:
    """Save an uploaded .srt/.vtt subtitle alongside the lesson's video using <video_stem>.<lang><ext>."""
    if not lesson_row or not raw_bytes:
        return None
    ext = Path(orig_filename or "sub.srt").suffix.lower()
    if ext not in {".srt", ".vtt"}:
        return None

    vpath_str = (lesson_row["video"] or "").strip()
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    course_sf = (course_row["source_folder"] or "").strip() if course_row else ""

    if vp and os.path.isdir(win_long_path(vp.parent)) and not (
        norm_path_key(vp.parent).startswith(norm_path_key(media_dir))
    ):
        target_dir = vp.parent
        base_stem = vp.stem
    elif course_sf and os.path.isdir(win_long_path(course_sf)):
        target_dir = Path(os.path.abspath(strip_win_long_prefix(course_sf)))
        clean_title = re.sub(r'[<>:"/\\|?*]', "_", lesson_row["title"] or f"aula-{lesson_row['id']}").strip(". ")
        pos = int(lesson_row["position"] or 1)
        base_stem = f"{pos:02d} - {clean_title}"
    else:
        return None

    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", (lang_hint or "").strip().lower()).split("-")[0].split("_")[0][:8]
    if clean_lang == "auto":
        clean_lang = ""
    if not clean_lang:
        # Try inferring from uploaded filename suffix (e.g. "01 - Aula.en.srt" or "aula.pt-br.srt")
        f_stem = Path(orig_filename).stem.casefold()
        for sep in (".", "_", "-"):
            if sep in f_stem:
                tail = f_stem.rsplit(sep, 1)[-1].strip()
                inferred = _infer_lang_from_filename(Path(f"x{sep}{tail}{ext}"), "x")
                if inferred:
                    clean_lang = inferred
                    break
    if not clean_lang:
        # Detect language from subtitle text content so uploaded files always get their proper tag (.pt, .en, .es, ...)
        try:
            detected_txt = detect_text_language(raw_bytes[:16000].decode("utf-8-sig", errors="replace"))
            if detected_txt:
                clean_lang = _normalize_lang_code(detected_txt)
        except Exception:
            clean_lang = ""

    filename = f"{base_stem}.{clean_lang}{ext}" if clean_lang else f"{base_stem}{ext}"
    dest = target_dir / filename
    os.makedirs(win_long_path(dest.parent), exist_ok=True)
    with open(win_long_path(dest), "wb") as fh:
        fh.write(raw_bytes)
    return dest


def delete_lesson_subtitle_track(
    connection,
    lesson_id: int,
    track_path: str = "",
    track_name: str = "",
    clear_db: bool = False,
    media_dir: Path | None = None,
) -> dict:
    """Safely delete a lesson's disk subtitle file (and/or clear DB transcript) and update manifests."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        raise ValueError("Aula não encontrada.")
    course_dir = infer_course_source_folder(connection, lrow["course"], media_dir) if media_dir else None
    tracks = detect_lesson_subtitle_tracks(lrow, course_dir=course_dir)

    deleted_files: list[str] = []
    if track_path or track_name:
        req_key = norm_path_key(track_path) if track_path else ""
        matched = None
        for tr in tracks:
            if req_key and norm_path_key(tr["path"]) == req_key:
                matched = tr
                break
            if track_name and tr["name"].casefold() == track_name.strip().casefold():
                matched = tr
                break
        if not matched:
            raise ValueError("Arquivo de legenda não encontrado para esta aula.")
        fpath = Path(matched["path"])
        if os.path.isfile(win_long_path(fpath)):
            os.unlink(win_long_path(fpath))
        deleted_files.append(matched["name"])

        # Resync lessons.transcript with remaining best track, or clear if none left
        remaining_tracks = detect_lesson_subtitle_tracks(lrow, course_dir=course_dir)
        new_transcript = ""
        vpath_str = (lrow["video"] or "").strip()
        if remaining_tracks and vpath_str:
            vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
            best = find_matching_transcript(vp, root=course_dir)
            if best and os.path.isfile(win_long_path(best)):
                try:
                    with open(win_long_path(best), "rb") as stream:
                        new_transcript = read_transcript(stream)
                except (OSError, ValueError):
                    new_transcript = ""
        connection.execute("UPDATE lessons SET transcript=? WHERE id=?", (new_transcript, lesson_id))
    elif clear_db:
        connection.execute("UPDATE lessons SET transcript='' WHERE id=?", (lesson_id,))
    else:
        raise ValueError("Informe a legenda a excluir.")

    if media_dir:
        write_course_manifest(connection, lrow["course"], media_dir=media_dir)

    l_fresh = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    updated_tracks = detect_lesson_subtitle_tracks(l_fresh, course_dir=course_dir)
    return {
        "deleted": deleted_files,
        "cleared_db": bool(clear_db or not updated_tracks),
        "tracks": updated_tracks,
        "has_timed_transcript": bool(re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", (l_fresh["transcript"] or "")) or any(t["ext"] in {".srt", ".vtt"} for t in updated_tracks)),
    }


def delete_subtitles_bulk(
    connection,
    *,
    lesson_ids: list[int] | None = None,
    course_id: int | None = None,
    lang_filter: str = "",
    langs: list[str] | None = None,
    clear_db: bool = True,
    media_dir: Path | None = None,
) -> dict:
    """Safely delete subtitle files in bulk or selectively by language, resyncing DB transcripts and manifests."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    if lesson_ids:
        placeholders = ",".join("?" for _ in lesson_ids)
        rows = connection.execute(
            f"SELECT * FROM lessons WHERE id IN ({placeholders})",
            tuple(int(i) for i in lesson_ids),
        ).fetchall()
    elif course_id is not None:
        rows = connection.execute(
            "SELECT * FROM lessons WHERE course=?",
            (int(course_id),),
        ).fetchall()
    else:
        raise ValueError("Informe aulas ou curso para excluir legendas.")

    target_langs: set[str] = set()
    if langs:
        for lg in langs:
            norm = _normalize_lang_code(lg)
            if norm and norm not in {"auto", "all"}:
                target_langs.add(norm)
    elif lang_filter:
        norm = _normalize_lang_code(lang_filter)
        if norm and norm not in {"auto", "all"}:
            target_langs.add(norm)

    delete_all = len(target_langs) == 0
    course_dirs: dict[int, Path | None] = {}
    affected_courses: set[int] = set()
    deleted_files: list[str] = []
    affected_lessons = 0

    for lrow in rows:
        cid = int(lrow["course"])
        if cid not in course_dirs:
            course_dirs[cid] = infer_course_source_folder(connection, cid, media_dir) if media_dir else None
        cdir = course_dirs[cid]
        tracks = detect_lesson_subtitle_tracks(lrow, course_dir=cdir)
        lesson_deleted = False

        for tr in tracks:
            tr_lang = _normalize_lang_code(tr.get("lang") or "")
            if tr_lang == "auto":
                tr_lang = ""
            if delete_all or (tr_lang in target_langs):
                fpath = Path(tr["path"])
                if os.path.isfile(win_long_path(fpath)):
                    os.unlink(win_long_path(fpath))
                    deleted_files.append(tr["name"])
                    lesson_deleted = True

        # Resync or clear DB transcript if any file changed or if clearing DB for all-language delete
        has_db_transcript = bool((lrow["transcript"] or "").strip())
        should_clear_db_only = False
        if not tracks and has_db_transcript and clear_db:
            if delete_all:
                should_clear_db_only = True
            else:
                db_lang = _normalize_lang_code(detect_text_language(lrow["transcript"] or ""))
                if db_lang in target_langs:
                    should_clear_db_only = True

        if lesson_deleted or should_clear_db_only:
            remaining_tracks = detect_lesson_subtitle_tracks(lrow, course_dir=cdir)
            new_transcript = ""
            vpath_str = (lrow["video"] or "").strip()
            if remaining_tracks and vpath_str:
                vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
                best = find_matching_transcript(vp, root=cdir)
                if best and os.path.isfile(win_long_path(best)):
                    try:
                        with open(win_long_path(best), "rb") as stream:
                            new_transcript = read_transcript(stream)
                    except (OSError, ValueError):
                        new_transcript = ""
            connection.execute("UPDATE lessons SET transcript=? WHERE id=?", (new_transcript, lrow["id"]))
            affected_lessons += 1
            affected_courses.add(cid)

    if media_dir:
        for cid in affected_courses:
            write_course_manifest(connection, cid, media_dir=media_dir)

    return {
        "deleted_count": len(deleted_files),
        "deleted_files": deleted_files[:50],
        "affected_lessons": affected_lessons,
        "languages_filtered": sorted(target_langs) if target_langs else ["all"],
    }


def _strip_existing_lang_suffix(file_stem: str, video_stem: str) -> str:
    """Return the clean base stem without a trailing language tag (e.g. '01 - Aula.en' -> '01 - Aula')."""
    if video_stem and file_stem.casefold() == video_stem.casefold():
        return video_stem
    if video_stem:
        v_cf = video_stem.casefold()
        f_cf = file_stem.casefold()
        for sep in (".", "_", "-"):
            pref = f"{v_cf}{sep}"
            if f_cf.startswith(pref):
                tail = file_stem[len(pref) :].strip("._- []()")
                if tail and len(tail) <= 15 and " " not in tail:
                    return video_stem
    cleaned = re.sub(
        r"[\.\s_\-\[\(](?:pt[-_]?br|en[-_]?us|en[-_]?gb|es[-_]?es|es[-_]?la|pt|en|es|fr|de|it|ja|jp|ko|kr|zh|ru|por|eng|spa|fre|fra|ger|deu|ita|jpn|kor|zho|rus)[\]\)]?\s*$",
        "",
        file_stem,
        flags=re.IGNORECASE,
    ).strip("._- ")
    return cleaned or file_stem


def _resolve_retag_target_path(fpath: Path, video_stem: str, new_lang: str) -> Path:
    """Build the renamed subtitle path in the exact same directory (preserves external source folder or Acervo)."""
    clean_lang = _normalize_lang_code(new_lang)
    if not clean_lang or clean_lang == "auto":
        raise ValueError("Informe um código de idioma válido (ex: pt, en, es).")
    clean_lang = re.sub(r"[^a-z0-9_-]", "", clean_lang.lower())[:8]
    base_stem = _strip_existing_lang_suffix(fpath.stem, video_stem)
    return fpath.with_name(f"{base_stem}.{clean_lang}{fpath.suffix.lower()}")


def retag_lesson_subtitle_track(
    connection,
    lesson_id: int,
    *,
    track_path: str = "",
    track_name: str = "",
    new_lang: str = "pt",
    overwrite: bool = False,
    media_dir: Path | None = None,
) -> dict:
    """Rename a single subtitle file on disk (in Acervo or original source folder) to update its language tag."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        raise ValueError("Aula não encontrada.")
    vpath_str = (lrow["video"] or "").strip()
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    course_dir = infer_course_source_folder(connection, lrow["course"], media_dir) if media_dir else None
    tracks = detect_lesson_subtitle_tracks(lrow, course_dir=course_dir)

    req_key = norm_path_key(track_path) if track_path else ""
    matched = None
    for tr in tracks:
        if req_key and norm_path_key(tr["path"]) == req_key:
            matched = tr
            break
        if track_name and tr["name"].casefold() == track_name.strip().casefold():
            matched = tr
            break
    if not matched:
        raise ValueError("Arquivo de legenda não encontrado para esta aula.")

    fpath = Path(matched["path"])
    if not os.path.isfile(win_long_path(fpath)):
        raise ValueError("Arquivo de legenda não existe mais no disco.")

    resolved_lang = _normalize_lang_code(new_lang)
    if resolved_lang == "auto" or not resolved_lang:
        resolved_lang = _detect_lang_from_subtitle_file(fpath)
        if not resolved_lang:
            raise ValueError("Não foi possível detectar o idioma automaticamente pelo texto desta legenda.")

    dest = _resolve_retag_target_path(fpath, vp.stem if vp else "", resolved_lang)
    old_name = fpath.name
    if norm_path_key(fpath) == norm_path_key(dest):
        return {
            "renamed": False,
            "old_name": old_name,
            "new_name": dest.name,
            "new_lang": resolved_lang,
            "tracks": detect_lesson_subtitle_tracks(lrow, course_dir=course_dir),
        }

    # Handle case-only or existing target conflict safely
    same_ci = str(fpath).casefold() == str(dest).casefold()
    if os.path.exists(win_long_path(dest)) and not same_ci:
        if not overwrite:
            raise ValueError(
                f"Já existe uma legenda com o nome '{dest.name}'. Ative 'Sobrescrever se já existir' ou exclua o arquivo duplicado antes."
            )
        os.unlink(win_long_path(dest))

    os.replace(win_long_path(fpath), win_long_path(dest))

    # Resync DB transcript with best matching track after retag
    if vp and os.path.isfile(win_long_path(vp)):
        best = find_matching_transcript(vp, root=course_dir)
        if best and os.path.isfile(win_long_path(best)):
            try:
                with open(win_long_path(best), "rb") as stream:
                    connection.execute("UPDATE lessons SET transcript=? WHERE id=?", (read_transcript(stream), lesson_id))
            except (OSError, ValueError):
                pass

    if media_dir:
        write_course_manifest(connection, lrow["course"], media_dir=media_dir)

    l_fresh = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    return {
        "renamed": True,
        "old_name": old_name,
        "new_name": dest.name,
        "new_path": str(dest),
        "new_lang": resolved_lang,
        "tracks": detect_lesson_subtitle_tracks(l_fresh, course_dir=course_dir),
    }


def retag_subtitles_bulk(
    connection,
    *,
    lesson_ids: list[int] | None = None,
    course_id: int | None = None,
    from_lang: str = "all",
    to_lang: str = "auto",
    overwrite: bool = False,
    media_dir: Path | None = None,
) -> dict:
    """Bulk-rename subtitle language tags in place (Acervo or external source folders)."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    if lesson_ids:
        placeholders = ",".join("?" for _ in lesson_ids)
        rows = connection.execute(
            f"SELECT * FROM lessons WHERE id IN ({placeholders})",
            tuple(int(i) for i in lesson_ids),
        ).fetchall()
    elif course_id is not None:
        rows = connection.execute(
            "SELECT * FROM lessons WHERE course=?",
            (int(course_id),),
        ).fetchall()
    else:
        raise ValueError("Informe aulas ou curso para alterar a sigla das legendas.")

    norm_from = _normalize_lang_code(from_lang) if from_lang else "all"
    norm_to = _normalize_lang_code(to_lang) if to_lang else "auto"
    if norm_to == "all":
        norm_to = "auto"

    course_dirs: dict[int, Path | None] = {}
    affected_courses: set[int] = set()
    renamed: list[dict] = []
    conflicts: list[str] = []
    skipped = 0

    for lrow in rows:
        cid = int(lrow["course"])
        if cid not in course_dirs:
            course_dirs[cid] = infer_course_source_folder(connection, cid, media_dir) if media_dir else None
        cdir = course_dirs[cid]
        vpath_str = (lrow["video"] or "").strip()
        vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
        tracks = [t for t in detect_lesson_subtitle_tracks(lrow, course_dir=cdir) if t["ext"] in {".srt", ".vtt"}]
        lesson_changed = False

        for tr in tracks:
            tr_lang = _normalize_lang_code(tr.get("lang") or "")
            if tr_lang == "auto":
                tr_lang = ""
            if norm_from not in {"", "all", "auto"} and tr_lang != norm_from:
                skipped += 1
                continue
            fpath = Path(tr["path"])
            if not os.path.isfile(win_long_path(fpath)):
                skipped += 1
                continue

            # For explicit 'to_lang', use it; for 'auto', inspect file content directly!
            if norm_to == "auto":
                target_lg = _detect_lang_from_subtitle_file(fpath)
                if not target_lg:
                    skipped += 1
                    continue
            else:
                target_lg = norm_to

            dest = _resolve_retag_target_path(fpath, vp.stem if vp else "", target_lg)
            if norm_path_key(fpath) == norm_path_key(dest):
                skipped += 1
                continue

            same_ci = str(fpath).casefold() == str(dest).casefold()
            if os.path.exists(win_long_path(dest)) and not same_ci:
                if not overwrite:
                    conflicts.append(f"{fpath.name} -> {dest.name} (já existe)")
                    skipped += 1
                    continue
                os.unlink(win_long_path(dest))

            os.replace(win_long_path(fpath), win_long_path(dest))
            renamed.append({"lesson_id": lrow["id"], "old_name": fpath.name, "new_name": dest.name, "new_lang": target_lg})
            lesson_changed = True

        if lesson_changed:
            if vp and os.path.isfile(win_long_path(vp)):
                best = find_matching_transcript(vp, root=cdir)
                if best and os.path.isfile(win_long_path(best)):
                    try:
                        with open(win_long_path(best), "rb") as stream:
                            connection.execute(
                                "UPDATE lessons SET transcript=? WHERE id=?",
                                (read_transcript(stream), lrow["id"]),
                            )
                    except (OSError, ValueError):
                        pass
            affected_courses.add(cid)

    if media_dir:
        for cid in affected_courses:
            write_course_manifest(connection, cid, media_dir=media_dir)

    return {
        "renamed_count": len(renamed),
        "renamed": renamed[:50],
        "skipped_count": skipped,
        "conflicts": conflicts[:20],
        "affected_lessons": len({r["lesson_id"] for r in renamed}),
    }


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------


def _format_google_cloud_error(status_code: int, err_body: str) -> str:
    msg = err_body[:300]
    try:
        parsed = json.loads(err_body)
        err_obj = parsed.get("error") or {}
        if isinstance(err_obj, dict) and err_obj.get("message"):
            msg = str(err_obj["message"])
    except (ValueError, TypeError):
        pass
    if status_code == 400 and "api key" in msg.lower():
        return f"Chave da Google Cloud Translation API inválida (HTTP 400): {msg}"
    if status_code == 403:
        return f"Google Cloud Translation recusou a requisição (HTTP 403 — verifique se a API e o faturamento estão ativos): {msg}"
    if status_code == 429:
        return f"Limite de cota da Google Cloud Translation API atingido (HTTP 429): {msg}"
    return f"Google Cloud Translation HTTP {status_code}: {msg}"


def _translate_batch_google_official(
    texts: list[str], source_lang: str, target_lang: str, api_key: str
) -> list[str]:
    clean_key = (api_key or "").strip()
    if not clean_key:
        raise ValueError("Configure a chave GOOGLE_TRANSLATE_API_KEY antes de usar a API Oficial.")
    tgt = _normalize_lang_code(target_lang, for_google=True)
    src = _normalize_lang_code(source_lang, for_google=True)
    out: list[str] = []
    url = f"https://translation.googleapis.com/language/translate/v2?key={quote(clean_key, safe='')}"

    idx = 0
    while idx < len(texts):
        chunk: list[str] = []
        char_acc = 0
        while idx < len(texts) and len(chunk) < 50:
            tlen = len(texts[idx])
            if chunk and char_acc + tlen > 12000:
                break
            chunk.append(texts[idx])
            char_acc += tlen
            idx += 1

        payload: dict = {"q": chunk, "target": tgt, "format": "text"}
        if src and src != "auto":
            payload["source"] = src
        req = Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        last_exc: Exception | None = None
        body = None
        for attempt in range(3):
            try:
                with urlopen(req, timeout=45) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                break
            except HTTPError as exc:
                err_body = exc.read().decode("utf-8", errors="replace")
                if exc.code in {429, 500, 502, 503, 504} and attempt < 2:
                    time.sleep(1.5 * (attempt + 1))
                    last_exc = RuntimeError(_format_google_cloud_error(exc.code, err_body))
                    continue
                raise RuntimeError(_format_google_cloud_error(exc.code, err_body)) from exc
            except (URLError, TimeoutError, OSError) as exc:
                last_exc = RuntimeError(f"Falha de rede no Google Cloud Translation: {exc}")
                if attempt < 2:
                    time.sleep(1.2 * (attempt + 1))
                    continue
                raise last_exc from exc
        if body is None:
            raise last_exc or RuntimeError("Falha desconhecida no Google Cloud Translation.")

        translations = (body.get("data") or {}).get("translations") or []
        if len(translations) != len(chunk):
            raise RuntimeError("Resposta incompleta da API do Google Cloud Translation.")
        out.extend(html.unescape(str(item.get("translatedText") or "")) for item in translations)
    return out


def _google_translate_single_endpoint(
    payload_text: str,
    src: str,
    tgt: str,
    *,
    client: str = "gtx",
    timeout: int = 25,
) -> str:
    """Call Google Translate translate_a/single POST endpoint (same reliable API used by py-googletrans / browser extensions)."""
    query = urlencode({"client": client, "sl": src or "auto", "tl": tgt, "dt": "t"})
    url = f"https://translate.googleapis.com/translate_a/single?{query}"
    body_bytes = urlencode({"q": payload_text}).encode("utf-8")
    req = Request(
        url,
        data=body_bytes,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
            "Accept": "application/json, text/plain, */*",
        },
        method="POST",
    )
    with urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
    parsed = json.loads(raw)
    if not isinstance(parsed, list) or not parsed or not isinstance(parsed[0], list):
        raise RuntimeError("Resposta inesperada do Google Translate.")
    segments = [str(seg[0]) for seg in parsed[0] if isinstance(seg, list) and seg and seg[0] is not None]
    return html.unescape("".join(segments))


def _translate_text_free_multi_engine(
    payload_text: str,
    src: str,
    tgt: str,
    cancel_check: Callable[[], bool] | None = None,
) -> str:
    """Resilient free translation waterfall: Google GTX -> Google dict-chrome-ex -> deep-translator Google -> MyMemory."""
    errors: list[str] = []

    # 1 & 2. Official web-extension Google Translate JSON endpoints (fast, reliable, no HTML scraping)
    for client in ("gtx", "dict-chrome-ex"):
        for attempt in range(3):
            if cancel_check and cancel_check():
                raise InterruptedError("Tradução cancelada pelo administrador.")
            try:
                res = _google_translate_single_endpoint(payload_text, src, tgt, client=client)
                if res.strip():
                    return res
            except InterruptedError:
                raise
            except HTTPError as exc:
                errors.append(f"{client}: HTTP {exc.code}")
                if exc.code in {429, 500, 502, 503, 504} and attempt < 2:
                    time.sleep(1.2 * (attempt + 1))
                    continue
                break
            except Exception as exc:
                errors.append(f"{client}: {exc}")
                if attempt < 2:
                    time.sleep(0.8 * (attempt + 1))
                    continue
                break

    # 3. Fallback: deep-translator GoogleTranslator
    if cancel_check and cancel_check():
        raise InterruptedError("Tradução cancelada pelo administrador.")
    try:
        from deep_translator import GoogleTranslator
        gt_out = GoogleTranslator(source=src or "auto", target=tgt).translate(payload_text)
        if gt_out and str(gt_out).strip():
            return html.unescape(str(gt_out))
    except Exception as exc:
        errors.append(f"deep-translator: {exc}")

    # 4. Fallback: MyMemory (free API when Google blocks IP)
    if cancel_check and cancel_check():
        raise InterruptedError("Tradução cancelada pelo administrador.")
    if src and src != "auto" and len(payload_text) <= 450:
        try:
            from deep_translator import MyMemoryTranslator
            mm_out = MyMemoryTranslator(source=src, target=tgt).translate(payload_text)
            if mm_out and str(mm_out).strip():
                return html.unescape(str(mm_out))
        except Exception as exc:
            errors.append(f"MyMemory: {exc}")

    raise RuntimeError(
        f"Google Tradutor falhou em todos os motores gratuitos ({'; '.join(errors[-3:])})."
    )


def _translate_batch_google_free(
    texts: list[str],
    source_lang: str,
    target_lang: str,
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> list[str]:
    src = _normalize_lang_code(source_lang, for_google=True)
    if not src or src == "auto":
        detected = detect_text_language(texts)
        if detected:
            src = _normalize_lang_code(detected, for_google=True)
    tgt = _normalize_lang_code(target_lang, for_google=True)

    results = [""] * len(texts)
    # Chunk up to ~3800 chars or 25 cues per POST request (much faster and avoids rate limits)
    idx = 0
    total = max(1, len(texts))
    while idx < len(texts):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        batch_indices: list[int] = []
        char_acc = 0
        while idx < len(texts) and len(batch_indices) < 25:
            tlen = len(texts[idx]) + len(_DELIM_MARKER) + 2
            if batch_indices and char_acc + tlen > 3800:
                break
            batch_indices.append(idx)
            char_acc += tlen
            idx += 1

        chunk_texts = [texts[i] for i in batch_indices]
        joined = f"\n{_DELIM_MARKER}\n".join(chunk_texts)
        translated_parts: list[str] | None = None
        try:
            raw_joined = _translate_text_free_multi_engine(
                joined, src or "auto", tgt, cancel_check=cancel_check
            )
            parts = [p.strip() for p in _DELIM_SPLIT_RE.split(raw_joined)]
            if len(parts) == len(chunk_texts):
                translated_parts = parts
        except InterruptedError:
            raise
        except Exception:
            translated_parts = None

        if translated_parts is None:
            # Fallback to single-cue translation for this small batch
            translated_parts = []
            for single in chunk_texts:
                translated_parts.append(
                    _translate_text_free_multi_engine(
                        single, src or "auto", tgt, cancel_check=cancel_check
                    )
                    or single
                )
                time.sleep(0.2)

        for pos, orig_idx in enumerate(batch_indices):
            results[orig_idx] = translated_parts[pos] or texts[orig_idx]

        if progress_cb:
            progress_cb(min(95.0, (idx / total) * 90.0))
        if idx < len(texts):
            time.sleep(0.25)

    return results


def test_translation_provider(
    provider: str,
    *,
    source_lang: str = "en",
    target_lang: str = "pt",
    google_api_key: str = "",
) -> dict:
    """Run a quick live translation smoke test for the selected provider."""
    sample = "Hello world, welcome to this lesson!"
    if source_lang == "pt" and target_lang != "pt":
        sample = "Olá mundo, bem-vindo a esta aula!"
    try:
        if provider == "google_official":
            out = _translate_batch_google_official([sample], source_lang, target_lang, google_api_key)[0]
        elif provider == "google_free":
            out = _translate_batch_google_free([sample], source_lang, target_lang)[0]
        elif provider == "argos_offline":
            out = _translate_batch_argos_offline([sample], source_lang, target_lang)[0]
        else:
            return {"ok": False, "provider": provider, "error": f"Provedor inválido: {provider}"}
        return {
            "ok": True,
            "provider": provider,
            "source_lang": source_lang,
            "target_lang": target_lang,
            "sample_in": sample,
            "sample_out": out,
            "error": "",
        }
    except Exception as exc:
        return {
            "ok": False,
            "provider": provider,
            "source_lang": source_lang,
            "target_lang": target_lang,
            "sample_in": sample,
            "sample_out": "",
            "error": str(exc),
        }


def _ensure_argos_loaded():
    try:
        import argostranslate.package
        import argostranslate.translate
        return argostranslate.package, argostranslate.translate
    except ImportError as exc:
        raise RuntimeError(
            "Biblioteca 'argostranslate' não instalada. Execute pip install -r requirements.txt."
        ) from exc


def list_argos_installed_packages() -> list[dict]:
    pkg_mod, _tr_mod = _ensure_argos_loaded()
    installed = pkg_mod.get_installed_packages()
    return [
        {
            "from_code": p.from_code,
            "from_name": p.from_name,
            "to_code": p.to_code,
            "to_name": p.to_name,
            "version": str(getattr(p, "package_version", "") or ""),
        }
        for p in installed
    ]


def list_argos_available_packages(refresh: bool = False) -> list[dict]:
    pkg_mod, _tr_mod = _ensure_argos_loaded()
    if refresh:
        pkg_mod.update_package_index()
    available = pkg_mod.get_available_packages()
    if not available and not refresh:
        pkg_mod.update_package_index()
        available = pkg_mod.get_available_packages()

    installed_pairs = {(p.from_code, p.to_code) for p in pkg_mod.get_installed_packages()}
    return [
        {
            "from_code": p.from_code,
            "from_name": p.from_name,
            "to_code": p.to_code,
            "to_name": p.to_name,
            "installed": (p.from_code, p.to_code) in installed_pairs,
        }
        for p in available
    ]


def install_argos_package(from_code: str, to_code: str) -> dict:
    pkg_mod, _tr_mod = _ensure_argos_loaded()
    src = _normalize_lang_code(from_code)
    tgt = _normalize_lang_code(to_code)
    pkg_mod.update_package_index()
    available = pkg_mod.get_available_packages()
    match = next((p for p in available if p.from_code == src and p.to_code == tgt), None)
    if not match:
        raise ValueError(f"Pacote Argos Translate '{src} -> {tgt}' não encontrado no índice oficial.")
    download_path = match.download()
    pkg_mod.install_from_path(download_path)
    return {
        "from_code": match.from_code,
        "from_name": match.from_name,
        "to_code": match.to_code,
        "to_name": match.to_name,
        "installed": True,
    }


def _translate_batch_argos_offline(
    texts: list[str],
    source_lang: str,
    target_lang: str,
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> list[str]:
    _pkg_mod, tr_mod = _ensure_argos_loaded()
    src = _normalize_lang_code(source_lang)
    tgt = _normalize_lang_code(target_lang)
    detected_txt = detect_text_language(texts)
    if not src or src == "auto":
        src = detected_txt
    elif src == tgt and detected_txt and detected_txt != tgt:
        src = detected_txt

    if not src or src == "auto":
        raise ValueError(
            "Não foi possível detectar o idioma de origem da legenda automaticamente para usar o Argos Offline. Selecione o idioma de Origem manualmente (ex: PT)."
        )
    if not tgt or tgt == "auto":
        raise ValueError("Selecione um idioma de destino válido para traduzir.")
    if src == tgt:
        return list(texts)

    installed_langs = tr_mod.get_installed_languages()
    from_lang = next((l for l in installed_langs if l.code == src), None)
    to_lang = next((l for l in installed_langs if l.code == tgt), None)
    if not from_lang or not to_lang:
        raise ValueError(
            f"Pacote offline Argos '{src} -> {tgt}' não está instalado. Instale-o no Gerenciador de Pacotes Argos ou use Google (Gratuito)."
        )
    translation = from_lang.get_translation(to_lang)
    if not translation:
        raise ValueError(
            f"Não há rota de tradução offline instalada de '{src}' para '{tgt}' no Argos Translate. Instale o pacote '{src} -> {tgt}'."
        )

    out: list[str] = []
    total = max(1, len(texts))
    for i, item in enumerate(texts, 1):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução offline cancelada pelo administrador.")
        out.append(str(translation.translate(item) or item))
        if progress_cb and (i % 10 == 0 or i == total):
            progress_cb(min(95.0, (i / total) * 90.0))
    return out


def translate_srt_content(
    raw_srt: str,
    *,
    source_lang: str = "en",
    target_lang: str = "pt",
    provider: str = "argos_offline",
    google_api_key: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> tuple[str, int]:
    """Translate SRT cues preserving indices, timestamps, and block structure."""
    blocks = parse_srt_blocks(raw_srt)
    if not blocks:
        raise ValueError("Nenhuma legenda com timestamps válidos (.srt/.vtt) encontrada para traduzir.")

    cue_texts = [b["text"] for b in blocks]
    eff_source = _normalize_lang_code(source_lang)
    detected_src = detect_text_language(cue_texts)
    if (not eff_source or eff_source == "auto") and detected_src:
        eff_source = detected_src

    if provider == "google_official":
        translated = _translate_batch_google_official(cue_texts, eff_source, target_lang, google_api_key)
    elif provider == "google_free":
        translated = _translate_batch_google_free(
            cue_texts, eff_source, target_lang, cancel_check=cancel_check, progress_cb=progress_cb
        )
    elif provider == "argos_offline":
        translated = _translate_batch_argos_offline(
            cue_texts, eff_source, target_lang, cancel_check=cancel_check, progress_cb=progress_cb
        )
    else:
        raise ValueError(f"Provedor de tradução inválido: {provider}")

    tgt_base = _normalize_lang_code(target_lang)
    if detected_src and tgt_base and detected_src != tgt_base:
        substantial = [(cue_texts[i], translated[i]) for i in range(len(cue_texts)) if len(cue_texts[i].strip()) >= 12]
        if len(substantial) >= 2:
            unchanged = sum(1 for a, b in substantial if a.strip() == (b or "").strip())
            detected_out = detect_text_language(translated)
            if unchanged / len(substantial) >= 0.85 and detected_out == detected_src:
                raise RuntimeError(
                    f"A tradução para '{tgt_base.upper()}' manteve o texto original em '{detected_src.upper()}' sem traduzir (motor: {provider})."
                )

    out_blocks = [
        {"index": b["index"], "timing": b["timing"], "text": translated[i]}
        for i, b in enumerate(blocks)
    ]
    if progress_cb:
        progress_cb(100.0)
    return render_srt_blocks(out_blocks), len(out_blocks)


def translate_lesson_srt(
    lesson_row,
    *,
    course_dir: Path | None = None,
    source_file: str = "",
    source_lang: str = "auto",
    target_lang: str = "pt",
    provider: str = "argos_offline",
    google_api_key: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> dict:
    """Read source SRT (from disk or DB transcript), translate it, and save '<stem>.<target_lang>.srt'."""
    vpath_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    raw_target = re.sub(r"[^a-zA-Z0-9_-]", "", str(target_lang or "pt").strip().lower()) or "pt"
    clean_target = _normalize_lang_code(raw_target)
    if not clean_target or clean_target == "auto":
        clean_target = "pt"

    chosen_src_path: Path | None = None
    raw_content = ""

    if source_file and os.path.isfile(win_long_path(source_file)):
        chosen_src_path = Path(os.path.abspath(strip_win_long_prefix(source_file)))
    elif vp and os.path.isfile(win_long_path(vp)):
        tracks = detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir)
        clean_src_req = _normalize_lang_code(source_lang)
        timed = [t for t in tracks if t["ext"] in {".srt", ".vtt"}]
        preferred = []
        if clean_src_req and clean_src_req != "auto":
            preferred = [t for t in timed if t["lang"] == clean_src_req]
        if not preferred:
            # Prefer a track whose language differs from target_lang (prioritize known non-target language over unknown '')
            non_target = [t for t in timed if t["lang"] != clean_target.lower()]
            non_target.sort(key=lambda t: (0 if t["lang"] else 1, t["name"].casefold()))
            preferred = non_target or timed
        if preferred:
            chosen_src_path = Path(preferred[0]["path"])

    if chosen_src_path and os.path.isfile(win_long_path(chosen_src_path)):
        with open(win_long_path(chosen_src_path), "r", encoding="utf-8-sig", errors="replace") as fh:
            raw_content = fh.read()
        if (not source_lang or source_lang == "auto") and vp:
            inferred = _infer_lang_from_filename(chosen_src_path, vp.stem)
            if inferred:
                source_lang = inferred
    elif (lesson_row["transcript"] or "").strip():
        raw_content = lesson_row["transcript"]

    if not raw_content.strip():
        raise ValueError("Esta aula não possui legenda/transcrição de origem para traduzir.")

    if not source_lang or source_lang == "auto":
        detected = detect_text_language(raw_content)
        if detected:
            source_lang = detected

    translated_srt, cues_count = translate_srt_content(
        raw_content,
        source_lang=source_lang or "auto",
        target_lang=clean_target,
        provider=provider,
        google_api_key=google_api_key,
        cancel_check=cancel_check,
        progress_cb=progress_cb,
    )

    out_path_str = ""
    if vp and os.path.isdir(win_long_path(vp.parent)):
        out_path = vp.with_name(f"{vp.stem}.{clean_target}.srt")
        with open(win_long_path(out_path), "w", encoding="utf-8") as fh:
            fh.write(translated_srt)
        out_path_str = str(out_path)
    elif course_dir and os.path.isdir(win_long_path(course_dir)):
        safe_title = re.sub(r'[<>:"/\\|?*]', "_", lesson_row["title"] or f"aula-{lesson_row['id']}").strip(". ")
        out_path = course_dir / f"{safe_title}.{clean_target}.srt"
        with open(win_long_path(out_path), "w", encoding="utf-8") as fh:
            fh.write(translated_srt)
        out_path_str = str(out_path)

    return {
        "srt_path": out_path_str,
        "target_lang": clean_target,
        "provider": provider,
        "content": translated_srt,
        "cues_count": cues_count,
        "detail": f"Traduzida ({source_lang or 'auto'} -> {clean_target}) via {provider} ({cues_count} legendas)",
    }
