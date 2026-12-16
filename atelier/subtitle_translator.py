"""Hybrid SRT subtitle translator: Argos Translate (offline), deep-translator (Google free), and Google Cloud API."""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import quote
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
_DELIM_MARKER = "[[[ATELIE_SPLIT_9821]]]"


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
        return "auto" if for_google else "en"
    base = c.split("-")[0]
    if for_google and c in {"zh", "zh-cn", "zh-hans"}:
        return "zh-CN"
    if for_google and c in {"zh-tw", "zh-hant"}:
        return "zh-TW"
    return base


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
                hint = fstem[len(pref) :].strip("._- ")
                if hint in alias_map:
                    return alias_map[hint]
                return hint.split("-")[0].split("_")[0][:8]
    parent_cf = file_path.parent.name.casefold().strip()
    if parent_cf in alias_map:
        return alias_map[parent_cf]
    return ""


LANG_DISPLAY_NAMES = {
    "pt": "Português",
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
    """Discover all subtitle files (.srt/.vtt/.txt) on disk for a lesson."""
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
            return [
                {
                    "id": "default",
                    "name": "legendas.vtt",
                    "lang": "pt",
                    "label": "Legendas",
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

    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", (lang_hint or "").strip().lower()).split("-")[0][:8]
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


# ---------------------------------------------------------------------------
# Providers
# ---------------------------------------------------------------------------


def _translate_batch_google_official(
    texts: list[str], source_lang: str, target_lang: str, api_key: str
) -> list[str]:
    if not api_key.strip():
        raise ValueError("Configure a chave GOOGLE_TRANSLATE_API_KEY antes de usar a API Oficial.")
    tgt = _normalize_lang_code(target_lang, for_google=True)
    src = _normalize_lang_code(source_lang, for_google=True)
    out: list[str] = []
    url = f"https://translation.googleapis.com/language/translate/v2?key={api_key.strip()}"

    for start in range(0, len(texts), 50):
        chunk = texts[start : start + 50]
        payload: dict = {"q": chunk, "target": tgt, "format": "text"}
        if src and src != "auto":
            payload["source"] = src
        req = Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        try:
            with urlopen(req, timeout=45) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Google Cloud Translation HTTP {exc.code}: {err_body[:300]}") from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise RuntimeError(f"Falha de rede no Google Cloud Translation: {exc}") from exc

        translations = (body.get("data") or {}).get("translations") or []
        if len(translations) != len(chunk):
            raise RuntimeError("Resposta incompleta da API do Google Cloud Translation.")
        out.extend(str(item.get("translatedText") or "") for item in translations)
    return out


def _translate_batch_google_free(
    texts: list[str],
    source_lang: str,
    target_lang: str,
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> list[str]:
    try:
        from deep_translator import GoogleTranslator
    except ImportError as exc:
        raise RuntimeError(
            "Biblioteca 'deep-translator' não instalada. Execute pip install -r requirements.txt."
        ) from exc

    src = _normalize_lang_code(source_lang, for_google=True)
    tgt = _normalize_lang_code(target_lang, for_google=True)
    translator = GoogleTranslator(source=src or "auto", target=tgt)

    results = [""] * len(texts)
    # Chunk up to ~2800 chars or 20 cues per request with safe rate-limit delay
    idx = 0
    total = max(1, len(texts))
    while idx < len(texts):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        batch_indices: list[int] = []
        char_acc = 0
        while idx < len(texts) and len(batch_indices) < 20:
            tlen = len(texts[idx]) + len(_DELIM_MARKER) + 4
            if batch_indices and char_acc + tlen > 2800:
                break
            batch_indices.append(idx)
            char_acc += tlen
            idx += 1

        chunk_texts = [texts[i] for i in batch_indices]
        joined = f"\n{_DELIM_MARKER}\n".join(chunk_texts)
        translated_parts: list[str] | None = None
        try:
            raw_joined = translator.translate(joined) or ""
            parts = [p.strip() for p in re.split(r"\[\[\[ATELIE_SPLIT_9821\]\]\]", raw_joined)]
            if len(parts) == len(chunk_texts):
                translated_parts = parts
        except Exception:
            translated_parts = None

        if translated_parts is None:
            # Fallback to single-cue translation for this small batch
            translated_parts = []
            for single in chunk_texts:
                if cancel_check and cancel_check():
                    raise InterruptedError("Tradução cancelada pelo administrador.")
                translated_parts.append(str(translator.translate(single) or single))
                time.sleep(0.25)

        for pos, orig_idx in enumerate(batch_indices):
            results[orig_idx] = translated_parts[pos] or texts[orig_idx]

        if progress_cb:
            progress_cb(min(95.0, (idx / total) * 90.0))
        if idx < len(texts):
            time.sleep(0.35)

    return results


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
    if src == "auto":
        src = "en"
    if src == tgt:
        return list(texts)

    installed_langs = tr_mod.get_installed_languages()
    from_lang = next((l for l in installed_langs if l.code == src), None)
    to_lang = next((l for l in installed_langs if l.code == tgt), None)
    if not from_lang or not to_lang:
        raise ValueError(
            f"Pacote offline Argos '{src} -> {tgt}' não está instalado. Instale-o no Gerenciador de Pacotes Argos."
        )
    translation = from_lang.get_translation(to_lang)
    if not translation:
        raise ValueError(
            f"Não há rota de tradução offline instalada de '{src}' para '{tgt}' no Argos Translate."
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
    if provider == "google_official":
        translated = _translate_batch_google_official(cue_texts, source_lang, target_lang, google_api_key)
    elif provider == "google_free":
        translated = _translate_batch_google_free(
            cue_texts, source_lang, target_lang, cancel_check=cancel_check, progress_cb=progress_cb
        )
    elif provider == "argos_offline":
        translated = _translate_batch_argos_offline(
            cue_texts, source_lang, target_lang, cancel_check=cancel_check, progress_cb=progress_cb
        )
    else:
        raise ValueError(f"Provedor de tradução inválido: {provider}")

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
    clean_target = re.sub(r"[^a-zA-Z0-9_-]", "", str(target_lang or "pt").strip()) or "pt"

    chosen_src_path: Path | None = None
    raw_content = ""

    if source_file and os.path.isfile(win_long_path(source_file)):
        chosen_src_path = Path(os.path.abspath(strip_win_long_prefix(source_file)))
    elif vp and os.path.isfile(win_long_path(vp)):
        tracks = detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir)
        # Prefer .srt/.vtt not already in target_lang
        preferred = [t for t in tracks if t["ext"] in {".srt", ".vtt"} and t["lang"] != clean_target.lower()]
        if not preferred:
            preferred = [t for t in tracks if t["ext"] in {".srt", ".vtt"}]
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

    translated_srt, cues_count = translate_srt_content(
        raw_content,
        source_lang=source_lang or "en",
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
