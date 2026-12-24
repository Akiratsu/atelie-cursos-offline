"""Optimized subtitle engine: LonaRPG Google Translator, Argos Translate (PyTorch 2.6+ safe + MiniSBD), IDX metadata, and Acervo isolation."""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import threading
import time
from contextlib import contextmanager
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
    "uk": "Ucraniano (UK)",
}

# Google Translate language normalization map (ported from LonaRPG-Translate-main)
_GOOGLE_LANG_MAP = {
    "auto": "auto",
    "eng": "en",
    "en": "en",
    "en-us": "en",
    "en-gb": "en",
    "por": "pt",
    "pt": "pt",
    "pt-br": "pt",
    "pt-pt": "pt",
    "pb": "pt",
    "spa": "es",
    "es": "es",
    "es-es": "es",
    "es-la": "es",
    "fre": "fr",
    "fra": "fr",
    "fr": "fr",
    "ger": "de",
    "deu": "de",
    "de": "de",
    "ita": "it",
    "it": "it",
    "jpn": "ja",
    "jp": "ja",
    "ja": "ja",
    "kor": "ko",
    "kr": "ko",
    "ko": "ko",
    "cht": "zh-TW",
    "zh-tw": "zh-TW",
    "zh-hant": "zh-TW",
    "zt": "zh-TW",
    "chs": "zh-CN",
    "chi": "zh-CN",
    "zho": "zh-CN",
    "zh": "zh-CN",
    "zh-cn": "zh-CN",
    "zh-hans": "zh-CN",
    "rus": "ru",
    "ru": "ru",
    "ukr": "uk",
    "ukt": "uk",
    "uk": "uk",
}

# MyMemory requires BCP-47 region locales (fixes bare 'ko' unsupported errors!)
_MYMEMORY_LOCALE_MAP = {
    "pt": "pt-BR",
    "en": "en-US",
    "es": "es-ES",
    "fr": "fr-FR",
    "de": "de-DE",
    "it": "it-IT",
    "ja": "ja-JP",
    "ko": "ko-KR",
    "zh": "zh-CN",
    "zh-cn": "zh-CN",
    "zh-tw": "zh-TW",
    "ru": "ru-RU",
    "uk": "uk-UA",
}

_ARGOS_LANG_ALIASES = {
    "pb": "pt",
    "zt": "zh",
    "zh-tw": "zh",
    "zh-cn": "zh",
    "zh-hant": "zh",
    "zh-hans": "zh",
    "por": "pt",
    "eng": "en",
    "spa": "es",
    "fre": "fr",
    "fra": "fr",
    "ger": "de",
    "deu": "de",
    "ita": "it",
    "jpn": "ja",
    "jp": "ja",
    "kor": "ko",
    "kr": "ko",
    "rus": "ru",
    "ukr": "uk",
}

_GOOGLE_BATCH_SIZE = 35
_GOOGLE_MAX_BATCH_CHARS = 4200
_GOOGLE_BATCH_PAUSE = 0.6
_GOOGLE_MAX_RETRIES = 3

_TIMING_RE = re.compile(
    r"^\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{1,3})(.*)$"
)
_INLINE_TAG_RE = re.compile(r"(\{\\[^}]+\}|</?(?:i|b|u|s|font|c|v|lang)(?:\s+[^>]*)?>)", re.IGNORECASE)
_DELIM_MARKER = "<<<9821>>>"
_DELIM_SPLIT_RE = re.compile(r"<\s*<\s*<\s*9\s*8\s*2\s*1\s*>\s*>\s*>")

# OpenAI GPT & DeepSeek chat-completions presets (ported from LonaRPG-Translate-main)
OPENAI_BASE_URL = "https://api.openai.com/v1/chat/completions"
DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1/chat/completions"

OPENAI_MODELS = [
    {"id": "gpt-4o-mini", "label": "GPT-4o mini (Padrão · Rápido e barato)"},
    {"id": "gpt-4o", "label": "GPT-4o (Máxima precisão)"},
    {"id": "gpt-4.1-mini", "label": "GPT-4.1 mini"},
    {"id": "gpt-4.1", "label": "GPT-4.1"},
    {"id": "gpt-4-turbo", "label": "GPT-4 Turbo"},
]

DEEPSEEK_MODELS = [
    {"id": "deepseek-chat", "label": "DeepSeek Chat (Padrão · Rápido e barato)"},
    {"id": "deepseek-reasoner", "label": "DeepSeek Reasoner (Mais preciso)"},
]

_LLM_LANG_NAMES = {
    "auto": "idioma original (detecte automaticamente)",
    "pt": "Português Brasileiro (PT-BR)",
    "en": "Inglês",
    "es": "Espanhol",
    "fr": "Francês",
    "de": "Alemão",
    "it": "Italiano",
    "ja": "Japonês",
    "ko": "Coreano",
    "zh": "Chinês Simplificado",
    "zh-cn": "Chinês Simplificado",
    "zh-tw": "Chinês Tradicional",
    "ru": "Russo",
    "uk": "Ucraniano",
}

_LLM_BATCH_SIZE = 20
_LLM_MAX_BATCH_CHARS = 4500
_LLM_MAX_RETRIES = 3

_ARGOS_LOCK = threading.RLock()
_MYMEMORY_SUPPORTED_CACHE: set[str] | None = None

_LANG_STOPWORDS: dict[str, set[str]] = {
    "pt": {
        "não", "nao", "você", "voce", "vocês", "voces", "para", "com", "uma", "como", "mais",
        "isso", "está", "esta", "estão", "estao", "tudo", "aqui", "então", "entao", "porque",
        "também", "tambem", "fazer", "pode", "vamos", "nosso", "nossa", "aula", "sobre",
        "muito", "agora", "já", "são", "sao", "ser", "tem", "meu", "sua", "seu", "pelo",
        "pela", "dos", "das", "aos", "nas", "nos", "essa", "esse", "isto", "olá", "ola",
        "bem", "vindo", "hoje", "entender", "entendendo", "quando", "entre",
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

_LANG_ALIAS_MAP = {
    "pt-br": "pt", "pt_br": "pt", "ptbr": "pt", "por": "pt", "br": "pt",
    "portuguese": "pt", "portugues": "pt", "português": "pt", "pb": "pt",
    "en-us": "en", "en_us": "en", "en-gb": "en", "eng": "en",
    "english": "en", "ingles": "en", "inglês": "en",
    "es-es": "es", "es-la": "es", "spa": "es",
    "spanish": "es", "espanhol": "es", "espanol": "es", "español": "es",
    "fr": "fr", "fre": "fr", "fra": "fr",
    "french": "fr", "frances": "fr", "francês": "fr",
    "de": "de", "ger": "de", "deu": "de",
    "german": "de", "alemao": "de", "alemão": "de",
    "it": "it", "ita": "it", "italian": "it", "italiano": "it",
    "ja": "ja", "jpn": "ja", "jp": "ja",
    "japanese": "ja", "japones": "ja", "japonês": "ja",
    "ko": "ko", "kor": "ko", "kr": "ko", "korean": "ko", "coreano": "ko",
    "zh": "zh", "zho": "zh", "chi": "zh", "cht": "zh", "chs": "zh", "zt": "zh",
    "chinese": "zh", "chines": "zh", "chinês": "zh",
    "ru": "ru", "rus": "ru", "russian": "ru", "russo": "ru",
    "uk": "uk", "ukr": "uk", "ukt": "uk", "ukrainian": "uk", "ucraniano": "uk",
}


# ---------------------------------------------------------------------------
# SRT / VTT parsing & Tag Shield (inspired by LonaRPG-Translate-main shield_v5)
# ---------------------------------------------------------------------------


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

        idx_line = (
            lines[timing_pos - 1].strip()
            if timing_pos > 0 and lines[timing_pos - 1].strip().isdigit()
            else str(auto_idx)
        )
        raw_timing = lines[timing_pos].strip()
        m = _TIMING_RE.match(raw_timing)
        if not m:
            continue
        h1, m1, s1, ms1, h2, m2, s2, ms2, tail = m.groups()
        if "," in raw_timing and h1 is not None and h2 is not None:
            timing_line = raw_timing
        else:
            timing_line = (
                f"{_norm_srt_stamp(h1, m1, s1, ms1)} --> "
                f"{_norm_srt_stamp(h2, m2, s2, ms2)}{tail or ''}"
            ).strip()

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


def _split_inline_tags(text: str) -> list[tuple[bool, str]]:
    """Segment subtitle cue into (is_tag, chunk) parts — true LonaRPG shield_v5 separation.

    Inline tags like ``<i>``, ``</i>``, ``{\\an8}`` never enter the translation model, so they
    cannot be dropped, translated, or corrupted by Argos/Google tokenizers.
    """
    parts: list[tuple[bool, str]] = []
    pos = 0
    for m in _INLINE_TAG_RE.finditer(text):
        if m.start() > pos:
            parts.append((False, text[pos : m.start()]))
        parts.append((True, m.group(0)))
        pos = m.end()
    if pos < len(text):
        parts.append((False, text[pos:]))
    return parts or [(False, text)]


def _shield_inline_tags(text: str) -> tuple[str, list[tuple[str, str]]]:
    """Replace SRT/ASS inline formatting tags with stable placeholders before translation."""
    tags: list[tuple[str, str]] = []

    def _repl(match: re.Match) -> str:
        idx = len(tags)
        token = f"[[T{idx}]]"
        tags.append((token, match.group(0)))
        return token

    return _INLINE_TAG_RE.sub(_repl, text), tags


def _restore_inline_tags(text: str, tags: list[tuple[str, str]]) -> str:
    """Restore shielded SRT/ASS formatting tags even if a translator drops/spaces brackets."""
    out = text
    for idx, (token, original) in enumerate(tags):
        if token in out:
            out = out.replace(token, original)
        else:
            fuzzy = re.compile(rf"\[{{1,2}}\s*T\s*{idx}\s*\]]{{1,2}}", re.IGNORECASE)
            out = fuzzy.sub(lambda _m, orig=original: orig, out)
    return out


# ---------------------------------------------------------------------------
# Language Normalization & Detection
# ---------------------------------------------------------------------------


def _normalize_lang_code(code: str, for_google: bool = False) -> str:
    c = str(code or "").strip().lower().replace("_", "-")
    if not c or c == "auto":
        return "auto"
    if for_google:
        return _GOOGLE_LANG_MAP.get(c, _GOOGLE_LANG_MAP.get(c.split("-")[0], c.split("-")[0]))
    if c in _LANG_ALIAS_MAP:
        return _LANG_ALIAS_MAP[c]
    base = c.split("-")[0]
    return _LANG_ALIAS_MAP.get(base, base)


def _normalize_lang_for_argos(code: str) -> str:
    c = str(code or "").strip().lower().replace("_", "-")
    if not c or c == "auto":
        return "auto"
    if c in _ARGOS_LANG_ALIASES:
        return _ARGOS_LANG_ALIASES[c]
    base = c.split("-")[0]
    return _ARGOS_LANG_ALIASES.get(base, base)


def detect_text_language(texts_or_raw: str | list[str]) -> str:
    """Lightweight offline language detector for subtitle cues."""
    if isinstance(texts_or_raw, str):
        sample = " ".join(b["text"] for b in parse_srt_blocks(texts_or_raw)[:40]) or texts_or_raw[:4000]
    else:
        sample = " ".join(texts_or_raw[:40])[:4000]
    sample = sample.strip()
    if not sample:
        return ""

    if re.search(r"[\u3040-\u30ff]", sample):
        return "ja"
    if re.search(r"[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]", sample):
        return "ko"
    if re.search(r"[\u0400-\u04ff]", sample):
        return "ru"
    if re.search(r"[\u4e00-\u9fff]", sample):
        return "zh"

    low = sample.lower()
    scores: dict[str, int] = {k: 0 for k in _LANG_STOPWORDS}

    scores["pt"] += 3 * len(re.findall(r"[ãõç]", low))
    scores["pt"] += len(re.findall(r"[êâô]", low))
    scores["es"] += 4 * len(re.findall(r"[ñ¿¡]", low))
    scores["de"] += 4 * len(re.findall(r"[ßäöü]", low))
    scores["fr"] += 2 * len(re.findall(r"[àâçèéêëîïôùûüÿœæ]", low))

    for tok in re.findall(r"[a-zà-öø-ÿ']+", low):
        clean = tok.strip("'")
        if len(clean) < 2:
            continue
        for lang, sw in _LANG_STOPWORDS.items():
            if clean in sw:
                scores[lang] += 2

    ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
    best_lang, best_score = ranked[0]
    second_score = ranked[1][1] if len(ranked) > 1 else 0
    if best_score < 2 or best_score == second_score:
        return ""
    return best_lang


def _infer_lang_from_filename(file_path: Path, video_stem: str) -> str:
    fstem = file_path.stem.casefold()
    vstem = video_stem.casefold()
    if vstem and fstem != vstem:
        for sep in (".", "_", "-"):
            pref = f"{vstem}{sep}"
            if fstem.startswith(pref):
                hint = fstem[len(pref) :].strip("._- []()")
                if hint in _LANG_ALIAS_MAP:
                    return _LANG_ALIAS_MAP[hint]
                norm = hint.split("-")[0].split("_")[0][:8]
                if norm in _LANG_ALIAS_MAP:
                    return _LANG_ALIAS_MAP[norm]
                if norm and norm.isalpha() and 2 <= len(norm) <= 3:
                    return norm
    tail_match = re.search(
        r"[\.\s_\-\[\(](pt[-_]?br|en[-_]?us|en[-_]?gb|es[-_]?es|es[-_]?la|pt|en|es|fr|de|it|ja|jp|ko|kr|zh|ru|uk|por|eng|spa|fre|fra|ger|deu|ita|jpn|kor|zho|rus|ukr)[\]\)]?\s*$",
        fstem,
    )
    if tail_match:
        tok = tail_match.group(1)
        return _LANG_ALIAS_MAP.get(tok, tok.split("-")[0].split("_")[0])
    parent_cf = file_path.parent.name.casefold().strip()
    if parent_cf in _LANG_ALIAS_MAP:
        return _LANG_ALIAS_MAP[parent_cf]
    return ""


# ---------------------------------------------------------------------------
# VobSub (.idx / .sub) metadata parser
# ---------------------------------------------------------------------------


def parse_idx_metadata(file_path: Path | str) -> dict:
    """Parse VobSub .idx index metadata safely without reading binary .sub bitmap data."""
    p = Path(os.path.abspath(strip_win_long_prefix(str(file_path))))
    languages: list[str] = []
    cue_count = 0
    try:
        with open(win_long_path(p), "r", encoding="utf-8-sig", errors="replace") as fh:
            for line in fh:
                s = line.strip()
                if not s or s.startswith("#"):
                    continue
                low = s.lower()
                if low.startswith("id:"):
                    m = re.match(r"id\s*:\s*([a-zA-Z]{2,3})", s, re.IGNORECASE)
                    if m:
                        norm = _normalize_lang_code(m.group(1))
                        if norm and norm != "auto" and norm not in languages:
                            languages.append(norm)
                elif low.startswith("timestamp:"):
                    cue_count += 1
    except OSError:
        pass
    paired_sub = p.with_suffix(".sub")
    has_paired_sub = os.path.isfile(win_long_path(paired_sub))
    return {
        "lang": languages[0] if languages else "",
        "languages": languages,
        "cue_count": cue_count,
        "has_paired_sub": has_paired_sub,
        "paired_sub_path": str(paired_sub) if has_paired_sub else "",
        "is_bitmap": True,
        "format_note": "VobSub (imagem .idx/.sub)",
    }


def _detect_lang_from_subtitle_file(file_path: Path) -> str:
    """Safely peek at a subtitle file (.srt/.vtt/.txt/.idx) and detect its language code."""
    if file_path.suffix.lower() == ".idx":
        return parse_idx_metadata(file_path).get("lang", "")
    try:
        with open(win_long_path(file_path), "r", encoding="utf-8-sig", errors="replace") as fh:
            snippet = fh.read(16000)
        return detect_text_language(snippet)
    except OSError:
        return ""


# ---------------------------------------------------------------------------
# Track Discovery & External Folder Protection
# ---------------------------------------------------------------------------


def _is_path_inside(path: Path | str | None, root: Path | str | None) -> bool:
    if not path or not root:
        return False
    try:
        pk = norm_path_key(path)
        rk = norm_path_key(root)
        return bool(pk and rk and (pk == rk or pk.startswith(rk + os.sep) or pk.startswith(rk + "/")))
    except Exception:
        return False


def _collect_shadow_matches(video_stem: str, shadow_dir: Path | None) -> list[Path]:
    """Find matching subtitle tracks (.srt/.vtt/.txt/.idx) stored in Acervo shadow dir for an external video."""
    if not shadow_dir or not os.path.isdir(win_long_path(shadow_dir)):
        return []
    stem_cf = video_stem.casefold()
    valid_exts = {".vtt", ".srt", ".txt", ".idx"}
    hits: list[Path] = []
    try:
        for dirpath, _dirnames, filenames in os.walk(win_long_path(shadow_dir)):
            clean_dir = Path(strip_win_long_prefix(dirpath))
            if clean_dir.name.casefold() == "_atelier_assets":
                continue
            for fn in filenames:
                fp = clean_dir / fn
                ext = fp.suffix.lower()
                if ext not in valid_exts:
                    continue
                if fn.lower().endswith(".idx.srt"):
                    continue  # Internal VobSub OCR cache file (shown via its .idx track)
                fstem_cf = fp.stem.casefold()
                if fstem_cf == stem_cf:
                    hits.append(fp)
                    continue
                for sep in (".", "_", "-"):
                    pref = f"{stem_cf}{sep}"
                    if fstem_cf.startswith(pref):
                        tail = fstem_cf[len(pref) :]
                        if tail and " " not in tail and len(tail) <= 15:
                            hits.append(fp)
                            break
    except OSError:
        return []
    return hits


def _get_hidden_subtitle_keys(lesson_row) -> set[str]:
    """Return normalized path keys for external subtitles hidden in the DB (never deleted from disk)."""
    if not lesson_row:
        return set()
    try:
        keys = lesson_row.keys() if hasattr(lesson_row, "keys") else ()
        raw = lesson_row["hidden_subtitles_json"] if "hidden_subtitles_json" in keys else "[]"
    except (KeyError, IndexError, TypeError):
        raw = "[]"
    if not raw:
        return set()
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError):
        return set()
    if not isinstance(parsed, list):
        return set()
    return {str(x).strip().lower() for x in parsed if str(x).strip()}


def _save_hidden_subtitle_keys(connection, lesson_id: int, hidden_keys: set[str]) -> None:
    payload = json.dumps(sorted(hidden_keys), ensure_ascii=False)
    try:
        connection.execute(
            "UPDATE lessons SET hidden_subtitles_json=? WHERE id=?",
            (payload, int(lesson_id)),
        )
    except Exception:
        # Handle older SQLite schemas gracefully if column hasn't migrated yet
        cols = {r[1] for r in connection.execute("PRAGMA table_info(lessons)").fetchall()}
        if "hidden_subtitles_json" not in cols:
            connection.execute("ALTER TABLE lessons ADD COLUMN hidden_subtitles_json TEXT NOT NULL DEFAULT '[]'")
            connection.execute(
                "UPDATE lessons SET hidden_subtitles_json=? WHERE id=?",
                (payload, int(lesson_id)),
            )
        else:
            raise


def count_hidden_external_subtitles(lesson_row) -> int:
    return len(_get_hidden_subtitle_keys(lesson_row))


def detect_lesson_subtitle_tracks(
    lesson_row,
    course_dir: Path | None = None,
    shadow_dir: Path | None = None,
    *,
    include_hidden: bool = False,
) -> list[dict]:
    """Discover all subtitle files (.srt/.vtt/.txt/.idx) for a lesson.

    Searches both the original video/course directory (read-only when external)
    and the internal Acervo shadow directory (``shadow_dir``) so generated,
    translated, or uploaded tracks never modify external folders.

    External tracks hidden in ``lessons.hidden_subtitles_json`` are excluded by default
    so users can remove them from the app/player without touching external torrent files.
    """
    vpath_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    if not vpath_str:
        return []
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str)))
    vp_exists = os.path.isfile(win_long_path(vp))
    hidden_keys = set() if include_hidden else _get_hidden_subtitle_keys(lesson_row)

    candidates: list[tuple[Path, bool]] = []  # (path, is_external)
    seen_keys: set[str] = set()

    # 1. Shadow dir inside Acervo takes priority (writable, owned by Atelier)
    if shadow_dir and os.path.isdir(win_long_path(shadow_dir)):
        for f in _collect_shadow_matches(vp.stem, shadow_dir):
            fabs = Path(os.path.abspath(strip_win_long_prefix(str(f))))
            k = norm_path_key(fabs)
            if k not in seen_keys:
                seen_keys.add(k)
                candidates.append((fabs, False))

    # 2. Original video/course folder (read-only if shadow_dir is active, meaning course is external!)
    if vp_exists:
        for f in find_all_matching_transcripts(vp, root=course_dir):
            fabs = Path(os.path.abspath(strip_win_long_prefix(str(f))))
            k = norm_path_key(fabs)
            if k not in seen_keys:
                seen_keys.add(k)
                is_ext = bool(shadow_dir and not _is_path_inside(fabs, shadow_dir))
                if is_ext and hidden_keys and (k in hidden_keys or fabs.name.casefold() in hidden_keys):
                    continue
                candidates.append((fabs, is_ext))

    tracks: list[dict] = []
    for fabs, is_ext in candidates:
        if fabs.name.lower().endswith(".idx.srt"):
            continue  # Hide internal VobSub OCR cache from duplicate track list
        ext = fabs.suffix.lower()
        idx_meta = parse_idx_metadata(fabs) if ext == ".idx" else None
        lang = _infer_lang_from_filename(fabs, vp.stem)
        if not lang and idx_meta:
            lang = idx_meta.get("lang", "")
        if not lang and ext in {".srt", ".vtt", ".txt"}:
            lang = _detect_lang_from_subtitle_file(fabs)
        lang = _normalize_lang_code(lang) if lang else ""
        if lang == "auto":
            lang = ""
        item: dict = {
            "name": fabs.name,
            "path": str(fabs),
            "ext": ext,
            "lang": lang,
            "external": is_ext,
        }
        if idx_meta:
            item["is_bitmap"] = True
            item["format_note"] = idx_meta["format_note"]
            item["cue_count"] = idx_meta["cue_count"]
            item["has_paired_sub"] = idx_meta["has_paired_sub"]
            if idx_meta.get("languages"):
                item["languages"] = idx_meta["languages"]
        tracks.append(item)
    return tracks


def build_student_subtitle_tracks(
    lesson_row,
    course_dir: Path | None = None,
    shadow_dir: Path | None = None,
) -> list[dict]:
    """Return ordered, labeled playable WebVTT track descriptors for the student VideoPlayer."""
    if not lesson_row:
        return []
    lesson_id = lesson_row["id"]
    disk_tracks = [
        t
        for t in detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir, shadow_dir=shadow_dir)
        if t["ext"] in {".vtt", ".srt"} or (t["ext"] == ".idx" and t.get("has_paired_sub"))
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

    def _sort_key(item: dict):
        lg = (item["lang"] or "").lower()
        prio = 0 if lg == "pt" else (1 if lg == "en" else (2 if lg else 3))
        ext_prio = 0 if item["ext"] == ".vtt" else (1 if item["ext"] == ".srt" else 2)
        shadow_prio = 0 if not item.get("external") else 1
        return (prio, lg, shadow_prio, ext_prio, item["name"].casefold())

    ordered = sorted(disk_tracks, key=_sort_key)
    lang_counts: dict[str, int] = {}
    name_counts: dict[str, int] = {}
    for t in ordered:
        k = (t["lang"] or "").lower()
        lang_counts[k] = lang_counts.get(k, 0) + 1
        nk = t["name"].casefold()
        name_counts[nk] = name_counts.get(nk, 0) + 1

    has_pt = any((t["lang"] or "").lower() == "pt" for t in ordered)
    out: list[dict] = []
    seen_ids: set[str] = set()
    for idx, t in enumerate(ordered):
        lg = (t["lang"] or "").lower()
        base_label = LANG_DISPLAY_NAMES.get(lg, lg.upper() if lg else "Padrão")
        ext_lbl = t["ext"].lstrip(".").upper()
        dup_name = name_counts.get(t["name"].casefold(), 0) > 1
        if t["ext"] == ".idx":
            label = f"{base_label} (IDX)"
        elif dup_name:
            origin_lbl = "EXT" if t.get("external") else "Acervo"
            label = f"{base_label} ({ext_lbl} · {origin_lbl})"
        elif lang_counts.get(lg, 0) > 1:
            label = f"{base_label} ({ext_lbl})"
        else:
            label = base_label
        track_id = f"{t['name']}::ext" if (dup_name and t.get("external")) else t["name"]
        if track_id in seen_ids:
            track_id = f"{idx}-{track_id}"
        seen_ids.add(track_id)
        is_default = (lg == "pt") if has_pt else (idx == 0)
        if is_default and any(item["default"] for item in out):
            is_default = False
        url = f"/aula/{lesson_id}/legendas.vtt?track={quote(t['name'])}"
        if dup_name:
            url += f"&src={'ext' if t.get('external') else 'acervo'}"
        out.append(
            {
                "id": track_id,
                "name": t["name"],
                "lang": lg or "und",
                "label": label,
                "ext": t["ext"],
                "url": url,
                "default": is_default,
            }
        )
    return out


def _resolve_writable_subtitle_target(
    lesson_row,
    course_row,
    media_dir: Path,
    *,
    output_dir: Path | str | None = None,
) -> tuple[Path | None, str]:
    """Return (target_directory, base_stem) strictly inside Acervo (never writes to external folders)."""
    vpath_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    if vp:
        base_stem = vp.stem
    else:
        clean_title = re.sub(r'[<>:"/\\|?*]', "_", (lesson_row["title"] if lesson_row else "") or f"aula-{lesson_row['id']}").strip(". ")
        pos = int((lesson_row["position"] if lesson_row else 1) or 1)
        base_stem = f"{pos:02d} - {clean_title}"

    if output_dir is not None and str(output_dir).strip():
        target = Path(os.path.abspath(strip_win_long_prefix(str(output_dir))))
        os.makedirs(win_long_path(target), exist_ok=True)
        return target, base_stem

    course_sf = (course_row["source_folder"] or "").strip() if course_row else ""
    if vp and os.path.isdir(win_long_path(vp.parent)) and not norm_path_key(vp.parent).startswith(norm_path_key(media_dir)):
        return vp.parent, base_stem
    if course_sf and os.path.isdir(win_long_path(course_sf)):
        return Path(os.path.abspath(strip_win_long_prefix(course_sf))), base_stem
    return None, base_stem


def save_lesson_subtitle_track_file(
    lesson_row,
    course_row,
    media_dir: Path,
    raw_bytes: bytes,
    orig_filename: str,
    lang_hint: str = "",
    *,
    output_dir: Path | str | None = None,
) -> Path | None:
    """Save an uploaded .srt/.vtt/.idx subtitle into ``output_dir`` (Acervo shadow for external courses) or alongside video."""
    if not lesson_row or not raw_bytes:
        return None
    ext = Path(orig_filename or "sub.srt").suffix.lower()
    if ext not in {".srt", ".vtt", ".idx"}:
        return None

    target_dir, base_stem = _resolve_writable_subtitle_target(
        lesson_row, course_row, media_dir, output_dir=output_dir
    )
    if target_dir is None:
        return None

    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", (lang_hint or "").strip().lower()).split("-")[0].split("_")[0][:8]
    if clean_lang == "auto":
        clean_lang = ""
    if not clean_lang:
        f_stem = Path(orig_filename).stem.casefold()
        for sep in (".", "_", "-"):
            if sep in f_stem:
                tail = f_stem.rsplit(sep, 1)[-1].strip()
                inferred = _infer_lang_from_filename(Path(f"x{sep}{tail}{ext}"), "x")
                if inferred:
                    clean_lang = inferred
                    break
    if not clean_lang and ext in {".srt", ".vtt"}:
        try:
            detected_txt = detect_text_language(raw_bytes[:16000].decode("utf-8-sig", errors="replace"))
            if detected_txt:
                clean_lang = _normalize_lang_code(detected_txt)
        except Exception:
            clean_lang = ""
    elif not clean_lang and ext == ".idx":
        try:
            text_idx = raw_bytes[:16000].decode("utf-8-sig", errors="replace")
            m = re.search(r"id\s*:\s*([a-zA-Z]{2,3})", text_idx, re.IGNORECASE)
            if m:
                clean_lang = _normalize_lang_code(m.group(1))
        except Exception:
            clean_lang = ""

    filename = f"{base_stem}.{clean_lang}{ext}" if clean_lang else f"{base_stem}{ext}"
    dest = target_dir / filename
    os.makedirs(win_long_path(dest.parent), exist_ok=True)
    with open(win_long_path(dest), "wb") as fh:
        fh.write(raw_bytes)
    return dest


def _resync_lesson_transcript(connection, lesson_row, course_dir: Path | None, shadow_dir: Path | None) -> str:
    tracks = [
        t
        for t in detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir, shadow_dir=shadow_dir)
        if t["ext"] in {".vtt", ".srt", ".txt"}
    ]
    new_transcript = ""
    if tracks:
        def _pref(tr: dict):
            lg = (tr.get("lang") or "").lower()
            return (
                0 if lg == "pt" else (1 if lg == "en" else 2),
                0 if not tr.get("external") else 1,
                0 if tr["ext"] == ".vtt" else (1 if tr["ext"] == ".srt" else 2),
                tr["name"].casefold(),
            )

        best = sorted(tracks, key=_pref)[0]
        if os.path.isfile(win_long_path(best["path"])):
            try:
                with open(win_long_path(best["path"]), "rb") as stream:
                    new_transcript = read_transcript(stream)
            except (OSError, ValueError):
                new_transcript = ""
    connection.execute("UPDATE lessons SET transcript=? WHERE id=?", (new_transcript, lesson_row["id"]))
    return new_transcript


def delete_lesson_subtitle_track(
    connection,
    lesson_id: int,
    track_path: str = "",
    track_name: str = "",
    clear_db: bool = False,
    media_dir: Path | None = None,
    shadow_dir: Path | None = None,
) -> dict:
    """Safely delete an Acervo subtitle file, or hide an external track in the DB only.

    External files (outside Acervo, e.g. torrent folders) are **never** deleted or modified on disk.
    They are recorded in ``lessons.hidden_subtitles_json`` and can be recovered anytime via
    ``restore_external_subtitles()``.
    """
    from fs_sync import infer_course_source_folder, write_course_manifest

    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        raise ValueError("Aula não encontrada.")
    course_dir = infer_course_source_folder(connection, lrow["course"], media_dir) if media_dir else None
    tracks = detect_lesson_subtitle_tracks(lrow, course_dir=course_dir, shadow_dir=shadow_dir)

    deleted_files: list[str] = []
    hidden_external: list[str] = []
    if track_path or track_name:
        req_key = norm_path_key(track_path) if track_path else ""
        matched = None
        if req_key:
            # Always match by exact full path first so duplicate filenames (Acervo vs external torrent)
            # never accidentally delete/hide the wrong copy.
            for tr in tracks:
                if norm_path_key(tr["path"]) == req_key:
                    matched = tr
                    break
        if matched is None and track_name and not req_key:
            for tr in tracks:
                if tr["name"].casefold() == track_name.strip().casefold():
                    matched = tr
                    break
        if not matched:
            raise ValueError("Arquivo de legenda não encontrado para esta aula.")
        if matched.get("external"):
            hidden_keys = _get_hidden_subtitle_keys(lrow)
            hidden_keys.add(norm_path_key(matched["path"]))
            _save_hidden_subtitle_keys(connection, lesson_id, hidden_keys)
            hidden_external.append(matched["name"])
        else:
            fpath = Path(matched["path"])
            if os.path.isfile(win_long_path(fpath)):
                os.unlink(win_long_path(fpath))
            deleted_files.append(matched["name"])
        l_mid = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
        _resync_lesson_transcript(connection, l_mid, course_dir, shadow_dir)
    elif clear_db:
        connection.execute("UPDATE lessons SET transcript='' WHERE id=?", (lesson_id,))
    else:
        raise ValueError("Informe a legenda a excluir.")

    if media_dir:
        write_course_manifest(connection, lrow["course"], media_dir=media_dir)

    l_fresh = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    updated_tracks = detect_lesson_subtitle_tracks(l_fresh, course_dir=course_dir, shadow_dir=shadow_dir)
    return {
        "deleted": deleted_files,
        "hidden_external": hidden_external,
        "hidden_in_db": bool(hidden_external),
        "hidden_external_count": count_hidden_external_subtitles(l_fresh),
        "cleared_db": bool(clear_db or not updated_tracks),
        "tracks": updated_tracks,
        "has_timed_transcript": bool(
            re.search(r"\d{2}:\d{2}[.,]\d+\s*-->", (l_fresh["transcript"] or ""))
            or any(t["ext"] in {".srt", ".vtt"} for t in updated_tracks)
        ),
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
    shadow_dirs: dict[int, Path | None] | None = None,
) -> dict:
    """Safely delete Acervo subtitle files in bulk, hiding external torrent tracks in DB only."""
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
    hidden_external: list[str] = []
    affected_lessons = 0

    for lrow in rows:
        cid = int(lrow["course"])
        if cid not in course_dirs:
            course_dirs[cid] = infer_course_source_folder(connection, cid, media_dir) if media_dir else None
        cdir = course_dirs[cid]
        sdir = (shadow_dirs or {}).get(cid)
        tracks = detect_lesson_subtitle_tracks(lrow, course_dir=cdir, shadow_dir=sdir)
        lesson_changed = False
        hidden_keys = _get_hidden_subtitle_keys(lrow)
        hidden_dirty = False

        for tr in tracks:
            tr_lang = _normalize_lang_code(tr.get("lang") or "")
            if tr_lang == "auto":
                tr_lang = ""
            if not (delete_all or (tr_lang in target_langs)):
                continue
            if tr.get("external"):
                hidden_keys.add(norm_path_key(tr["path"]))
                hidden_external.append(tr["name"])
                hidden_dirty = True
                lesson_changed = True
                continue
            fpath = Path(tr["path"])
            if os.path.isfile(win_long_path(fpath)):
                os.unlink(win_long_path(fpath))
                deleted_files.append(tr["name"])
                lesson_changed = True

        if hidden_dirty:
            _save_hidden_subtitle_keys(connection, int(lrow["id"]), hidden_keys)

        has_db_transcript = bool((lrow["transcript"] or "").strip())
        should_clear_db_only = False
        if not tracks and has_db_transcript and clear_db:
            if delete_all:
                should_clear_db_only = True
            else:
                db_lang = _normalize_lang_code(detect_text_language(lrow["transcript"] or ""))
                if db_lang in target_langs:
                    should_clear_db_only = True

        if lesson_changed or should_clear_db_only:
            l_mid = connection.execute("SELECT * FROM lessons WHERE id=?", (lrow["id"],)).fetchone()
            _resync_lesson_transcript(connection, l_mid, cdir, sdir)
            affected_lessons += 1
            affected_courses.add(cid)

    if media_dir:
        for cid in affected_courses:
            write_course_manifest(connection, cid, media_dir=media_dir)

    return {
        "deleted_count": len(deleted_files),
        "deleted_files": deleted_files[:50],
        "hidden_external_count": len(hidden_external),
        "hidden_external": hidden_external[:50],
        "protected_external_count": len(hidden_external),
        "protected_external": hidden_external[:20],
        "affected_lessons": affected_lessons,
        "languages_filtered": sorted(target_langs) if target_langs else ["all"],
    }


def restore_external_subtitles(
    connection,
    *,
    lesson_id: int | None = None,
    lesson_ids: list[int] | None = None,
    course_id: int | None = None,
    media_dir: Path | None = None,
    shadow_dirs: dict[int, Path | None] | None = None,
) -> dict:
    """Restore (unhide) external subtitle tracks in the DB so they are auto-detected again."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    if lesson_ids:
        placeholders = ",".join("?" for _ in lesson_ids)
        rows = connection.execute(
            f"SELECT * FROM lessons WHERE id IN ({placeholders})",
            tuple(int(i) for i in lesson_ids),
        ).fetchall()
    elif lesson_id is not None:
        rows = connection.execute("SELECT * FROM lessons WHERE id=?", (int(lesson_id),)).fetchall()
    elif course_id is not None:
        rows = connection.execute("SELECT * FROM lessons WHERE course=?", (int(course_id),)).fetchall()
    else:
        raise ValueError("Informe aula(s) ou curso para recuperar legendas externas.")

    course_dirs: dict[int, Path | None] = {}
    affected_courses: set[int] = set()
    restored_count = 0
    affected_lessons = 0
    last_tracks: list[dict] = []

    for lrow in rows:
        cid = int(lrow["course"])
        if cid not in course_dirs:
            course_dirs[cid] = infer_course_source_folder(connection, cid, media_dir) if media_dir else None
        cdir = course_dirs[cid]
        sdir = (shadow_dirs or {}).get(cid)
        hidden_keys = _get_hidden_subtitle_keys(lrow)
        if not hidden_keys:
            if lesson_id is not None and len(rows) == 1:
                last_tracks = detect_lesson_subtitle_tracks(lrow, course_dir=cdir, shadow_dir=sdir)
            continue
        _save_hidden_subtitle_keys(connection, int(lrow["id"]), set())
        restored_count += len(hidden_keys)
        affected_lessons += 1
        affected_courses.add(cid)
        l_fresh = connection.execute("SELECT * FROM lessons WHERE id=?", (lrow["id"],)).fetchone()
        _resync_lesson_transcript(connection, l_fresh, cdir, sdir)
        if lesson_id is not None and len(rows) == 1:
            last_tracks = detect_lesson_subtitle_tracks(l_fresh, course_dir=cdir, shadow_dir=sdir)

    if media_dir:
        for cid in affected_courses:
            write_course_manifest(connection, cid, media_dir=media_dir)

    return {
        "restored_count": restored_count,
        "affected_lessons": affected_lessons,
        "tracks": last_tracks if (lesson_id is not None and len(rows) == 1) else [],
    }


def _strip_existing_lang_suffix(file_stem: str, video_stem: str) -> str:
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
        r"[\.\s_\-\[\(](?:pt[-_]?br|en[-_]?us|en[-_]?gb|es[-_]?es|es[-_]?la|pt|en|es|fr|de|it|ja|jp|ko|kr|zh|ru|uk|por|eng|spa|fre|fra|ger|deu|ita|jpn|kor|zho|rus|ukr)[\]\)]?\s*$",
        "",
        file_stem,
        flags=re.IGNORECASE,
    ).strip("._- ")
    return cleaned or file_stem


def _resolve_retag_target_path(fpath: Path, video_stem: str, new_lang: str, target_dir: Path | None = None) -> Path:
    clean_lang = _normalize_lang_code(new_lang)
    if not clean_lang or clean_lang == "auto":
        raise ValueError("Informe um código de idioma válido (ex: pt, en, es).")
    clean_lang = re.sub(r"[^a-z0-9_-]", "", clean_lang.lower())[:8]
    base_stem = _strip_existing_lang_suffix(fpath.stem, video_stem)
    name = f"{base_stem}.{clean_lang}{fpath.suffix.lower()}"
    if target_dir is not None:
        return target_dir / name
    return fpath.with_name(name)


def retag_lesson_subtitle_track(
    connection,
    lesson_id: int,
    *,
    track_path: str = "",
    track_name: str = "",
    new_lang: str = "pt",
    overwrite: bool = False,
    media_dir: Path | None = None,
    shadow_dir: Path | None = None,
) -> dict:
    """Update a subtitle's language tag. For external folders, copies into Acervo shadow leaving the original untouched."""
    from fs_sync import infer_course_source_folder, write_course_manifest

    lrow = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    if not lrow:
        raise ValueError("Aula não encontrada.")
    vpath_str = (lrow["video"] or "").strip()
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    course_dir = infer_course_source_folder(connection, lrow["course"], media_dir) if media_dir else None
    tracks = detect_lesson_subtitle_tracks(lrow, course_dir=course_dir, shadow_dir=shadow_dir)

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

    copied_to_acervo = bool(matched.get("external") and shadow_dir)
    if copied_to_acervo and shadow_dir is not None:
        os.makedirs(win_long_path(shadow_dir), exist_ok=True)
        dest = _resolve_retag_target_path(fpath, vp.stem if vp else "", resolved_lang, target_dir=shadow_dir)
    else:
        dest = _resolve_retag_target_path(fpath, vp.stem if vp else "", resolved_lang)

    old_name = fpath.name
    if norm_path_key(fpath) == norm_path_key(dest):
        return {
            "renamed": False,
            "copied_to_acervo": False,
            "old_name": old_name,
            "new_name": dest.name,
            "new_lang": resolved_lang,
            "tracks": detect_lesson_subtitle_tracks(lrow, course_dir=course_dir, shadow_dir=shadow_dir),
        }

    same_ci = str(fpath).casefold() == str(dest).casefold()
    if os.path.exists(win_long_path(dest)) and not same_ci:
        if not overwrite:
            raise ValueError(
                f"Já existe uma legenda com o nome '{dest.name}'. Ative 'Sobrescrever se já existir' ou exclua o arquivo duplicado antes."
            )
        os.unlink(win_long_path(dest))

    if copied_to_acervo:
        shutil.copy2(win_long_path(fpath), win_long_path(dest))
    else:
        os.replace(win_long_path(fpath), win_long_path(dest))

    _resync_lesson_transcript(connection, lrow, course_dir, shadow_dir)
    if media_dir:
        write_course_manifest(connection, lrow["course"], media_dir=media_dir)

    l_fresh = connection.execute("SELECT * FROM lessons WHERE id=?", (lesson_id,)).fetchone()
    return {
        "renamed": True,
        "copied_to_acervo": copied_to_acervo,
        "old_name": old_name,
        "new_name": dest.name,
        "new_path": str(dest),
        "new_lang": resolved_lang,
        "tracks": detect_lesson_subtitle_tracks(l_fresh, course_dir=course_dir, shadow_dir=shadow_dir),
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
    shadow_dirs: dict[int, Path | None] | None = None,
) -> dict:
    """Bulk-update subtitle language tags. External tracks are copied into Acervo shadow without touching originals."""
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
        sdir = (shadow_dirs or {}).get(cid)
        vpath_str = (lrow["video"] or "").strip()
        vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
        tracks = [
            t
            for t in detect_lesson_subtitle_tracks(lrow, course_dir=cdir, shadow_dir=sdir)
            if t["ext"] in {".srt", ".vtt", ".idx"}
        ]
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

            if norm_to == "auto":
                target_lg = _detect_lang_from_subtitle_file(fpath)
                if not target_lg:
                    skipped += 1
                    continue
            else:
                target_lg = norm_to

            copied_to_acervo = bool(tr.get("external") and sdir)
            if copied_to_acervo and sdir is not None:
                os.makedirs(win_long_path(sdir), exist_ok=True)
                dest = _resolve_retag_target_path(fpath, vp.stem if vp else "", target_lg, target_dir=sdir)
            else:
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

            if copied_to_acervo:
                shutil.copy2(win_long_path(fpath), win_long_path(dest))
            else:
                os.replace(win_long_path(fpath), win_long_path(dest))

            renamed.append(
                {
                    "lesson_id": lrow["id"],
                    "old_name": fpath.name,
                    "new_name": dest.name,
                    "new_lang": target_lg,
                    "copied_to_acervo": copied_to_acervo,
                }
            )
            lesson_changed = True

        if lesson_changed:
            _resync_lesson_transcript(connection, lrow, cdir, sdir)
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
# Provider 1: Google Cloud Translation API v2 (Official)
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
        return f"Google Cloud Translation recusou a requisição (HTTP 403 — verifique API e faturamento): {msg}"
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


# ---------------------------------------------------------------------------
# Provider 2: Google Translate Free (ported from LonaRPG-Translate-main!)
# ---------------------------------------------------------------------------


def _google_translate_single_endpoint(
    payload_text: str,
    src: str,
    tgt: str,
    *,
    client: str = "gtx",
    timeout: int = 25,
) -> str:
    """Call Google Translate translate_a/single POST endpoint."""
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


def _resolve_mymemory_code(code: str) -> str | None:
    """Map short language codes (e.g. 'ko', 'pt', 'en') to MyMemory-compatible BCP-47 locales."""
    global _MYMEMORY_SUPPORTED_CACHE
    c = str(code or "").strip().lower().replace("_", "-")
    if not c or c == "auto":
        return None
    mapped = _MYMEMORY_LOCALE_MAP.get(c) or _MYMEMORY_LOCALE_MAP.get(c.split("-")[0])
    if mapped:
        return mapped
    try:
        if _MYMEMORY_SUPPORTED_CACHE is None:
            from deep_translator import MyMemoryTranslator

            sup = MyMemoryTranslator(source="en-US", target="pt-BR").get_supported_languages(as_dict=True)
            _MYMEMORY_SUPPORTED_CACHE = {str(v).lower() for v in sup.values()} | {str(k).lower() for k in sup.keys()}
        if c in _MYMEMORY_SUPPORTED_CACHE:
            return c
    except Exception:
        pass
    return None


def _lonarpg_translate_batch_deep_translator(
    batch: list[str],
    src: str,
    tgt: str,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[list[str] | None, str, bool]:
    """Port of LonaRPG-Translate-main/mods/tradutor_google.py _traduzir_lote().

    Returns ``(results_or_none, last_error, hit_rate_limit)``.
    """
    try:
        from deep_translator import GoogleTranslator
    except ImportError as exc:
        return None, f"deep_translator não instalado: {exc}", False

    last_err = ""
    hit_429 = False

    for attempt in range(1, _GOOGLE_MAX_RETRIES + 1):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        try:
            tr = GoogleTranslator(source=src or "auto", target=tgt)
            if hasattr(tr, "translate_batch"):
                res = tr.translate_batch(batch)
                if isinstance(res, list) and len(res) == len(batch):
                    return [html.unescape(str(r)) if r else batch[i] for i, r in enumerate(res)], "", hit_429
            # Fallback if a mock/version only exposes translate()
            joined = f"\n{_DELIM_MARKER}\n".join(batch)
            raw = tr.translate(joined)
            if raw:
                parts = [html.unescape(p).strip() for p in _DELIM_SPLIT_RE.split(str(raw))]
                if len(parts) == len(batch):
                    return [parts[i] if parts[i] else batch[i] for i in range(len(batch))], "", hit_429
            # Single-item calls via translate()
            out_single: list[str] = []
            for item in batch:
                val = tr.translate(item)
                out_single.append(html.unescape(str(val)) if val else item)
            return out_single, "", hit_429
        except InterruptedError:
            raise
        except Exception as exc:
            last_err = str(exc)
            low = last_err.lower()
            if "429" in low or "too many requests" in low or "rate limit" in low:
                hit_429 = True
            if attempt < _GOOGLE_MAX_RETRIES:
                wait_s = (4.5 if hit_429 else 3.0) * attempt
                # Sleep in short steps so cancel stays responsive
                end = time.monotonic() + wait_s
                while time.monotonic() < end:
                    if cancel_check and cancel_check():
                        raise InterruptedError("Tradução cancelada pelo administrador.")
                    time.sleep(0.25)

    return None, last_err, hit_429


def _translate_fallback_endpoints(
    text: str,
    src: str,
    tgt: str,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[str | None, str]:
    """Secondary fallback: Google GTX / dict-chrome-ex JSON POST, then locale-safe MyMemory."""
    errors: list[str] = []
    for client in ("gtx", "dict-chrome-ex"):
        for attempt in range(2):
            if cancel_check and cancel_check():
                raise InterruptedError("Tradução cancelada pelo administrador.")
            try:
                res = _google_translate_single_endpoint(text, src or "auto", tgt, client=client)
                if res.strip():
                    return res, ""
            except InterruptedError:
                raise
            except HTTPError as exc:
                errors.append(f"{client}: HTTP {exc.code}")
                if exc.code in {429, 500, 502, 503, 504} and attempt < 1:
                    time.sleep(2.5 * (attempt + 1))
                    continue
                break
            except Exception as exc:
                errors.append(f"{client}: {exc}")
                break

    mm_src = _resolve_mymemory_code(src)
    mm_tgt = _resolve_mymemory_code(tgt)
    if mm_src and mm_tgt and mm_src != mm_tgt and len(text) <= 450:
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        try:
            from deep_translator import MyMemoryTranslator

            mm_out = MyMemoryTranslator(source=mm_src, target=mm_tgt).translate(text)
            if mm_out and str(mm_out).strip():
                return html.unescape(str(mm_out)), ""
        except Exception as exc:
            errors.append(f"MyMemory ({mm_src}->{mm_tgt}): {exc}")

    return None, "; ".join(errors[-3:])


def _try_joined_deep_translator(
    joined: str,
    expected_count: int,
    src: str,
    tgt: str,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[list[str] | None, str, bool]:
    """Fast path: translate up to 35 cues in ONE deep_translator HTTP request."""
    try:
        from deep_translator import GoogleTranslator
    except ImportError as exc:
        return None, f"deep_translator não instalado: {exc}", False

    last_err = ""
    hit_429 = False
    for attempt in range(1, 3):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        try:
            tr = GoogleTranslator(source=src or "auto", target=tgt)
            raw = tr.translate(joined)
            if raw:
                parts = [html.unescape(p).strip() for p in _DELIM_SPLIT_RE.split(str(raw))]
                if len(parts) == expected_count:
                    return parts, "", hit_429
            return None, "delimitador alterado pelo tradutor", hit_429
        except InterruptedError:
            raise
        except Exception as exc:
            last_err = str(exc)
            low = last_err.lower()
            if "429" in low or "too many requests" in low or "rate limit" in low:
                hit_429 = True
            if attempt < 2:
                wait_s = 3.0 if hit_429 else 1.2
                end = time.monotonic() + wait_s
                while time.monotonic() < end:
                    if cancel_check and cancel_check():
                        raise InterruptedError("Tradução cancelada pelo administrador.")
                    time.sleep(0.2)
    return None, last_err, hit_429


def _google_translate_array_endpoint(
    texts: list[str],
    src: str,
    tgt: str,
    *,
    client: str = "dict-chrome-ex",
    timeout: int = 25,
) -> list[str]:
    """Call Google Chrome's native array batch endpoint (translate_a/t).

    Sends repeated ``q=...`` form fields and receives a clean 1:1 JSON array — zero
    delimiter corruption and ~20-50x faster than single-cue scraping.
    """
    query = urlencode({"client": client, "sl": src or "auto", "tl": tgt})
    url = f"https://translate.googleapis.com/translate_a/t?{query}"
    body_bytes = urlencode([("q", t) for t in texts]).encode("utf-8")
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
    if not isinstance(parsed, list):
        raise RuntimeError("Resposta inesperada de translate_a/t.")
    # When sl=auto, Google may return [["translated", "detected_lang"], ...]
    out: list[str] = []
    for item in parsed:
        if isinstance(item, str):
            out.append(html.unescape(item))
        elif isinstance(item, list) and item and isinstance(item[0], str):
            out.append(html.unescape(item[0]))
        else:
            raise RuntimeError("Formato inesperado de item em translate_a/t.")
    if len(out) != len(texts):
        raise RuntimeError(f"Contagem divergente em translate_a/t ({len(out)} != {len(texts)}).")
    return out


def _translate_batch_google_free(
    texts: list[str],
    source_lang: str,
    target_lang: str,
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> list[str]:
    """Fast Google Translate free engine with safe multi-layer fallback.

    Order per batch (up to 35 cues / 4200 chars):
      1. Google Chrome native array batch API ``translate_a/t`` (dict-chrome-ex, then gtx) — exact 1:1 array!
      2. Joined block via Google JSON POST ``gtx`` / ``dict-chrome-ex``
      3. Joined block via ``deep_translator.GoogleTranslator.translate()``
      4. Per-cue fallback via LonaRPG ``deep_translator.GoogleTranslator.translate_batch()``
      5. Per-cue fallback via GTX / dict-chrome-ex / locale-safe MyMemory
    """
    if not texts:
        return []

    src = _normalize_lang_code(source_lang, for_google=True)
    if not src or src == "auto":
        detected = detect_text_language(texts)
        if detected:
            src = _normalize_lang_code(detected, for_google=True)
    tgt = _normalize_lang_code(target_lang, for_google=True)

    # Shield inline SRT tags (<i/>, {\an8}, etc.) before translating
    shielded_all: list[str] = []
    tag_maps: list[list[tuple[str, str]]] = []
    for t in texts:
        sh, tmap = _shield_inline_tags(t)
        shielded_all.append(sh)
        tag_maps.append(tmap)

    results = list(texts)
    total = max(1, len(texts))
    pause_secs = _GOOGLE_BATCH_PAUSE
    idx = 0

    while idx < len(texts):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")

        batch_indices: list[int] = []
        char_acc = 0
        while idx < len(texts) and len(batch_indices) < _GOOGLE_BATCH_SIZE:
            tlen = len(shielded_all[idx]) + 8
            if batch_indices and char_acc + tlen > _GOOGLE_MAX_BATCH_CHARS:
                break
            batch_indices.append(idx)
            char_acc += tlen
            idx += 1

        batch_texts = [shielded_all[i] for i in batch_indices]
        joined = f"\n{_DELIM_MARKER}\n".join(batch_texts)
        translated_batch: list[str] | None = None
        batch_err = ""
        fb_err = ""

        # 1. Fastest & cleanest path: native array batch API translate_a/t (exact 1:1, no delimiters!)
        for client in ("dict-chrome-ex", "gtx"):
            for attempt in range(2):
                if cancel_check and cancel_check():
                    raise InterruptedError("Tradução cancelada pelo administrador.")
                try:
                    arr = _google_translate_array_endpoint(batch_texts, src or "auto", tgt, client=client)
                    if arr and len(arr) == len(batch_texts):
                        translated_batch = [p.strip() if p and p.strip() else batch_texts[i] for i, p in enumerate(arr)]
                        break
                except InterruptedError:
                    raise
                except HTTPError as exc:
                    batch_err = f"translate_a/t ({client}): HTTP {exc.code}"
                    if exc.code in {429, 500, 502, 503, 504}:
                        pause_secs = min(5.0, pause_secs + 1.2)
                        if attempt < 1:
                            time.sleep(2.0 * (attempt + 1))
                            continue
                    break
                except Exception as exc:
                    batch_err = f"translate_a/t ({client}): {exc}"
                    break
            if translated_batch is not None:
                break

        # 2. Fast secondary path: single HTTP POST via Google GTX / dict-chrome-ex joined block
        if translated_batch is None and len(batch_texts) > 1:
            fb_joined, fb_err = _translate_fallback_endpoints(
                joined, src or "auto", tgt, cancel_check=cancel_check
            )
            if fb_joined:
                parts = [p.strip() for p in _DELIM_SPLIT_RE.split(fb_joined)]
                if len(parts) == len(batch_texts):
                    translated_batch = [p if p else batch_texts[i] for i, p in enumerate(parts)]

        # 3. Fast third path: single HTTP request via deep_translator joined block
        if translated_batch is None and len(batch_texts) > 1:
            dt_parts, dt_err, hit_429 = _try_joined_deep_translator(
                joined, len(batch_texts), src or "auto", tgt, cancel_check=cancel_check
            )
            if hit_429:
                pause_secs = min(5.0, pause_secs + 1.5)
            if dt_parts is not None:
                translated_batch = [p if p else batch_texts[i] for i, p in enumerate(dt_parts)]
            elif dt_err:
                batch_err = dt_err

        # 4. Reliable fallback: LonaRPG translate_batch() (per-cue loop inside deep_translator)
        if translated_batch is None:
            dt_batch, dt_batch_err, hit_429 = _lonarpg_translate_batch_deep_translator(
                batch_texts, src or "auto", tgt, cancel_check=cancel_check
            )
            if hit_429:
                pause_secs = min(5.0, pause_secs + 1.5)
            if dt_batch is not None:
                translated_batch = dt_batch
            elif dt_batch_err:
                batch_err = dt_batch_err

        # 5. Last resort: per-cue GTX / dict-chrome-ex / locale-safe MyMemory
        if translated_batch is None:
            translated_batch = []
            for s_txt in batch_texts:
                out_s, err_s = _translate_fallback_endpoints(
                    s_txt, src or "auto", tgt, cancel_check=cancel_check
                )
                if out_s is None:
                    raise RuntimeError(
                        "Google Tradutor falhou em todos os motores gratuitos "
                        f"({'; '.join(filter(None, [batch_err, fb_err, err_s]))})."
                    )
                translated_batch.append(out_s)
                time.sleep(0.25)

        for pos, orig_idx in enumerate(batch_indices):
            restored = _restore_inline_tags(translated_batch[pos] or batch_texts[pos], tag_maps[orig_idx])
            results[orig_idx] = restored.strip() or texts[orig_idx]

        if progress_cb:
            progress_cb(min(95.0, (idx / total) * 90.0))

        # Adaptive pacing pause between batches (prevents HTTP 429 rate-limits)
        if idx < len(texts):
            end = time.monotonic() + pause_secs
            while time.monotonic() < end:
                if cancel_check and cancel_check():
                    raise InterruptedError("Tradução cancelada pelo administrador.")
                time.sleep(0.15)

    return results


# ---------------------------------------------------------------------------
# Provider 3: Argos Translate (argos-translate-master + MiniSBD + PyTorch 2.6+ fix)
# ---------------------------------------------------------------------------


@contextmanager
def _argos_torch_load_compat():
    """Thread-safe fallback allowing PyTorch 2.6+ to load trusted legacy Argos/Stanza .pt checkpoints."""
    try:
        import torch
    except ImportError:
        yield
        return

    orig_load = getattr(torch, "load", None)
    if orig_load is None:
        yield
        return

    def _safe_argos_load(*args, **kwargs):
        try:
            return orig_load(*args, **kwargs)
        except Exception as exc:
            msg = str(exc).lower()
            is_weights_only_issue = (
                "weights_only" in msg
                or "zipfile format" in msg
                or "weightsunpickler" in msg
                or "unsupported global" in msg
            )
            if is_weights_only_issue and kwargs.get("weights_only", True) is not False:
                retry_kwargs = dict(kwargs)
                retry_kwargs["weights_only"] = False
                return orig_load(*args, **retry_kwargs)
            raise

    torch.load = _safe_argos_load
    try:
        yield
    finally:
        torch.load = orig_load


def _ensure_argos_loaded():
    # Prefer MiniSBD (fast ONNX sentence boundary detector from argos-translate-master)
    # so Stanza/PyTorch legacy checkpoint issues are bypassed whenever possible!
    try:
        import minisbd  # noqa: F401

        os.environ.setdefault("ARGOS_CHUNK_TYPE", "MINISBD")
    except ImportError:
        pass

    try:
        import argostranslate.package
        import argostranslate.translate

        return argostranslate.package, argostranslate.translate
    except ImportError as exc:
        raise RuntimeError(
            "Biblioteca 'argostranslate' não instalada. Execute pip install -r requirements.txt."
        ) from exc


def list_argos_installed_packages() -> list[dict]:
    with _ARGOS_LOCK:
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
    with _ARGOS_LOCK:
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
    with _ARGOS_LOCK:
        pkg_mod, tr_mod = _ensure_argos_loaded()
        src = _normalize_lang_for_argos(from_code)
        tgt = _normalize_lang_for_argos(to_code)
        pkg_mod.update_package_index()
        available = pkg_mod.get_available_packages()
        match = next((p for p in available if p.from_code == src and p.to_code == tgt), None)
        if not match:
            raise ValueError(f"Pacote Argos Translate '{src} -> {tgt}' não encontrado no índice oficial.")
        download_path = match.download()
        pkg_mod.install_from_path(download_path)
        if hasattr(tr_mod, "load_installed_languages"):
            try:
                tr_mod.load_installed_languages()
            except Exception:
                pass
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
    if not texts:
        return []

    with _ARGOS_LOCK:
        _pkg_mod, tr_mod = _ensure_argos_loaded()
        src = _normalize_lang_for_argos(source_lang)
        tgt = _normalize_lang_for_argos(target_lang)
        detected_txt = detect_text_language(texts)
        if not src or src == "auto":
            src = _normalize_lang_for_argos(detected_txt) if detected_txt else ""
        elif src == tgt and detected_txt and _normalize_lang_for_argos(detected_txt) != tgt:
            src = _normalize_lang_for_argos(detected_txt)

        if not src or src == "auto":
            raise ValueError(
                "Não foi possível detectar o idioma de origem automaticamente para usar o Argos Offline. "
                "Selecione o idioma de Origem manualmente (ex: EN, KO, PT)."
            )
        if not tgt or tgt == "auto":
            raise ValueError("Selecione um idioma de destino válido para traduzir.")
        if src == tgt:
            return list(texts)

        installed_langs = tr_mod.get_installed_languages()
        from_lang = next((l for l in installed_langs if _normalize_lang_for_argos(l.code) == src), None)
        to_lang = next((l for l in installed_langs if _normalize_lang_for_argos(l.code) == tgt), None)
        if not from_lang or not to_lang:
            avail_codes = ", ".join(sorted(l.code for l in installed_langs)) or "nenhum"
            raise ValueError(
                f"Pacote offline Argos '{src} -> {tgt}' não está instalado (idiomas instalados: {avail_codes}). "
                "Instale-o no Gerenciador de Pacotes Argos ou use Google (Gratuito)."
            )
        translation = from_lang.get_translation(to_lang)
        if not translation:
            raise ValueError(
                f"Não há rota de tradução offline instalada de '{src}' para '{tgt}' no Argos Translate. "
                f"Instale o pacote '{src} -> {tgt}' (ou use pivô '{src} -> en' + 'en -> {tgt}')."
            )

        out: list[str] = []
        total = max(1, len(texts))
        with _argos_torch_load_compat():
            for i, item in enumerate(texts, 1):
                if cancel_check and cancel_check():
                    raise InterruptedError("Tradução offline cancelada pelo administrador.")
                if not item or not item.strip():
                    out.append(item)
                    continue
                # True LonaRPG shield_v5 tag separation: tags NEVER enter Argos/SentencePiece!
                segments = _split_inline_tags(item)
                rebuilt: list[str] = []
                for is_tag, seg_txt in segments:
                    if is_tag or not seg_txt.strip():
                        rebuilt.append(seg_txt)
                    else:
                        lead = seg_txt[: len(seg_txt) - len(seg_txt.lstrip())]
                        trail = seg_txt[len(seg_txt.rstrip()) :]
                        core = seg_txt.strip()
                        translated_core = str(translation.translate(core) or core).strip()
                        rebuilt.append(f"{lead}{translated_core}{trail}")
                out.append("".join(rebuilt))
                if progress_cb and (i % 5 == 0 or i == total):
                    progress_cb(min(95.0, (i / total) * 90.0))
        return out


# ---------------------------------------------------------------------------
# Provider 4 & 5: OpenAI GPT & DeepSeek (direct batch integration)
# Works for ANY source -> target language pair without RPG-specific shielding.
# ---------------------------------------------------------------------------


def _llm_lang_label(code: str) -> str:
    c = str(code or "").strip().lower().replace("_", "-")
    if not c or c == "auto":
        return _LLM_LANG_NAMES["auto"]
    return _LLM_LANG_NAMES.get(c) or _LLM_LANG_NAMES.get(c.split("-")[0]) or c.upper()


def _build_llm_system_prompt(source_lang: str, target_lang: str) -> str:
    src_lbl = _llm_lang_label(source_lang)
    tgt_lbl = _llm_lang_label(target_lang)
    src_clause = (
        "Identifique automaticamente o idioma de origem"
        if (not source_lang or source_lang == "auto")
        else f"O idioma de origem é {src_lbl}"
    )
    return (
        f"Você é um tradutor profissional de legendas de cursos e aulas.\n"
        f"{src_clause} e traduza com naturalidade e precisão técnica para {tgt_lbl}.\n\n"
        "REGRAS:\n"
        "1. Você receberá uma lista JSON de legendas: [\"legenda 1\", \"legenda 2\", ...]\n"
        "2. Responda APENAS com uma lista JSON traduzida com EXATAMENTE o mesmo número de itens e na mesma ordem.\n"
        "3. Preserve quebras de linha, nomes próprios, termos técnicos e eventuais tags de legenda (ex.: <i>, </i>, {\\an8}).\n"
        "4. Não adicione explicações, comentários ou markdown fora do JSON."
    )


def _format_llm_http_error(provider_label: str, status_code: int, err_body: str) -> str:
    msg = err_body[:300]
    try:
        parsed = json.loads(err_body)
        err_obj = parsed.get("error") or {}
        if isinstance(err_obj, dict) and err_obj.get("message"):
            msg = str(err_obj["message"])
    except (ValueError, TypeError):
        pass
    if status_code == 401:
        return f"Chave da API {provider_label} inválida ou revogada (HTTP 401): {msg}"
    if status_code == 402 or "insufficient" in msg.lower() or "quota" in msg.lower() or "balance" in msg.lower():
        return f"Saldo ou cota insuficiente na conta {provider_label} (HTTP {status_code}): {msg}"
    if status_code == 404:
        return f"Modelo ou endpoint {provider_label} não encontrado (HTTP 404): {msg}"
    if status_code == 429:
        return f"Limite de requisições da API {provider_label} atingido (HTTP 429): {msg}"
    return f"{provider_label} HTTP {status_code}: {msg}"


def _parse_llm_batch_response(content: str, expected_count: int) -> list[str] | None:
    """Parse a flat JSON array of translated strings (tolerating optional markdown fences)."""
    cleaned = (content or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```[a-zA-Z0-9_-]*\s*\n?", "", cleaned)
        cleaned = re.sub(r"\n?```\s*$", "", cleaned).strip()

    try:
        arr = json.loads(cleaned)
        if isinstance(arr, list) and len(arr) == expected_count:
            return [str(x) if x is not None else "" for x in arr]
    except (ValueError, TypeError):
        pass

    # Fallback: try extracting the JSON array if extra prose slipped around it
    m = re.search(r"\[.*\]", cleaned, re.DOTALL)
    if m:
        try:
            arr = json.loads(m.group(0))
            if isinstance(arr, list) and len(arr) == expected_count:
                return [str(x) if x is not None else "" for x in arr]
        except (ValueError, TypeError):
            pass

    return None


def _call_llm_chat_completions(
    batch_texts: list[str],
    *,
    provider_label: str,
    base_url: str,
    api_key: str,
    model: str,
    source_lang: str,
    target_lang: str,
    timeout: int = 90,
    cancel_check: Callable[[], bool] | None = None,
) -> list[str] | None:
    """Call an OpenAI-compatible chat/completions endpoint (OpenAI GPT or DeepSeek)."""
    sys_prompt = _build_llm_system_prompt(source_lang, target_lang)
    user_msg = json.dumps(batch_texts, ensure_ascii=False)

    is_reasoner = (
        "reasoner" in (model or "").lower()
        or (model or "").lower().startswith("o1")
        or (model or "").lower().startswith("o3")
    )
    payload: dict = {
        "model": model,
        "messages": [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_msg},
        ],
        "max_tokens": 8192 if is_reasoner else 4096,
    }
    if not is_reasoner:
        payload["temperature"] = 0.25

    data_bytes = json.dumps(payload).encode("utf-8")
    req = Request(
        base_url,
        data=data_bytes,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )

    last_exc: Exception | None = None
    for attempt in range(1, _LLM_MAX_RETRIES + 1):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")
        try:
            with urlopen(req, timeout=timeout) as resp:
                body = json.loads(resp.read().decode("utf-8", errors="replace"))
            choices = body.get("choices") or []
            if not choices:
                raise RuntimeError(f"Resposta vazia da API {provider_label}.")
            content = str((choices[0].get("message") or {}).get("content") or "").strip()
            if not content:
                raise RuntimeError(f"Conteúdo vazio retornado pela API {provider_label}.")
            return _parse_llm_batch_response(content, len(batch_texts))
        except InterruptedError:
            raise
        except HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            formatted = _format_llm_http_error(provider_label, exc.code, err_body)
            if exc.code in {429, 500, 502, 503, 504} and attempt < _LLM_MAX_RETRIES:
                last_exc = RuntimeError(formatted)
                wait_s = 3.0 * attempt
                end = time.monotonic() + wait_s
                while time.monotonic() < end:
                    if cancel_check and cancel_check():
                        raise InterruptedError("Tradução cancelada pelo administrador.")
                    time.sleep(0.25)
                continue
            raise RuntimeError(formatted) from exc
        except (URLError, TimeoutError, OSError, ValueError) as exc:
            last_exc = RuntimeError(f"Falha na chamada {provider_label}: {exc}")
            if attempt < _LLM_MAX_RETRIES:
                wait_s = 2.5 * attempt
                end = time.monotonic() + wait_s
                while time.monotonic() < end:
                    if cancel_check and cancel_check():
                        raise InterruptedError("Tradução cancelada pelo administrador.")
                    time.sleep(0.25)
                continue
            raise last_exc from exc

    raise last_exc or RuntimeError(f"Falha desconhecida ao chamar {provider_label}.")


def _translate_batch_llm(
    texts: list[str],
    source_lang: str,
    target_lang: str,
    *,
    provider: str,
    api_key: str,
    model: str = "",
    base_url: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> list[str]:
    """Translate SRT cues directly in batches via OpenAI GPT or DeepSeek."""
    if not texts:
        return []

    is_deepseek = provider == "deepseek"
    provider_label = "DeepSeek" if is_deepseek else "OpenAI GPT"
    eff_url = base_url or (DEEPSEEK_BASE_URL if is_deepseek else OPENAI_BASE_URL)
    eff_model = (model or ("deepseek-chat" if is_deepseek else "gpt-4o-mini")).strip()
    clean_key = (api_key or "").strip()
    if not clean_key:
        env_var = "DEEPSEEK_API_KEY" if is_deepseek else "OPENAI_API_KEY"
        raise ValueError(f"Configure a chave da API {provider_label} ({env_var}) antes de usar este motor.")

    src = _normalize_lang_code(source_lang)
    tgt = _normalize_lang_code(target_lang)
    if not tgt or tgt == "auto":
        raise ValueError("Selecione um idioma de destino válido para traduzir.")

    results = list(texts)
    work_indices = [i for i, t in enumerate(texts) if t and t.strip()]
    total = max(1, len(work_indices))
    cursor = 0

    while cursor < len(work_indices):
        if cancel_check and cancel_check():
            raise InterruptedError("Tradução cancelada pelo administrador.")

        batch_orig_idxs: list[int] = []
        batch_texts: list[str] = []
        char_acc = 0
        while cursor < len(work_indices) and len(batch_orig_idxs) < _LLM_BATCH_SIZE:
            orig_i = work_indices[cursor]
            txt = texts[orig_i]
            cost = len(txt) + 6
            if batch_orig_idxs and char_acc + cost > _LLM_MAX_BATCH_CHARS:
                break
            batch_orig_idxs.append(orig_i)
            batch_texts.append(txt)
            char_acc += cost
            cursor += 1

        translated_batch = _call_llm_chat_completions(
            batch_texts,
            provider_label=provider_label,
            base_url=eff_url,
            api_key=clean_key,
            model=eff_model,
            source_lang=src,
            target_lang=tgt,
            cancel_check=cancel_check,
        )

        if translated_batch is not None:
            for orig_i, rep in zip(batch_orig_idxs, translated_batch):
                results[orig_i] = rep.strip() or texts[orig_i]
        else:
            # If the batch JSON didn't match length, retry each cue individually
            for orig_i, txt in zip(batch_orig_idxs, batch_texts):
                single = _call_llm_chat_completions(
                    [txt],
                    provider_label=provider_label,
                    base_url=eff_url,
                    api_key=clean_key,
                    model=eff_model,
                    source_lang=src,
                    target_lang=tgt,
                    cancel_check=cancel_check,
                )
                if not single:
                    raise RuntimeError(
                        f"A API {provider_label} retornou resposta incompleta para a legenda #{orig_i + 1}."
                    )
                results[orig_i] = single[0].strip() or txt

        if progress_cb:
            progress_cb(min(95.0, (cursor / total) * 90.0))

    return results


# ---------------------------------------------------------------------------
# Provider Smoke Test & High-level SRT Translation
# ---------------------------------------------------------------------------


def test_translation_provider(
    provider: str,
    *,
    source_lang: str = "en",
    target_lang: str = "pt",
    google_api_key: str = "",
    openai_api_key: str = "",
    openai_model: str = "gpt-4o-mini",
    deepseek_api_key: str = "",
    deepseek_model: str = "deepseek-chat",
) -> dict:
    """Run a quick live translation smoke test for the selected provider."""
    samples = {
        "pt": "Olá mundo, bem-vindo a esta aula!",
        "ko": "안녕하세요, 오늘 수업에 오신 것을 환영합니다!",
        "ja": "こんにちは、今日のレッスンへようこそ！",
        "es": "¡Hola mundo, bienvenido a esta clase!",
        "en": "Hello world, welcome to this lesson!",
    }
    norm_src = _normalize_lang_code(source_lang)
    sample = samples.get(norm_src, "Hello world, welcome to this lesson!")
    if norm_src == _normalize_lang_code(target_lang):
        norm_src = "en" if _normalize_lang_code(target_lang) != "en" else "pt"
        sample = samples[norm_src]

    try:
        if provider == "google_official":
            out = _translate_batch_google_official([sample], norm_src, target_lang, google_api_key)[0]
        elif provider == "google_free":
            out = _translate_batch_google_free([sample], norm_src, target_lang)[0]
        elif provider == "argos_offline":
            out = _translate_batch_argos_offline([sample], norm_src, target_lang)[0]
        elif provider == "openai_gpt":
            out = _translate_batch_llm(
                [sample],
                norm_src,
                target_lang,
                provider="openai_gpt",
                api_key=openai_api_key,
                model=openai_model or "gpt-4o-mini",
            )[0]
        elif provider == "deepseek":
            out = _translate_batch_llm(
                [sample],
                norm_src,
                target_lang,
                provider="deepseek",
                api_key=deepseek_api_key,
                model=deepseek_model or "deepseek-chat",
            )[0]
        else:
            return {"ok": False, "provider": provider, "error": f"Provedor inválido: {provider}"}
        return {
            "ok": True,
            "provider": provider,
            "source_lang": norm_src,
            "target_lang": target_lang,
            "sample_in": sample,
            "sample_out": out,
            "error": "",
        }
    except Exception as exc:
        return {
            "ok": False,
            "provider": provider,
            "source_lang": norm_src,
            "target_lang": target_lang,
            "sample_in": sample,
            "sample_out": "",
            "error": str(exc),
        }


def translate_srt_content(
    raw_srt: str,
    *,
    source_lang: str = "en",
    target_lang: str = "pt",
    provider: str = "argos_offline",
    google_api_key: str = "",
    openai_api_key: str = "",
    openai_model: str = "gpt-4o-mini",
    deepseek_api_key: str = "",
    deepseek_model: str = "deepseek-chat",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> tuple[str, int]:
    """Translate SRT cues preserving indices, timestamps, tags, and block structure."""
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
    elif provider == "openai_gpt":
        translated = _translate_batch_llm(
            cue_texts,
            eff_source,
            target_lang,
            provider="openai_gpt",
            api_key=openai_api_key,
            model=openai_model or "gpt-4o-mini",
            cancel_check=cancel_check,
            progress_cb=progress_cb,
        )
    elif provider == "deepseek":
        translated = _translate_batch_llm(
            cue_texts,
            eff_source,
            target_lang,
            provider="deepseek",
            api_key=deepseek_api_key,
            model=deepseek_model or "deepseek-chat",
            cancel_check=cancel_check,
            progress_cb=progress_cb,
        )
    else:
        raise ValueError(f"Provedor de tradução inválido: {provider}")

    tgt_base = _normalize_lang_code(target_lang)
    if detected_src and tgt_base and detected_src != tgt_base:
        substantial = [
            (cue_texts[i], translated[i])
            for i in range(len(cue_texts))
            if len(cue_texts[i].strip()) >= 12
        ]
        if len(substantial) >= 2:
            unchanged = sum(1 for a, b in substantial if a.strip() == (b or "").strip())
            detected_out = detect_text_language(translated)
            if unchanged / len(substantial) >= 0.85 and detected_out == detected_src:
                raise RuntimeError(
                    f"A tradução para '{tgt_base.upper()}' manteve o texto original em '{detected_src.upper()}' "
                    f"sem traduzir (motor: {provider})."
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
    shadow_dir: Path | None = None,
    output_dir: Path | str | None = None,
    source_file: str = "",
    source_lang: str = "auto",
    target_lang: str = "pt",
    provider: str = "argos_offline",
    google_api_key: str = "",
    openai_api_key: str = "",
    openai_model: str = "gpt-4o-mini",
    deepseek_api_key: str = "",
    deepseek_model: str = "deepseek-chat",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> dict:
    """Read source subtitle (from Acervo shadow, disk, or DB), translate, and save to ``output_dir`` or Acervo."""
    vpath_str = (lesson_row["video"] or "").strip() if lesson_row else ""
    vp = Path(os.path.abspath(strip_win_long_prefix(vpath_str))) if vpath_str else None
    raw_target = re.sub(r"[^a-zA-Z0-9_-]", "", str(target_lang or "pt").strip().lower()) or "pt"
    clean_target = _normalize_lang_code(raw_target)
    if not clean_target or clean_target == "auto":
        clean_target = "pt"

    chosen_src_path: Path | None = None
    raw_content = ""
    all_tracks = detect_lesson_subtitle_tracks(lesson_row, course_dir=course_dir, shadow_dir=shadow_dir)
    effective_out_dir = output_dir if output_dir is not None else shadow_dir
    clean_src_req = _normalize_lang_code(source_lang)
    used_idx_ocr = False

    if source_file and os.path.isfile(win_long_path(source_file)):
        cand = Path(os.path.abspath(strip_win_long_prefix(source_file)))
        chosen_src_path = cand
    elif vp and os.path.isfile(win_long_path(vp)):
        timed = [t for t in all_tracks if t["ext"] in {".srt", ".vtt"}]
        idx_tracks = [t for t in all_tracks if t["ext"] == ".idx" and t.get("has_paired_sub")]
        if clean_src_req and clean_src_req != "auto":
            # STRICT source_lang match: check text tracks first, then VobSub .idx — NEVER silently grab another language!
            exact_text = [t for t in timed if t["lang"] == clean_src_req]
            if exact_text:
                exact_text.sort(key=lambda t: (0 if not t.get("external") else 1, 0 if t["ext"] == ".vtt" else 1, t["name"].casefold()))
                chosen_src_path = Path(exact_text[0]["path"])
            else:
                exact_idx = [t for t in idx_tracks if t["lang"] == clean_src_req]
                if exact_idx:
                    chosen_src_path = Path(exact_idx[0]["path"])
                else:
                    avail = ", ".join(
                        sorted({f"{(t['lang'] or '?').upper()} ({t['ext']})" for t in [*timed, *idx_tracks]})
                    ) or "nenhuma"
                    raise ValueError(
                        f"Não foi encontrada legenda no idioma de origem '{clean_src_req.upper()}' para esta aula "
                        f"(disponíveis: {avail}). Selecione 'Automático' ou o idioma correto."
                    )
        else:
            non_target = [t for t in timed if t["lang"] != clean_target.lower()]
            non_target.sort(
                key=lambda t: (0 if t["lang"] else 1, 0 if not t.get("external") else 1, t["name"].casefold())
            )
            if non_target:
                chosen_src_path = Path(non_target[0]["path"])
            else:
                non_target_idx = [t for t in idx_tracks if t["lang"] != clean_target.lower()]
                if non_target_idx:
                    chosen_src_path = Path(non_target_idx[0]["path"])
                elif timed:
                    chosen_src_path = Path(timed[0]["path"])
                elif idx_tracks:
                    chosen_src_path = Path(idx_tracks[0]["path"])

    if chosen_src_path and os.path.isfile(win_long_path(chosen_src_path)):
        if chosen_src_path.suffix.lower() == ".idx":
            from vobsub import extract_vobsub_to_srt

            raw_content, _cache_srt, idx_lang = extract_vobsub_to_srt(
                chosen_src_path,
                output_dir=effective_out_dir,
                lang_hint="" if clean_src_req == "auto" else clean_src_req,
                use_cache=True,
                cancel_check=cancel_check,
                progress_cb=(lambda p: progress_cb(min(30.0, p * 0.3))) if progress_cb else None,
            )
            used_idx_ocr = True
            if idx_lang:
                source_lang = idx_lang
        else:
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

    detected_actual = detect_text_language(raw_content)
    if (not source_lang or source_lang == "auto") and detected_actual:
        source_lang = detected_actual
    elif detected_actual and _normalize_lang_code(source_lang) != detected_actual:
        # Guard against mislabeled filename tags (e.g. .srt actually containing Korean text)
        source_lang = detected_actual

    src_label = (source_lang or "auto").upper()
    tgt_label = clean_target.upper()

    def _scaled_progress(pct: float) -> None:
        if not progress_cb:
            return
        if used_idx_ocr:
            progress_cb(min(98.0, 30.0 + pct * 0.68))
        else:
            progress_cb(pct)

    translated_srt, cues_count = translate_srt_content(
        raw_content,
        source_lang=source_lang or "auto",
        target_lang=clean_target,
        provider=provider,
        google_api_key=google_api_key,
        openai_api_key=openai_api_key,
        openai_model=openai_model,
        deepseek_api_key=deepseek_api_key,
        deepseek_model=deepseek_model,
        cancel_check=cancel_check,
        progress_cb=_scaled_progress,
    )

    out_path_str = ""
    if effective_out_dir is not None and str(effective_out_dir).strip():
        target_dir = Path(os.path.abspath(strip_win_long_prefix(str(effective_out_dir))))
        os.makedirs(win_long_path(target_dir), exist_ok=True)
        stem = vp.stem if vp else re.sub(r'[<>:"/\\|?*]', "_", lesson_row["title"] or f"aula-{lesson_row['id']}").strip(". ")
        out_path = target_dir / f"{stem}.{clean_target}.srt"
        with open(win_long_path(out_path), "w", encoding="utf-8") as fh:
            fh.write(translated_srt)
        out_path_str = str(out_path)
    elif vp and os.path.isdir(win_long_path(vp.parent)):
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

    src_note = f"{src_label} (IDX/OCR)" if used_idx_ocr else src_label
    detail = f"Traduzida ({src_note} → {tgt_label}) via {provider} ({cues_count} legendas)"
    if effective_out_dir is not None:
        detail += " • salva no Acervo (pasta externa intacta)"
    return {
        "srt_path": out_path_str,
        "source_lang": (source_lang or "auto").lower(),
        "target_lang": clean_target,
        "provider": provider,
        "used_idx_ocr": used_idx_ocr,
        "content": translated_srt,
        "cues_count": cues_count,
        "detail": detail,
    }
