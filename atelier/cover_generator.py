"""Multi-provider AI & offline cover generator for Ateliê (courses, modules, trails, formations).

Supports:
- **OpenRouter** (unified catalog via free ``/api/v1/images/models`` and ``/api/v1/models``):
  - **2-step smart pipeline**: an OpenRouter LLM reads the course/formation/trail/module metadata
    and real **lesson transcripts / OCR excerpts** from SQLite (same source used by MCP) to write
    a concise PT-BR mini-summary and a bespoke visual prompt with full creative freedom.
  - **Image generation**: automatically uses ``POST /api/v1/images`` for dedicated image models
    (FLUX 3, Seedream, Recraft, GPT Image, Qwen Image, etc.) and ``POST /api/v1/chat/completions``
    with ``modalities: ["image", "text"]`` for multimodal models (Gemini Nano Banana, etc.).
- **Ateliê Offline (Pillow)**, **Pollinations.ai**, **Google Gemini**, **Hugging Face**,
  **OpenAI Images**, and **OpenAI-compatible / SD WebUI local**.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps, UnidentifiedImageError

import app_state

OPENROUTER_API_BASE = "https://openrouter.ai/api/v1"
OPENROUTER_DEFAULT_IMAGE_MODEL = "google/gemini-2.5-flash-image"
OPENROUTER_DEFAULT_LLM_MODEL = "deepseek/deepseek-chat"

_OPENROUTER_CACHE_LOCK = threading.Lock()
_OPENROUTER_CACHE: dict[str, tuple[float, list[dict]]] = {}
_OPENROUTER_CACHE_TTL = 600.0  # 10 minutes

PROVIDERS = {
    "openrouter": {
        "id": "openrouter",
        "label": "OpenRouter (Catálogo LLM + Imagem)",
        "tier": "byok",
        "needs_key": True,
        "default_model": OPENROUTER_DEFAULT_IMAGE_MODEL,
        "default_base_url": OPENROUTER_API_BASE,
        "note": "Acesso unificado a ~70 modelos de imagem (Nano Banana, FLUX 3, Seedream, GPT Image, Recraft) + LLMs para ler transcrições e criar prompts.",
    },
    "local_pillow": {
        "id": "local_pillow",
        "label": "Ateliê Offline (Pillow)",
        "tier": "offline",
        "needs_key": False,
        "default_model": "gradient-geo-v1",
        "default_base_url": "",
        "note": "100% offline, instantâneo e gratuito (zero API externa). Cria capas limpas em degradê geométrico.",
    },
    "pollinations": {
        "id": "pollinations",
        "label": "Pollinations.ai (Grátis / Flux)",
        "tier": "free",
        "needs_key": False,
        "default_model": "flux",
        "default_base_url": "https://image.pollinations.ai",
        "note": "API gratuita sem chave obrigatória (token opcional). Usa Flux via internet.",
    },
    "gemini": {
        "id": "gemini",
        "label": "Google Gemini API (Nano Banana)",
        "tier": "byok",
        "needs_key": True,
        "default_model": "gemini-nano-banana-2.1",
        "default_base_url": "https://generativelanguage.googleapis.com",
        "note": "Requer Gemini API Key do Google AI Studio (possui cota gratuita / créditos).",
    },
    "huggingface": {
        "id": "huggingface",
        "label": "Hugging Face Inference (FLUX)",
        "tier": "byok",
        "needs_key": True,
        "default_model": "black-forest-labs/FLUX.1-schnell",
        "default_base_url": "https://router.huggingface.co/hf-inference/models",
        "note": "Requer Access Token gratuito da Hugging Face com permissão de Inference.",
    },
    "openai": {
        "id": "openai",
        "label": "OpenAI Images (GPT Image / DALL-E)",
        "tier": "byok",
        "needs_key": True,
        "default_model": "gpt-image-1",
        "default_base_url": "https://api.openai.com/v1",
        "note": "Requer OpenAI API Key com créditos ativos.",
    },
    "openai_compatible": {
        "id": "openai_compatible",
        "label": "Compatível OpenAI / SD WebUI Local",
        "tier": "byok",
        "needs_key": False,
        "default_model": "black-forest-labs/flux.1-schnell",
        "default_base_url": "http://127.0.0.1:7860/sdapi/v1/txt2img",
        "note": "Aponte para WebUI Forge/A1111 local (/sdapi/v1/txt2img) ou endpoint /images/generations.",
    },
}

STYLE_PRESETS = {
    "auto": {
        "id": "auto",
        "label": "Livre / Criativo por IA (sem estilo travado)",
        "prompt": "",
    },
    "saas_dark": {
        "id": "saas_dark",
        "label": "Dark Tech / Glassmorphism 3D",
        "prompt": (
            "Modern dark tech SaaS 3D glassmorphism artwork, deep obsidian and indigo backdrop, "
            "subtle neon cyan and violet rim lighting, sleek floating abstract objects, "
            "cinematic studio render, clean composition, no text, no letters, no watermark"
        ),
    },
    "editorial": {
        "id": "editorial",
        "label": "Editorial Minimalista Escuro",
        "prompt": (
            "Minimalist dark editorial illustration, deep slate background, warm amber and crisp white "
            "geometric shapes, museum lighting, ultra clean layout, no text, no typography, no watermark"
        ),
    },
    "cyber_ai": {
        "id": "cyber_ai",
        "label": "Futurista IA & Código",
        "prompt": (
            "Futuristic artificial intelligence neural core artwork, dark midnight background, "
            "glowing indigo holographic nodes, clean minimalist 3D studio lighting, "
            "no text, no words, no watermark"
        ),
    },
    "creative": {
        "id": "creative",
        "label": "Estúdio Criativo 3D Vibrante",
        "prompt": (
            "Clean modern 3D product studio illustration, rich gradients, smooth soft shadows, "
            "centered iconic abstract object on dark surface, no text, no letters, no watermark"
        ),
    },
    "illustration": {
        "id": "illustration",
        "label": "Ilustração Artística / Concept Art",
        "prompt": (
            "Rich expressive digital illustration and concept art, dramatic cinematic lighting, "
            "harmonious color palette suited to the subject, painterly texture, no text, no watermark"
        ),
    },
    "photoreal": {
        "id": "photoreal",
        "label": "Fotografia Editorial / Cinematográfica",
        "prompt": (
            "High-end editorial photography, natural cinematic lighting, shallow depth of field, "
            "authentic atmosphere tailored to the topic, ultra sharp, no text, no watermark"
        ),
    },
}

_PALETTES = [
    ((18, 16, 46), (52, 62, 168), (94, 114, 255)),
    ((15, 23, 42), (22, 78, 115), (56, 189, 248)),
    ((25, 16, 46), (91, 33, 148), (168, 85, 247)),
    ((12, 32, 24), (19, 84, 58), (52, 211, 153)),
    ((32, 21, 17), (108, 60, 42), (229, 156, 115)),
]


def _openrouter_headers(api_key: str = "") -> dict[str, str]:
    headers = {
        "Content-Type": "application/json",
        "HTTP-Referer": "http://127.0.0.1:8765",
        "X-Title": "Atelie Cursos Offline",
        "User-Agent": "Atelie-LMS/2.0",
    }
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    return headers


def _http_get_json(url: str, headers: dict | None = None, timeout: int = 25) -> dict:
    req = urllib.request.Request(url, headers=headers or {"User-Agent": "Atelie-LMS/2.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:350]
        raise ValueError(f"Erro HTTP {exc.code} ao consultar API: {body}") from exc
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        raise ValueError(f"Falha ao consultar API: {exc}") from exc


def _http_json(url: str, payload: dict, headers: dict, timeout: int = 120) -> dict:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:450]
        raise ValueError(f"Erro HTTP {exc.code} da API: {body}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ValueError(f"Falha ao conectar à API: {exc}") from exc


def _safe_float(val, default: float = -1.0) -> float:
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def fetch_openrouter_models(*, kind: str = "all", refresh: bool = False, api_key: str = "") -> dict:
    """Fetch live OpenRouter image generation models (``/images/models``) and LLM models (``/models``).

    Both endpoints are free/public on OpenRouter; passing ``api_key`` is optional.
    Results are cached in memory for 10 minutes unless ``refresh=True``.
    """
    now = time.monotonic()
    hdrs = _openrouter_headers(api_key)
    out: dict[str, list[dict]] = {}

    if kind in {"all", "image"}:
        with _OPENROUTER_CACHE_LOCK:
            cached = _OPENROUTER_CACHE.get("image")
        if not refresh and cached and (now - cached[0]) < _OPENROUTER_CACHE_TTL:
            out["image_models"] = list(cached[1])
        else:
            raw = _http_get_json(f"{OPENROUTER_API_BASE}/images/models", headers=hdrs, timeout=25)
            items: list[dict] = []
            for m in raw.get("data") or []:
                mid = str(m.get("id") or "").strip()
                if not mid:
                    continue
                arch = m.get("architecture") or {}
                out_mods = [str(x).lower() for x in (arch.get("output_modalities") or m.get("output_modalities") or [])]
                in_mods = [str(x).lower() for x in (arch.get("input_modalities") or m.get("input_modalities") or [])]
                # Dedicated image models output only ["image"] and use POST /api/v1/images;
                # multimodal models output ["image", "text"] and use POST /api/v1/chat/completions.
                endpoint_mode = "chat" if ("text" in out_mods and "image" in out_mods) else "images"
                sup = m.get("supported_parameters") or {}
                aspect_ratios = []
                if isinstance(sup, dict):
                    ar = sup.get("aspect_ratio")
                    if isinstance(ar, dict) and isinstance(ar.get("values"), list):
                        aspect_ratios = [str(v) for v in ar["values"]]
                items.append(
                    {
                        "id": mid,
                        "name": str(m.get("name") or mid),
                        "description": str(m.get("description") or "")[:240],
                        "output_modalities": out_mods,
                        "input_modalities": in_mods,
                        "endpoint_mode": endpoint_mode,
                        "aspect_ratios": aspect_ratios,
                        "created": int(m.get("created") or 0),
                    }
                )
            # Prioritize well-known fast/great models at the top, keep newest next
            def _img_sort(it: dict):
                mid = it["id"]
                preferred = [
                    "google/gemini-2.5-flash-image",
                    "google/gemini-3.1-flash-lite-image",
                    "google/gemini-3.1-flash-image",
                    "google/gemini-nano-banana-2.1",
                    "google/gemini-nano-banana-3",
                    "black-forest-labs/flux-3-image-klein",
                    "black-forest-labs/flux-3-1-image",
                    "bytedance-seed/seedream-5-5",
                    "openai/gpt-image-2.6-flare",
                    "openai/gpt-image-2.6-sunburst",
                    "recraft/recraft-v4.1-flash-v2",
                ]
                prio = preferred.index(mid) if mid in preferred else 999
                return (prio, -it["created"], it["name"].lower())

            items.sort(key=_img_sort)
            with _OPENROUTER_CACHE_LOCK:
                _OPENROUTER_CACHE["image"] = (now, items)
            out["image_models"] = items

    if kind in {"all", "llm"}:
        with _OPENROUTER_CACHE_LOCK:
            cached = _OPENROUTER_CACHE.get("llm")
        if not refresh and cached and (now - cached[0]) < _OPENROUTER_CACHE_TTL:
            out["llm_models"] = list(cached[1])
        else:
            raw = _http_get_json(f"{OPENROUTER_API_BASE}/models", headers=hdrs, timeout=25)
            items = []
            for m in raw.get("data") or []:
                mid = str(m.get("id") or "").strip()
                if not mid or mid.startswith("openrouter/auto"):
                    continue
                arch = m.get("architecture") or {}
                out_mods = [str(x).lower() for x in (arch.get("output_modalities") or [])]
                if "text" not in out_mods:
                    continue
                pricing = m.get("pricing") or {}
                p_prompt = _safe_float(pricing.get("prompt"), -1.0)
                p_comp = _safe_float(pricing.get("completion"), -1.0)
                is_free = mid.endswith(":free") or (p_prompt == 0.0 and p_comp == 0.0)
                prompt_per_1m = round(p_prompt * 1_000_000, 3) if p_prompt >= 0 else None
                comp_per_1m = round(p_comp * 1_000_000, 3) if p_comp >= 0 else None
                items.append(
                    {
                        "id": mid,
                        "name": str(m.get("name") or mid),
                        "context_length": int(m.get("context_length") or 0),
                        "is_free": bool(is_free),
                        "prompt_per_1m": prompt_per_1m,
                        "completion_per_1m": comp_per_1m,
                        "created": int(m.get("created") or 0),
                    }
                )

            def _llm_sort(it: dict):
                mid = it["id"]
                preferred = [
                    "deepseek/deepseek-chat",
                    "google/gemini-2.5-flash",
                    "google/gemini-2.0-flash-001",
                    "openai/gpt-4o-mini",
                    "openai/gpt-4.1-mini",
                    "anthropic/claude-3.5-haiku",
                ]
                if mid in preferred:
                    return (0, preferred.index(mid), it["name"].lower())
                if it["is_free"]:
                    return (1, -it["created"], it["name"].lower())
                return (2, it["prompt_per_1m"] if it["prompt_per_1m"] is not None else 9999.0, it["name"].lower())

            items.sort(key=_llm_sort)
            with _OPENROUTER_CACHE_LOCK:
                _OPENROUTER_CACHE["llm"] = (now, items)
            out["llm_models"] = items

    return out


def fetch_openrouter_key_info(api_key: str) -> dict:
    """Return remaining credits and quota metadata for an OpenRouter API key."""
    if not (api_key or "").strip():
        raise ValueError("Configure sua chave API do OpenRouter primeiro.")
    raw = _http_get_json(f"{OPENROUTER_API_BASE}/auth/key", headers=_openrouter_headers(api_key), timeout=15)
    data = raw.get("data") or {}
    return {
        "ok": True,
        "label": str(data.get("label") or ""),
        "limit": data.get("limit"),
        "limit_remaining": data.get("limit_remaining"),
        "usage": data.get("usage", 0),
        "usage_daily": data.get("usage_daily", 0),
        "usage_monthly": data.get("usage_monthly", 0),
        "is_free_tier": bool(data.get("is_free_tier")),
        "free_daily_remaining": (data.get("free_model_daily_requests") or {}).get("remaining"),
    }


def _strip_subtitle_timestamps(text: str) -> str:
    """Convert SRT/VTT/plain text into clean prose lines for compact LLM context."""
    raw = (text or "").replace("\r\n", "\n")
    out: list[str] = []
    for line in raw.splitlines():
        s = line.strip()
        if not s or s.upper() == "WEBVTT":
            continue
        if re.fullmatch(r"\d+", s):
            continue
        if "-->" in s:
            continue
        s = re.sub(r"<[^>]+>", "", s)
        s = re.sub(r"\{\\[^}]*\}", "", s)
        s = re.sub(r"\s+", " ", s).strip()
        if s:
            out.append(s)
    return " ".join(out)


def collect_target_context(connection, kind: str, target_id: int) -> dict:
    """Gather structured course/module/trail/formation metadata and transcript excerpts (same data MCP reads)."""
    ctx = {
        "kind": kind,
        "target_id": int(target_id),
        "title": "",
        "description": "",
        "modules": [],
        "lesson_titles": [],
        "transcript_excerpts": [],
        "prompt_excerpts": [],
        "stats": {"modules": 0, "lessons": 0, "transcripts": 0},
    }
    if not target_id:
        return ctx

    def _add_lessons(rows, *, per_lesson_chars: int = 380, max_lessons_with_tx: int = 8):
        ctx["stats"]["lessons"] += len(rows)
        for row in rows:
            t = str(row["title"] or "").strip()
            if t and len(ctx["lesson_titles"]) < 40:
                ctx["lesson_titles"].append(t)
            if len(ctx["transcript_excerpts"]) < max_lessons_with_tx:
                raw_tx = (row["transcript"] or "").strip()
                if not raw_tx and "visual_text" in row.keys():
                    raw_tx = (row["visual_text"] or "").strip()
                clean = _strip_subtitle_timestamps(raw_tx)
                if clean and len(clean) >= 40:
                    ctx["transcript_excerpts"].append(f"[{t}] {clean[:per_lesson_chars]}")
                    ctx["stats"]["transcripts"] += 1
            if len(ctx["prompt_excerpts"]) < 4:
                pr = str(row["prompt"] or "").strip()
                if pr:
                    ctx["prompt_excerpts"].append(pr[:220])

    if kind == "course":
        crow = connection.execute("SELECT * FROM courses WHERE id=?", (target_id,)).fetchone()
        if not crow:
            return ctx
        ctx["title"] = str(crow["title"] or "")
        ctx["description"] = str(crow["description"] or "")
        mods = connection.execute(
            "SELECT id, title, description FROM modules WHERE course=? ORDER BY position, id", (target_id,)
        ).fetchall()
        ctx["stats"]["modules"] = len(mods)
        ctx["modules"] = [str(m["title"] or "").strip() for m in mods if str(m["title"] or "").strip()][:20]
        lessons = connection.execute(
            """SELECT l.title, l.transcript, l.visual_text, l.prompt
               FROM lessons l JOIN modules m ON m.id=l.module_id
               WHERE l.course=? ORDER BY m.position, m.id, l.position, l.id""",
            (target_id,),
        ).fetchall()
        _add_lessons(lessons)
    elif kind == "module":
        mrow = connection.execute("SELECT * FROM modules WHERE id=?", (target_id,)).fetchone()
        if not mrow:
            return ctx
        crow = connection.execute("SELECT title, description FROM courses WHERE id=?", (mrow["course"],)).fetchone()
        c_title = str(crow["title"] or "") if crow else ""
        ctx["title"] = f"{c_title} — {mrow['title']}" if c_title else str(mrow["title"] or "")
        ctx["description"] = str(mrow["description"] or (crow["description"] if crow else "") or "")
        ctx["stats"]["modules"] = 1
        ctx["modules"] = [str(mrow["title"] or "")]
        lessons = connection.execute(
            "SELECT title, transcript, visual_text, prompt FROM lessons WHERE module_id=? ORDER BY position, id",
            (target_id,),
        ).fetchall()
        _add_lessons(lessons, per_lesson_chars=480, max_lessons_with_tx=8)
    elif kind == "trail":
        trow = connection.execute("SELECT * FROM trails WHERE id=?", (target_id,)).fetchone()
        if not trow:
            return ctx
        ctx["title"] = str(trow["title"] or "")
        ctx["description"] = str(trow["description"] or "")
        courses = connection.execute(
            """SELECT id, title, description FROM courses
               WHERE trail_id=? OR id IN (SELECT course_id FROM trail_courses WHERE trail_id=?)
               ORDER BY position, id""",
            (target_id, target_id),
        ).fetchall()
        ctx["modules"] = [str(c["title"] or "") for c in courses][:20]
        ctx["stats"]["modules"] = len(courses)
        for c in courses[:6]:
            ls = connection.execute(
                "SELECT title, transcript, visual_text, prompt FROM lessons WHERE course=? ORDER BY position, id LIMIT 3",
                (c["id"],),
            ).fetchall()
            _add_lessons(ls, per_lesson_chars=260, max_lessons_with_tx=8)
    elif kind == "formation":
        frow = connection.execute("SELECT * FROM formations WHERE id=?", (target_id,)).fetchone()
        if not frow:
            return ctx
        ctx["title"] = str(frow["title"] or "")
        ctx["description"] = str(frow["description"] or "")
        courses = connection.execute(
            """SELECT c.id, c.title FROM courses c JOIN trails t ON t.id=c.trail_id
               WHERE t.formation=? ORDER BY t.position, c.position, c.id""",
            (target_id,),
        ).fetchall()
        ctx["modules"] = [str(c["title"] or "") for c in courses][:24]
        ctx["stats"]["modules"] = len(courses)
        for c in courses[:6]:
            ls = connection.execute(
                "SELECT title, transcript, visual_text, prompt FROM lessons WHERE course=? ORDER BY position, id LIMIT 2",
                (c["id"],),
            ).fetchall()
            _add_lessons(ls, per_lesson_chars=220, max_lessons_with_tx=8)
    return ctx


def _extract_json_object(raw_text: str) -> dict | None:
    text = (raw_text or "").strip()
    if not text:
        return None
    # Strip markdown code fences if present
    text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*```$", "", text)
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except ValueError:
        pass
    m = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if m:
        try:
            obj = json.loads(m.group(0))
            return obj if isinstance(obj, dict) else None
        except ValueError:
            pass
    return None


def draft_cover_prompt_with_llm(
    *,
    api_key: str,
    llm_model: str = OPENROUTER_DEFAULT_LLM_MODEL,
    title: str = "",
    description: str = "",
    kind: str = "course",
    orientation: str = "landscape",
    style_id: str = "auto",
    custom_style: str = "",
    context: dict | None = None,
) -> dict:
    """Ask an OpenRouter LLM to summarize course content & craft a bespoke image cover prompt."""
    if not (api_key or "").strip():
        raise ValueError("Configure sua chave API do OpenRouter para gerar prompts com LLM.")

    chosen_llm = (llm_model or OPENROUTER_DEFAULT_LLM_MODEL).strip()
    ctx = context or {}
    final_title = (ctx.get("title") or title or "Curso Online").strip()
    final_desc = (ctx.get("description") or description or "").strip()
    aspect_hint = "vertical 9:16 portrait poster" if orientation == "portrait" else "horizontal 16:9 widescreen banner"
    kind_pt = {
        "formation": "formação/portal de cursos",
        "trail": "trilha guiada de aprendizado",
        "course": "curso",
        "module": "sessão/módulo de curso",
    }.get(kind, "curso")

    parts = [f"Tipo: {kind_pt}", f"Título: {final_title}"]
    if final_desc:
        parts.append(f"Descrição: {final_desc[:600]}")
    if ctx.get("modules"):
        parts.append("Módulos/Cursos internos: " + "; ".join(ctx["modules"][:18]))
    if ctx.get("lesson_titles"):
        parts.append("Aulas: " + "; ".join(ctx["lesson_titles"][:28]))
    if ctx.get("transcript_excerpts"):
        parts.append("Trechos reais de transcrição das aulas:\n" + "\n".join(ctx["transcript_excerpts"][:8]))
    if ctx.get("prompt_excerpts"):
        parts.append("Prompts/exercícios usados nas aulas:\n" + "\n".join(ctx["prompt_excerpts"][:3]))

    style_guidance = ""
    preset = STYLE_PRESETS.get(style_id) if style_id else None
    if custom_style and custom_style.strip():
        style_guidance = f"Direção criativa pedida pelo usuário: {custom_style.strip()}"
    elif preset and preset.get("prompt"):
        style_guidance = f"Referência opcional de estética (adapte livremente ao tema): {preset['prompt']}"
    else:
        style_guidance = (
            "Você tem TOTAL liberdade criativa: escolha a direção artística, paleta de cores, iluminação, "
            "técnica (ex.: ilustração editorial, concept art, fotografia cinematográfica, 3D estilizado, "
            "anatomia clássica, arte vetorial, pintura digital, etc.) que MELHOR combine com o assunto real do curso!"
        )

    system_msg = (
        "Você é um diretor de arte especialista em capas de cursos premium. "
        "Analise o conteúdo real do curso (incluindo títulos de aulas e trechos de transcrição) e retorne "
        "EXCLUSIVAMENTE um JSON válido com duas chaves:\n"
        '- "summary": um mini-resumo objetivo em português (1 a 2 frases) explicando o que o curso realmente ensina.\n'
        '- "prompt": um prompt detalhado em INGLÊS (60 a 130 palavras) descrevendo uma capa visual marcante, '
        "original e temática, sem NENHUM texto, letras, palavras, números ou marcas d'água na imagem."
    )
    user_msg = (
        f"Crie uma capa no formato {aspect_hint}.\n"
        f"{style_guidance}\n\n"
        "Conteúdo do curso:\n" + "\n".join(parts)
    )

    payload = {
        "model": chosen_llm,
        "messages": [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": user_msg},
        ],
        "temperature": 0.8,
        "max_tokens": 500,
    }
    res = _http_json(
        f"{OPENROUTER_API_BASE}/chat/completions",
        payload,
        _openrouter_headers(api_key),
        timeout=45,
    )
    msg = ((res.get("choices") or [{}])[0]).get("message") or {}
    raw_content = str(msg.get("content") or "").strip()
    parsed = _extract_json_object(raw_content)

    if parsed and str(parsed.get("prompt") or "").strip():
        summary = str(parsed.get("summary") or "").strip()
        prompt = str(parsed.get("prompt") or "").strip()
    else:
        summary = ""
        prompt = raw_content.strip().strip('"')
        if not prompt:
            raise ValueError(f"O LLM ({chosen_llm}) retornou resposta vazia ao criar o prompt.")

    # Always append safe no-text guardrail if omitted
    if "no text" not in prompt.lower():
        prompt = prompt.rstrip(".") + ", no text, no letters, no typography, no watermark."

    return {
        "ok": True,
        "summary": summary,
        "prompt": prompt,
        "llm_model": chosen_llm,
        "sources_used": ctx.get("stats") or {"modules": 0, "lessons": 0, "transcripts": 0},
    }


def build_cover_prompt(
    title: str,
    description: str = "",
    kind: str = "course",
    style_id: str = "auto",
    custom_style: str = "",
) -> str:
    preset_prompt = "" if (not style_id or style_id == "auto") else STYLE_PRESETS.get(style_id, {}).get("prompt", "")
    style_prompt = (custom_style or "").strip() or preset_prompt
    kind_hint = {
        "formation": "flagship academy portal banner artwork",
        "trail": "guided learning roadmap cover artwork",
        "course": "expressive online course cover artwork",
        "module": "course chapter cover artwork",
    }.get(kind, "course cover artwork")
    topic_text = f"Subject theme: {title.strip()}."
    if description.strip():
        topic_text += f" About: {description.strip()[:280]}."
    if style_prompt:
        return f"{kind_hint}. {topic_text} Aesthetic direction: {style_prompt}"
    return (
        f"Create a striking, original {kind_hint} tailored visually to this topic. "
        f"{topic_text} Choose the most fitting art style, color palette, composition, and lighting for the subject. "
        "Clean visual storytelling, high quality, no text, no letters, no typography, no watermark."
    )


def _dimensions_for_orientation(orientation: str) -> tuple[int, int]:
    return (768, 1344) if orientation == "portrait" else (1344, 768)


def _final_size(orientation: str) -> tuple[int, int]:
    return (607, 1080) if orientation == "portrait" else (1080, 607)


def _validate_base_url(url: str) -> str:
    clean = (url or "").strip().rstrip("/")
    parsed = urlsplit(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Informe uma URL base válida (http:// ou https://).")
    return clean


def _render_pillow_cover(title: str, orientation: str, style_id: str) -> bytes:
    width, height = _final_size(orientation)
    seed = int(hashlib.sha256(f"{title}:{style_id}".encode()).hexdigest()[:8], 16)
    palette = _PALETTES[seed % len(_PALETTES)]
    c_top, c_mid, c_accent = palette

    img = Image.new("RGB", (width, height), c_top)
    draw = ImageDraw.Draw(img)
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(c_top[0] * (1 - t) + c_mid[0] * t)
        g = int(c_top[1] * (1 - t) + c_mid[1] * t)
        b = int(c_top[2] * (1 - t) + c_mid[2] * t)
        draw.line([(0, y), (width, y)], fill=(r, g, b))

    glow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    cx = int(width * (0.28 + (seed % 44) / 100))
    cy = int(height * (0.26 + ((seed >> 4) % 36) / 100))
    radius = int(min(width, height) * 0.42)
    gdraw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=(*c_accent, 115))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(32, min(width, height) // 7)))
    img = Image.alpha_composite(img.convert("RGBA"), glow)

    grid = ImageDraw.Draw(img)
    step = 48
    for x in range(0, width, step):
        grid.line([(x, 0), (x, height)], fill=(255, 255, 255, 14), width=1)
    for y in range(0, height, step):
        grid.line([(0, y), (width, y)], fill=(255, 255, 255, 14), width=1)

    ring_r = int(min(width, height) * 0.22)
    rx, ry = width // 2, int(height * 0.42)
    grid.ellipse((rx - ring_r, ry - ring_r, rx + ring_r, ry + ring_r), outline=(*c_accent, 160), width=4)
    inner_r = int(ring_r * 0.62)
    grid.ellipse((rx - inner_r, ry - inner_r, rx + inner_r, ry + inner_r), outline=(255, 255, 255, 70), width=2)

    ImageFont.load_default()
    out = io.BytesIO()
    img.convert("RGB").save(out, format="WEBP", quality=92)
    return out.getvalue()


def _decode_image_ref(ref: str) -> bytes:
    if not ref:
        raise ValueError("Referência de imagem vazia.")
    if ref.startswith("data:image/") and "," in ref:
        return base64.b64decode(ref.split(",", 1)[1])
    if ref.startswith(("http://", "https://")):
        req = urllib.request.Request(ref, headers={"User-Agent": "Atelie-LMS/2.0"})
        with urllib.request.urlopen(req, timeout=60) as img_resp:
            return img_resp.read()
    return base64.b64decode(ref)


def _generate_openrouter_image(*, prompt: str, orientation: str, api_key: str, model: str) -> bytes:
    if not api_key.strip():
        raise ValueError("Informe sua chave API do OpenRouter em Admin → Sistema & IA.")
    chosen_model = (model or OPENROUTER_DEFAULT_IMAGE_MODEL).strip()
    aspect = "9:16" if orientation == "portrait" else "16:9"
    hdrs = _openrouter_headers(api_key)

    # Determine endpoint mode from cached catalog (if available)
    endpoint_mode = ""
    with _OPENROUTER_CACHE_LOCK:
        cached = _OPENROUTER_CACHE.get("image")
        if cached:
            for item in cached[1]:
                if item["id"] == chosen_model:
                    endpoint_mode = item.get("endpoint_mode", "")
                    break

    if not endpoint_mode:
        # Safe heuristic: Gemini Nano Banana & GPT-5.x image chat models use chat/completions
        low = chosen_model.lower()
        endpoint_mode = "chat" if ("gemini" in low or "nano-banana" in low or "gpt-5" in low) else "images"

    def _call_images_api() -> bytes:
        res = _http_json(
            f"{OPENROUTER_API_BASE}/images",
            {"model": chosen_model, "prompt": prompt, "aspect_ratio": aspect},
            hdrs,
            timeout=120,
        )
        items = res.get("data") or []
        if items and isinstance(items[0], dict):
            if items[0].get("b64_json"):
                return base64.b64decode(items[0]["b64_json"])
            if items[0].get("url"):
                return _decode_image_ref(str(items[0]["url"]))
        raise ValueError("OpenRouter (/api/v1/images) não retornou imagem.")

    def _call_chat_api() -> bytes:
        res = _http_json(
            f"{OPENROUTER_API_BASE}/chat/completions",
            {
                "model": chosen_model,
                "modalities": ["image", "text"],
                "messages": [{"role": "user", "content": prompt}],
                "image_config": {"aspect_ratio": aspect},
            },
            hdrs,
            timeout=120,
        )
        msg = ((res.get("choices") or [{}])[0]).get("message") or {}
        # Standard OpenRouter multimodal image return: message.images[0].image_url.url
        for img_entry in msg.get("images") or []:
            if isinstance(img_entry, dict):
                iu = img_entry.get("image_url")
                url = iu.get("url") if isinstance(iu, dict) else iu
                if url:
                    return _decode_image_ref(str(url))
                if img_entry.get("b64_json"):
                    return base64.b64decode(img_entry["b64_json"])
        # Alternate content list format
        content = msg.get("content")
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and part.get("type") == "image_url":
                    iu = part.get("image_url")
                    url = iu.get("url") if isinstance(iu, dict) else iu
                    if url:
                        return _decode_image_ref(str(url))
        raise ValueError(f"OpenRouter ({chosen_model}) não retornou imagem na resposta.")

    if endpoint_mode == "chat":
        try:
            return _call_chat_api()
        except ValueError as chat_err:
            # Try dedicated /images endpoint as fallback if model routes there
            try:
                return _call_images_api()
            except ValueError:
                raise chat_err
    else:
        try:
            return _call_images_api()
        except ValueError as img_err:
            try:
                return _call_chat_api()
            except ValueError:
                raise img_err


def generate_cover_bytes(
    *,
    provider: str,
    prompt: str,
    title: str,
    orientation: str = "landscape",
    style_id: str = "auto",
    api_key: str = "",
    model: str = "",
    base_url: str = "",
) -> bytes:
    if provider not in PROVIDERS:
        raise ValueError("Provedor de geração inválido.")

    if provider == "openrouter":
        return _generate_openrouter_image(
            prompt=prompt,
            orientation=orientation,
            api_key=api_key,
            model=model,
        )

    if provider == "local_pillow":
        return _render_pillow_cover(title, orientation, style_id)

    w, h = _dimensions_for_orientation(orientation)
    aspect = "9:16" if orientation == "portrait" else "16:9"

    if provider == "pollinations":
        chosen_model = (model or PROVIDERS["pollinations"]["default_model"]).strip()
        encoded = urllib.parse.quote(prompt[:900], safe="")
        seed = int(hashlib.sha256(os.urandom(8)).hexdigest()[:8], 16) % 1000000
        url = (
            f"https://image.pollinations.ai/prompt/{encoded}"
            f"?width={w}&height={h}&model={urllib.parse.quote(chosen_model)}&seed={seed}&nologo=true"
        )
        headers = {"User-Agent": "Atelie-LMS/2.0"}
        if api_key.strip():
            headers["Authorization"] = f"Bearer {api_key.strip()}"
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = resp.read()
                if len(data) < 512:
                    raise ValueError("Pollinations retornou resposta vazia.")
                return data
        except urllib.error.HTTPError as exc:
            raise ValueError(f"Pollinations HTTP {exc.code}: tente outro modelo ou tente novamente.") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ValueError(f"Falha na conexão com Pollinations.ai: {exc}") from exc

    if provider == "gemini":
        if not api_key.strip():
            raise ValueError("Informe sua Gemini API Key em Admin → Sistema & IA.")
        chosen_model = (model or PROVIDERS["gemini"]["default_model"]).strip()
        endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions"
        body = {
            "model": chosen_model,
            "input": prompt,
            "response_format": {
                "type": "image",
                "aspect_ratio": aspect,
                "image_size": "1K",
            },
        }
        res = _http_json(
            endpoint,
            body,
            {
                "x-goog-api-key": api_key.strip(),
                "Api-Revision": "2026-05-20",
            },
        )
        outputs = res.get("outputs") or []
        for out in reversed(outputs):
            if isinstance(out, dict) and out.get("type") == "image" and out.get("data"):
                return base64.b64decode(out["data"])
        output_img = res.get("output_image")
        if isinstance(output_img, dict) and output_img.get("data"):
            return base64.b64decode(output_img["data"])
        raise ValueError("A API Gemini não retornou imagem na resposta.")

    if provider == "huggingface":
        if not api_key.strip():
            raise ValueError("Informe seu Token Hugging Face em Admin → Sistema & IA.")
        chosen_model = (model or PROVIDERS["huggingface"]["default_model"]).strip()
        endpoint = f"https://router.huggingface.co/hf-inference/models/{urllib.parse.quote(chosen_model, safe='/')}"
        req = urllib.request.Request(
            endpoint,
            data=json.dumps(
                {
                    "inputs": prompt,
                    "parameters": {"width": w, "height": h, "num_inference_steps": 4},
                }
            ).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {api_key.strip()}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            body_txt = exc.read().decode("utf-8", errors="replace")[:300]
            raise ValueError(f"Hugging Face HTTP {exc.code}: {body_txt}") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ValueError(f"Falha ao conectar ao Hugging Face: {exc}") from exc

    if provider == "openai":
        if not api_key.strip():
            raise ValueError("Informe sua OpenAI API Key em Admin → Sistema & IA.")
        chosen_model = (model or PROVIDERS["openai"]["default_model"]).strip()
        size = "1024x1536" if orientation == "portrait" else "1536x1024"
        if chosen_model == "dall-e-3":
            size = "1024x1792" if orientation == "portrait" else "1792x1024"
        res = _http_json(
            "https://api.openai.com/v1/images/generations",
            {"model": chosen_model, "prompt": prompt, "n": 1, "size": size},
            {"Authorization": f"Bearer {api_key.strip()}"},
        )
        item = (res.get("data") or [{}])[0]
        if item.get("b64_json"):
            return base64.b64decode(item["b64_json"])
        if item.get("url"):
            with urllib.request.urlopen(item["url"], timeout=60) as img_resp:
                return img_resp.read()
        raise ValueError("OpenAI não retornou dados da imagem.")

    # openai_compatible (A1111/Forge OR OpenAI /images/generations)
    clean_base = _validate_base_url(base_url or PROVIDERS["openai_compatible"]["default_base_url"])
    headers = {}
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    if clean_base.endswith("/txt2img"):
        res = _http_json(
            clean_base,
            {
                "prompt": prompt,
                "width": 768 if orientation == "portrait" else 1024,
                "height": 1024 if orientation == "portrait" else 576,
                "steps": 20,
            },
            headers,
        )
        imgs = res.get("images") or []
        if imgs:
            return base64.b64decode(imgs[0])
        raise ValueError("Endpoint SD WebUI não retornou imagem.")

    endpoint = clean_base if clean_base.endswith("/images/generations") else f"{clean_base}/images/generations"
    chosen_model = (model or PROVIDERS["openai_compatible"]["default_model"]).strip()
    size = "1024x1536" if orientation == "portrait" else "1536x1024"
    res = _http_json(
        endpoint,
        {"model": chosen_model, "prompt": prompt, "n": 1, "size": size, "response_format": "b64_json"},
        headers,
    )
    item = (res.get("data") or [{}])[0]
    if item.get("b64_json"):
        return base64.b64decode(item["b64_json"])
    if item.get("url"):
        with urllib.request.urlopen(item["url"], timeout=60) as img_resp:
            return img_resp.read()
    raise ValueError("Endpoint compatível não retornou imagem.")


def save_generated_cover_webp(raw_bytes: bytes, orientation: str, media_dir=None) -> str:
    size = _final_size(orientation)
    dest_dir = media_dir if media_dir is not None else app_state.MEDIA
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw_bytes)) as img:
            fitted = ImageOps.fit(img.convert("RGB"), size, Image.Resampling.LANCZOS)
            target = (dest_dir / f"{uuid4().hex}.webp").resolve()
            fitted.save(target, format="WEBP", quality=90)
            return str(target)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError("A imagem retornada não pôde ser processada como capa válida.") from exc
