"""Multi-provider AI & offline cover generator for Ateliê (courses, modules, trails, formations)."""

import base64
import hashlib
import io
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps, UnidentifiedImageError

from app_state import MEDIA

PROVIDERS = {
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
        "label": "Compatível OpenAI / OpenRouter / SD WebUI Local",
        "tier": "byok",
        "needs_key": False,
        "default_model": "black-forest-labs/flux.1-schnell",
        "default_base_url": "http://127.0.0.1:7860/sdapi/v1/txt2img",
        "note": "Aponte para WebUI Forge/A1111 local (/sdapi/v1/txt2img) ou endpoint /images/generations.",
    },
}

STYLE_PRESETS = {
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
}

_PALETTES = [
    ((18, 16, 46), (52, 62, 168), (94, 114, 255)),
    ((15, 23, 42), (22, 78, 115), (56, 189, 248)),
    ((25, 16, 46), (91, 33, 148), (168, 85, 247)),
    ((12, 32, 24), (19, 84, 58), (52, 211, 153)),
    ((32, 21, 17), (108, 60, 42), (229, 156, 115)),
]


def build_cover_prompt(
    title: str,
    description: str = "",
    kind: str = "course",
    style_id: str = "saas_dark",
    custom_style: str = "",
) -> str:
    style_prompt = custom_style.strip() or STYLE_PRESETS.get(style_id, STYLE_PRESETS["saas_dark"])["prompt"]
    kind_hint = {
        "formation": "flagship academy portal banner",
        "trail": "guided learning roadmap illustration",
        "course": "online course cover artwork",
        "module": "course module chapter cover",
    }.get(kind, "course cover artwork")
    topic_text = f"Subject theme: {title.strip()}."
    if description.strip():
        topic_text += f" Context: {description.strip()[:220]}."
    return f"{kind_hint}. {topic_text} Style: {style_prompt}"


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

    font = ImageFont.load_default()
    out = io.BytesIO()
    img.convert("RGB").save(out, format="WEBP", quality=92)
    return out.getvalue()


def _http_json(url: str, payload: dict, headers: dict, timeout: int = 90) -> dict:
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
        body = exc.read().decode("utf-8", errors="replace")[:350]
        raise ValueError(f"Erro HTTP {exc.code} da API de imagem: {body}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise ValueError(f"Falha ao conectar à API de imagem: {exc}") from exc


def generate_cover_bytes(
    *,
    provider: str,
    prompt: str,
    title: str,
    orientation: str = "landscape",
    style_id: str = "saas_dark",
    api_key: str = "",
    model: str = "",
    base_url: str = "",
) -> bytes:
    if provider not in PROVIDERS:
        raise ValueError("Provedor de geração inválido.")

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
            {"prompt": prompt, "width": 768 if orientation == "portrait" else 1024, "height": 1024 if orientation == "portrait" else 576, "steps": 20},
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


def save_generated_cover_webp(raw_bytes: bytes, orientation: str) -> str:
    size = _final_size(orientation)
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw_bytes)) as img:
            fitted = ImageOps.fit(img.convert("RGB"), size, Image.Resampling.LANCZOS)
            target = (MEDIA / f"{uuid4().hex}.webp").resolve()
            fitted.save(target, format="WEBP", quality=90)
            return str(target)
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError("A imagem retornada não pôde ser processada como capa válida.") from exc
