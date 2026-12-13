"""Hybrid SRT subtitle translator: Argos Translate (offline), deep-translator (Google free), and Google Cloud API."""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fs_sync import strip_win_long_prefix, win_long_path
from uploads import find_all_matching_transcripts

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
    fstem = file_path.stem.casefold()
    vstem = video_stem.casefold()
    if fstem == vstem:
        return ""
    for sep in (".", "_", "-"):
        pref = f"{vstem}{sep}"
        if fstem.startswith(pref):
            hint = fstem[len(pref) :].strip("._- ")
            if hint in {"pt-br", "pt_br", "ptbr", "por", "br", "portuguese", "portugues"}:
                return "pt"
            if hint in {"en-us", "en_us", "eng", "english"}:
                return "en"
            return hint.split("-")[0].split("_")[0][:8]
    return ""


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
