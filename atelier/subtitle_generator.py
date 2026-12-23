"""Local subtitle (.srt) generation via AutoSubs CLI, hardware-aware whisper.cpp GPU, or faster-whisper."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Callable

from fs_sync import strip_win_long_prefix, win_long_path
from gpu_backend import (
    detect_gpu_hardware,
    ensure_gpu_dependencies,
    ensure_vad_model,
    ensure_whisper_cpp_model,
    find_whisper_cpp_exe,
    get_gpu_status,
)
from media_jobs import inspect_video

AUTOSUBS_RELEASES_URL = "https://github.com/tmoroney/auto-subs/releases"

AUTOSUBS_MODELS = [
    {"id": "tiny", "label": "Whisper Tiny (~80 MB · Rápido)"},
    {"id": "tiny.en", "label": "Whisper Tiny EN (~80 MB · Inglês)"},
    {"id": "base", "label": "Whisper Base (~150 MB)"},
    {"id": "base.en", "label": "Whisper Base EN (~150 MB · Inglês)"},
    {"id": "small", "label": "Whisper Small (~480 MB · Recomendado)"},
    {"id": "small.en", "label": "Whisper Small EN (~480 MB · Inglês)"},
    {"id": "medium", "label": "Whisper Medium (~1.5 GB)"},
    {"id": "medium.en", "label": "Whisper Medium EN (~1.5 GB · Inglês)"},
    {"id": "large-v3-turbo", "label": "Whisper Large v3 Turbo (~1.6 GB)"},
    {"id": "large-v3", "label": "Whisper Large v3 (~3.1 GB · Máxima precisão)"},
    {"id": "parakeet", "label": "Parakeet v3 ONNX (~700 MB · 25 idiomas EU)"},
    {"id": "orukeet", "label": "Orukeet ONNX (~672 MB · Rápido EU)"},
    {"id": "moonshine-tiny", "label": "Moonshine Tiny (~60 MB · Ultra leve)"},
    {"id": "moonshine-base", "label": "Moonshine Base (~200 MB · Inglês)"},
    {"id": "sense-voice", "label": "SenseVoice (~230 MB · CJK/EN)"},
    {"id": "canary", "label": "Canary 1B v2 (~1 GB · 25 idiomas EU)"},
    {"id": "cohere", "label": "Cohere Transcribe (~2 GB · 14 idiomas)"},
    {"id": "gigaam-v4-ctc", "label": "GigaAM v4 CTC (RU/EN)"},
]

_WHISPER_MODELS = {
    "tiny",
    "tiny.en",
    "base",
    "base.en",
    "small",
    "small.en",
    "medium",
    "medium.en",
    "large-v3",
    "large-v3-turbo",
}

_SRT_CUE_HINT_RE = re.compile(r"\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}")
_MODEL_CACHE: dict[tuple[str, str, str], object] = {}
_MODEL_CACHE_LOCK = threading.Lock()


def _no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def _detect_cuda_available() -> bool:
    try:
        import ctranslate2

        return int(ctranslate2.get_cuda_device_count()) > 0
    except Exception:
        return False


def _resolve_use_gpu(gpu_mode: str = "auto") -> tuple[bool, dict]:
    """Resolve whether GPU acceleration should be used given ``gpu_mode`` ('auto', 'gpu', 'cpu')."""
    hw = detect_gpu_hardware()
    mode = str(gpu_mode or "auto").strip().lower()
    if mode == "cpu":
        return False, hw
    if mode == "gpu":
        return True, hw
    return bool(hw.get("has_gpu")), hw


def detect_autosubs_exe(configured_path: str = "") -> str:
    """Locate AutoSubs.exe / autosubs CLI binary on the local machine."""
    candidates: list[str] = []
    if configured_path and configured_path.strip():
        candidates.append(configured_path.strip().strip('"'))
    env_exe = os.environ.get("ATELIER_AUTOSUBS_EXE", "").strip().strip('"')
    if env_exe:
        candidates.append(env_exe)

    for cmd_name in ("autosubs", "AutoSubs.exe", "autosubs.exe"):
        found = shutil.which(cmd_name)
        if found:
            candidates.append(found)

    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", "")
        prog_files = os.environ.get("ProgramFiles", "")
        prog_x86 = os.environ.get("ProgramFiles(x86)", "")
        for base in (local_app, prog_files, prog_x86):
            if not base:
                continue
            candidates.extend(
                [
                    str(Path(base) / "AutoSubs" / "AutoSubs.exe"),
                    str(Path(base) / "AutoSubs" / "autosubs.exe"),
                    str(Path(base) / "Programs" / "AutoSubs" / "AutoSubs.exe"),
                    str(Path(base) / "Programs" / "auto-subs" / "AutoSubs.exe"),
                    str(Path(base) / "auto-subs" / "autosubs.exe"),
                ]
            )

    repo_root = Path(__file__).resolve().parent.parent
    candidates.extend(
        [
            str(repo_root / "auto-subs-main" / "AutoSubs-App" / "src-tauri" / "target" / "release" / "autosubs.exe"),
            str(repo_root / "auto-subs-main" / "AutoSubs-App" / "src-tauri" / "target" / "debug" / "autosubs.exe"),
        ]
    )

    for raw in candidates:
        if not raw:
            continue
        try:
            p = Path(raw).expanduser()
            if p.is_file():
                return str(p.resolve())
        except OSError:
            continue
    return ""


def test_autosubs_exe(configured_path: str = "") -> dict:
    """Verify whether the AutoSubs CLI responds to --version and include detected GPU info."""
    gpu_info = get_gpu_status()
    exe = detect_autosubs_exe(configured_path)
    if not exe:
        return {
            "ok": False,
            "exe_path": "",
            "version": "",
            "gpu": gpu_info,
            "error": (
                "AutoSubs.exe não encontrado neste PC. Baixe em Releases ou informe o caminho manualmente "
                f"(o motor integrado whisper.cpp [{gpu_info['recommended_backend'].upper()}] / faster-whisper continua disponível automaticamente)."
            ),
        }
    try:
        proc = subprocess.run(
            [exe, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            check=False,
            creationflags=_no_window_flags(),
        )
        out = (proc.stdout or proc.stderr or "").strip()
        if proc.returncode == 0:
            return {"ok": True, "exe_path": exe, "version": out or "OK", "gpu": gpu_info, "error": ""}
        return {
            "ok": False,
            "exe_path": exe,
            "version": "",
            "gpu": gpu_info,
            "error": out or f"AutoSubs retornou código {proc.returncode}.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"ok": False, "exe_path": exe, "version": "", "gpu": gpu_info, "error": str(exc)}


def format_srt_timestamp(seconds: float) -> str:
    whole = int(round(max(0.0, float(seconds)) * 1000))
    minutes, remainder = divmod(whole, 60000)
    secs, millis = divmod(remainder, 1000)
    return f"{minutes // 60:02d}:{minutes % 60:02d}:{secs:02d},{millis:03d}"


def build_output_srt_path(
    video_path: Path,
    lang: str = "",
    *,
    output_dir: Path | str | None = None,
) -> Path:
    """Build target .srt path in output_dir (Acervo shadow for external courses) or next to video."""
    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", str(lang or "").strip().lower()).split("-")[0].split("_")[0]
    filename = f"{video_path.stem}.{clean_lang}.srt" if (clean_lang and clean_lang != "auto") else f"{video_path.stem}.srt"
    if output_dir is not None and str(output_dir).strip():
        target_dir = Path(os.path.abspath(strip_win_long_prefix(str(output_dir))))
        return target_dir / filename
    return video_path.with_name(filename)


def _parse_autosubs_error(stderr_text: str, returncode: int) -> str:
    raw = (stderr_text or "").strip()
    for line in reversed(raw.splitlines()):
        s = line.strip()
        if s.startswith("{") and s.endswith("}"):
            try:
                obj = json.loads(s)
                if isinstance(obj, dict) and obj.get("error"):
                    return str(obj["error"])
            except ValueError:
                pass
    return raw[-500:] if raw else f"AutoSubs CLI falhou (código {returncode})."


def _parse_autosubs_progress_line(line: str) -> float | None:
    m = re.search(r"(\d{1,3}(?:\.\d+)?)\s*%", line or "")
    if not m:
        return None
    try:
        val = float(m.group(1))
        if 0.0 <= val <= 100.0:
            return val
    except ValueError:
        return None
    return None


def _generate_with_autosubs(
    video_path: Path,
    output_srt: Path,
    exe_path: str,
    model: str = "small",
    lang: str = "",
    *,
    density: str = "standard",
    diarize: bool = False,
    max_speakers: int | None = None,
    use_vad: bool = True,
    use_gpu: bool | None = None,
    prompt: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> str:
    """Invoke AutoSubs CLI following auto-subs-main/CLI.md specification."""
    os.makedirs(win_long_path(output_srt.parent), exist_ok=True)
    cmd = [
        exe_path,
        str(video_path),
        "--model",
        (model or "small").strip(),
        "-f",
        "srt",
        "-o",
        str(output_srt),
    ]
    if use_gpu is True:
        cmd.append("--gpu")
    elif use_gpu is False:
        cmd.append("--no-gpu")
    clean_lang = str(lang or "").strip()
    if clean_lang and clean_lang.lower() != "auto":
        cmd.extend(["--lang", clean_lang.split("-")[0].lower()])
    if density in {"less", "standard", "more", "single"}:
        cmd.extend(["--density", density])
    if not use_vad:
        cmd.append("--no-vad")
    if diarize:
        cmd.append("--diarize")
        if max_speakers and int(max_speakers) > 0:
            cmd.extend(["--max-speakers", str(int(max_speakers))])
    if prompt and prompt.strip():
        cmd.extend(["--prompt", prompt.strip()])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=3600,
        check=False,
        creationflags=_no_window_flags(),
    )
    if cancel_check and cancel_check():
        raise InterruptedError("Processamento cancelado pelo administrador.")

    if proc.returncode != 0:
        raise RuntimeError(_parse_autosubs_error(proc.stderr or proc.stdout, proc.returncode))

    if progress_cb:
        for line in (proc.stderr or "").splitlines():
            pct = _parse_autosubs_progress_line(line)
            if pct is not None:
                progress_cb(min(98.0, pct))

    if os.path.isfile(win_long_path(output_srt)):
        with open(win_long_path(output_srt), "r", encoding="utf-8-sig", errors="replace") as fh:
            content = fh.read().strip()
        if content:
            return content

    stdout_text = (proc.stdout or "").strip()
    if _SRT_CUE_HINT_RE.search(stdout_text):
        with open(win_long_path(output_srt), "w", encoding="utf-8") as fh:
            fh.write(stdout_text + "\n")
        return stdout_text

    raise RuntimeError("AutoSubs concluiu sem gerar conteúdo .srt válido.")


def _get_cached_whisper_model(model_name: str):
    """Load and cache faster-whisper WhisperModel across batch jobs for speed."""
    from faster_whisper import WhisperModel

    data = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
    local_tiny = Path(os.environ.get("ATELIER_WHISPER_MODEL", str(data / "modelos" / "whisper-tiny")))
    chosen = model_name if model_name in _WHISPER_MODELS else "small"

    use_local_tiny = chosen == "tiny" and local_tiny.is_dir() and any(local_tiny.iterdir())
    model_source = str(local_tiny) if use_local_tiny else chosen

    # Prefer CUDA float16 when available; fall back cleanly to CPU int8
    has_cuda = _detect_cuda_available()
    device_plans = [("cuda", "float16"), ("cpu", "int8")] if has_cuda else [("cpu", "int8")]

    with _MODEL_CACHE_LOCK:
        for device, compute_type in device_plans:
            key = (model_source, device, compute_type)
            if key in _MODEL_CACHE:
                return _MODEL_CACHE[key]

        last_exc: Exception | None = None
        for device, compute_type in device_plans:
            key = (model_source, device, compute_type)
            try:
                kwargs = {"device": device, "compute_type": compute_type}
                if use_local_tiny:
                    kwargs["local_files_only"] = True
                model = WhisperModel(model_source, **kwargs)
                _MODEL_CACHE[key] = model
                return model
            except Exception as exc:
                last_exc = exc

        # Final fallback to local offline tiny if download/model failed
        if not use_local_tiny and local_tiny.is_dir() and any(local_tiny.iterdir()):
            fallback_key = (str(local_tiny), "cpu", "int8")
            if fallback_key in _MODEL_CACHE:
                return _MODEL_CACHE[fallback_key]
            model = WhisperModel(str(local_tiny), device="cpu", compute_type="int8", local_files_only=True)
            _MODEL_CACHE[fallback_key] = model
            return model

        if last_exc is not None:
            raise last_exc
        raise RuntimeError(f"Não foi possível carregar o modelo Whisper '{chosen}'.")


def _wrap_caption_text(text: str, max_chars_per_line: int = 42, max_lines: int = 2) -> str:
    """Wrap subtitle text cleanly like AutoSubs caption formatting."""
    clean = " ".join((text or "").strip().split())
    if not clean or len(clean) <= max_chars_per_line:
        return clean
    words = clean.split(" ")
    lines: list[str] = []
    cur = ""
    for word in words:
        candidate = f"{cur} {word}".strip()
        if cur and len(candidate) > max_chars_per_line:
            lines.append(cur)
            cur = word
        else:
            cur = candidate
    if cur:
        lines.append(cur)
    if len(lines) <= max_lines:
        return "\n".join(lines)
    kept = lines[: max_lines - 1]
    kept.append(" ".join(lines[max_lines - 1 :]))
    return "\n".join(kept)


def _generate_with_faster_whisper(
    video_path: Path,
    output_srt: Path,
    model_name: str = "small",
    lang: str = "",
    *,
    output_dir: Path | str | None = None,
    use_vad: bool = True,
    prompt: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> tuple[str, Path, str]:
    import numpy as np
    from imageio_ffmpeg import get_ffmpeg_exe

    whisper_model = _get_cached_whisper_model(model_name)
    ffmpeg = os.environ.get("ATELIER_FFMPEG") or get_ffmpeg_exe()
    duration = max(1.0, float(inspect_video(str(video_path)) or 0.0))
    clean_lang = str(lang or "").strip()
    whisper_lang = None if (not clean_lang or clean_lang.lower() == "auto") else clean_lang.split("-")[0].lower()

    blocks: list[str] = []
    cue_idx = 1
    chunk_secs = 300
    total_chunks = max(1, int(duration // chunk_secs) + 1)
    detected_lang = ""

    for chunk_no, offset in enumerate(range(0, int(duration) + 1, chunk_secs), 1):
        if cancel_check and cancel_check():
            raise InterruptedError("Processamento cancelado pelo administrador.")
        result = subprocess.run(
            [
                ffmpeg,
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-ss",
                str(offset),
                "-i",
                str(video_path),
                "-t",
                str(chunk_secs),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "f32le",
                "pipe:1",
            ],
            capture_output=True,
            timeout=600,
            check=True,
            creationflags=_no_window_flags(),
        )
        audio = np.frombuffer(result.stdout, dtype="<f4")
        if audio.size:
            transcribe_kwargs = {
                "vad_filter": bool(use_vad),
                "language": whisper_lang or (detected_lang or None),
            }
            if prompt and prompt.strip():
                transcribe_kwargs["initial_prompt"] = prompt.strip()
            segments, info = whisper_model.transcribe(audio, **transcribe_kwargs)
            if not detected_lang and info is not None:
                cand_lang = str(getattr(info, "language", "") or "").strip().lower().split("-")[0]
                if cand_lang:
                    detected_lang = cand_lang
            for seg in segments:
                txt = _wrap_caption_text(seg.text)
                if not txt:
                    continue
                start_s = format_srt_timestamp(offset + seg.start)
                end_s = format_srt_timestamp(offset + seg.end)
                blocks.append(f"{cue_idx}\n{start_s} --> {end_s}\n{txt}")
                cue_idx += 1
        if progress_cb:
            progress_cb(min(95.0, (chunk_no / total_chunks) * 90.0))

    final_output_srt = output_srt
    if not detected_lang:
        from subtitle_translator import detect_text_language

        detected_lang = detect_text_language("\n\n".join(blocks))
    if (not clean_lang or clean_lang.lower() == "auto") and detected_lang:
        final_output_srt = build_output_srt_path(video_path, lang=detected_lang, output_dir=output_dir)

    srt_content = (
        ("\n\n".join(blocks) + "\n")
        if blocks
        else "1\n00:00:00,000 --> 00:00:02,000\n[Sem fala detectada]\n"
    )
    os.makedirs(win_long_path(final_output_srt.parent), exist_ok=True)
    with open(win_long_path(final_output_srt), "w", encoding="utf-8") as fh:
        fh.write(srt_content)
    return srt_content, final_output_srt, detected_lang


def _parse_whisper_cpp_device(stderr_text: str) -> str:
    """Extract GPU device name logged by whisper.cpp (Vulkan or CUDA) from stderr."""
    text = stderr_text or ""
    m_vk = re.search(r"ggml_vulkan:\s*\d+\s*=\s*([^\r\n(]+)", text)
    if m_vk:
        return f"Vulkan: {m_vk.group(1).strip()}"
    m_cuda = re.search(r"ggml_cuda_init:.*Device\s+\d+:\s*([^\r\n,]+)", text)
    if m_cuda:
        return f"CUDA: {m_cuda.group(1).strip()}"
    m_back = re.search(r"using\s+(Vulkan|CUDA)\d*\s+backend", text, re.IGNORECASE)
    if m_back:
        return m_back.group(1)
    return ""


def _parse_whisper_cpp_lang(stderr_text: str) -> str:
    m = re.search(r"auto-detected language:\s*([a-z]{2})", stderr_text or "", re.IGNORECASE)
    return m.group(1).lower() if m else ""


def _generate_with_whisper_cpp(
    video_path: Path,
    output_srt: Path,
    model_name: str = "small",
    lang: str = "",
    *,
    output_dir: Path | str | None = None,
    use_gpu: bool = True,
    use_vad: bool = True,
    prompt: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> tuple[str, Path, str, str]:
    """Generate .srt using hardware-matched prebuilt whisper.cpp (Vulkan for AMD/Intel, CUDA for NVIDIA)."""
    from imageio_ffmpeg import get_ffmpeg_exe

    chosen_model = model_name if model_name in _WHISPER_MODELS else "small"
    target_backend = None if use_gpu else "cpu"

    if progress_cb:
        progress_cb(5.0)
    if not use_gpu:
        existing_any = find_whisper_cpp_exe("vulkan") or find_whisper_cpp_exe("cuda") or find_whisper_cpp_exe("cpu")
        if existing_any:
            dep = {"exe_path": existing_any, "backend": "cpu", "gpu_name": "CPU"}
        else:
            dep = ensure_gpu_dependencies(backend="cpu")
    else:
        dep = ensure_gpu_dependencies(backend=target_backend)
    exe_path = dep.get("exe_path") or ""
    if not exe_path or not Path(exe_path).is_file():
        raise RuntimeError(dep.get("message") or "whisper-cli.exe indisponível.")
    backend_used = str(dep.get("backend") or "cpu")

    if cancel_check and cancel_check():
        raise InterruptedError("Processamento cancelado pelo administrador.")

    if progress_cb:
        progress_cb(12.0)
    model_path = ensure_whisper_cpp_model(chosen_model)

    vad_path = ""
    if use_vad:
        vad_path = ensure_vad_model()

    if cancel_check and cancel_check():
        raise InterruptedError("Processamento cancelado pelo administrador.")

    ffmpeg = os.environ.get("ATELIER_FFMPEG") or get_ffmpeg_exe()
    clean_lang = str(lang or "").strip()
    wlang = "auto" if (not clean_lang or clean_lang.lower() == "auto") else clean_lang.split("-")[0].lower()

    with tempfile.TemporaryDirectory(prefix="atelie-wcpp-") as tmp_dir:
        tmp = Path(tmp_dir)
        wav_path = tmp / "audio.wav"
        out_prefix = tmp / "subtitle"
        temp_srt = tmp / "subtitle.srt"

        if progress_cb:
            progress_cb(20.0)
        ff_proc = subprocess.run(
            [
                ffmpeg,
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-y",
                "-i",
                str(video_path),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-c:a",
                "pcm_s16le",
                str(wav_path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=900,
            check=False,
            creationflags=_no_window_flags(),
        )
        if ff_proc.returncode != 0 or not wav_path.is_file():
            raise RuntimeError(f"FFmpeg falhou ao extrair áudio: {(ff_proc.stderr or '').strip()[-300:]}")

        if cancel_check and cancel_check():
            raise InterruptedError("Processamento cancelado pelo administrador.")

        cmd = [
            exe_path,
            "-m",
            model_path,
            "-f",
            str(wav_path),
            "-osrt",
            "-of",
            str(out_prefix),
            "-l",
            wlang,
            "-ml",
            "42",
        ]
        if not use_gpu:
            cmd.append("--no-gpu")
        if vad_path:
            cmd.extend(["--vad", "--vad-model", vad_path])
        if prompt and prompt.strip():
            cmd.extend(["--prompt", prompt.strip()])

        if progress_cb:
            progress_cb(35.0)
        proc = subprocess.run(
            cmd,
            cwd=str(Path(exe_path).parent),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3600,
            check=False,
            creationflags=_no_window_flags(),
        )
        if cancel_check and cancel_check():
            raise InterruptedError("Processamento cancelado pelo administrador.")

        stderr_text = proc.stderr or ""
        if proc.returncode != 0:
            raise RuntimeError(
                f"whisper.cpp ({backend_used}) falhou (código {proc.returncode}): "
                f"{(stderr_text or proc.stdout or '').strip()[-400:]}"
            )

        if not temp_srt.is_file():
            raise RuntimeError("whisper.cpp concluiu sem gerar arquivo .srt.")

        content = temp_srt.read_text(encoding="utf-8-sig", errors="replace").strip()
        if not content:
            content = "1\n00:00:00,000 --> 00:00:02,000\n[Sem fala detectada]\n"
        else:
            content = content + "\n"

        detected_lang = "" if wlang != "auto" else _parse_whisper_cpp_lang(stderr_text)
        if not detected_lang and wlang == "auto":
            from subtitle_translator import detect_text_language

            detected_lang = detect_text_language(content)

        final_output_srt = output_srt
        if wlang == "auto" and detected_lang:
            final_output_srt = build_output_srt_path(video_path, lang=detected_lang, output_dir=output_dir)

        os.makedirs(win_long_path(final_output_srt.parent), exist_ok=True)
        with open(win_long_path(final_output_srt), "w", encoding="utf-8") as fh:
            fh.write(content)

        if use_gpu:
            dev_label = _parse_whisper_cpp_device(stderr_text) or (
                f"{backend_used.upper()} ({dep.get('gpu_name') or 'GPU'})"
            )
        else:
            dev_label = "CPU"
        return content, final_output_srt, (detected_lang or ("" if wlang == "auto" else wlang)), dev_label


def generate_subtitle_for_video(
    video_path: Path | str,
    *,
    exe_path: str = "",
    model: str = "small",
    lang: str = "",
    output_dir: Path | str | None = None,
    allow_fallback: bool = True,
    density: str = "standard",
    diarize: bool = False,
    max_speakers: int | None = None,
    use_vad: bool = True,
    gpu_mode: str = "auto",
    engine_preference: str = "auto",
    prompt: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> dict:
    """Generate a .srt subtitle via AutoSubs CLI, hardware-aware whisper.cpp GPU, or faster-whisper.

    Hardware routing when ``gpu_mode`` is ``'auto'`` or ``'gpu'``:
    - **AMD / Intel GPU**: AutoSubs (``--gpu`` / Vulkan) or ``whisper.cpp`` Vulkan (no CUDA/ROCm needed).
    - **NVIDIA GPU**: AutoSubs (``--gpu``) or ``whisper.cpp`` CUDA / ``faster-whisper`` CUDA.
    - **CPU**: CPU fallback.

    When ``output_dir`` is provided (e.g. Acervo shadow directory for external courses),
    the generated .srt is written strictly inside ``output_dir`` without touching the
    original video folder.
    """
    vp = Path(os.path.abspath(strip_win_long_prefix(str(video_path))))
    if not os.path.isfile(win_long_path(vp)):
        raise FileNotFoundError(f"Arquivo de vídeo não encontrado: {vp}")

    use_gpu, hw = _resolve_use_gpu(gpu_mode)
    pref = str(engine_preference or "auto").strip().lower()
    output_srt = build_output_srt_path(vp, lang=lang, output_dir=output_dir)
    detected_exe = detect_autosubs_exe(exe_path)
    autosubs_err = ""
    wcpp_err = ""

    # 1) AutoSubs CLI (supports Vulkan on AMD RX 5700 / GPU on NVIDIA via --gpu)
    if pref in {"auto", "autosubs"}:
        if detected_exe:
            try:
                if progress_cb:
                    progress_cb(12.0)
                content = _generate_with_autosubs(
                    vp,
                    output_srt,
                    detected_exe,
                    model=model,
                    lang=lang,
                    density=density,
                    diarize=diarize,
                    max_speakers=max_speakers,
                    use_vad=use_vad,
                    use_gpu=use_gpu,
                    prompt=prompt,
                    cancel_check=cancel_check,
                    progress_cb=progress_cb,
                )
                final_srt = output_srt
                clean_req = str(lang or "").strip().lower()
                detected_lang = ""
                if not clean_req or clean_req == "auto":
                    from subtitle_translator import detect_text_language

                    detected_lang = detect_text_language(content)
                    if detected_lang:
                        tagged_srt = build_output_srt_path(vp, lang=detected_lang, output_dir=output_dir)
                        if tagged_srt != output_srt:
                            try:
                                if os.path.isfile(win_long_path(tagged_srt)):
                                    os.unlink(win_long_path(tagged_srt))
                                os.replace(win_long_path(output_srt), win_long_path(tagged_srt))
                                final_srt = tagged_srt
                            except OSError:
                                final_srt = output_srt
                if progress_cb:
                    progress_cb(100.0)
                accel = f"{hw['recommended_backend'].upper()} • {hw['gpu_name']}" if use_gpu else "CPU"
                return {
                    "srt_path": str(final_srt),
                    "engine_used": "autosubs",
                    "gpu_backend": hw["recommended_backend"] if use_gpu else "cpu",
                    "gpu_name": hw["gpu_name"] if use_gpu else "CPU",
                    "fallback_used": False,
                    "detected_lang": detected_lang or ("" if clean_req == "auto" else clean_req.split("-")[0]),
                    "content": content,
                    "detail": f"Gerada via AutoSubs ({model or 'small'} • {accel})",
                }
            except InterruptedError:
                raise
            except Exception as exc:
                autosubs_err = str(exc)
                if not allow_fallback or pref == "autosubs":
                    raise RuntimeError(autosubs_err) from exc
        elif pref == "autosubs" or not allow_fallback:
            raise RuntimeError("AutoSubs.exe não encontrado e fallback desativado.")

    if cancel_check and cancel_check():
        raise InterruptedError("Cancelado antes do fallback.")

    # 2) Standalone hardware-aware whisper.cpp (auto-downloads Vulkan for AMD/Intel, CUDA for NVIDIA)
    if pref in {"auto", "whisper_cpp"}:
        try:
            content, final_srt_path, detected_lang, dev_label = _generate_with_whisper_cpp(
                vp,
                output_srt,
                model_name=model or "small",
                lang=lang,
                output_dir=output_dir,
                use_gpu=use_gpu,
                use_vad=use_vad,
                prompt=prompt,
                cancel_check=cancel_check,
                progress_cb=progress_cb,
            )
            if progress_cb:
                progress_cb(100.0)
            detail = f"Gerada via whisper.cpp ({model or 'small'} • {dev_label})"
            if detected_lang:
                detail += f" [{detected_lang.upper()}]"
            if autosubs_err:
                detail += f" — AutoSubs indisponível: {autosubs_err[:120]}"
            if output_dir is not None:
                detail += " • salva no Acervo (pasta externa intacta)"
            return {
                "srt_path": str(final_srt_path),
                "engine_used": "whisper-cpp",
                "gpu_backend": hw["recommended_backend"] if use_gpu else "cpu",
                "gpu_name": dev_label,
                "fallback_used": pref == "auto" and bool(detected_exe or autosubs_err),
                "detected_lang": detected_lang,
                "content": content,
                "detail": detail,
            }
        except InterruptedError:
            raise
        except Exception as exc:
            wcpp_err = str(exc)
            if not allow_fallback or pref == "whisper_cpp":
                raise RuntimeError(wcpp_err) from exc

    if cancel_check and cancel_check():
        raise InterruptedError("Cancelado antes do fallback.")

    # 3) Final fallback: faster-whisper (CUDA on NVIDIA, CPU int8 otherwise)
    content, final_srt_path, detected_lang = _generate_with_faster_whisper(
        vp,
        output_srt,
        model_name=model or "small",
        lang=lang,
        output_dir=output_dir,
        use_vad=use_vad,
        prompt=prompt,
        cancel_check=cancel_check,
        progress_cb=progress_cb,
    )
    if progress_cb:
        progress_cb(100.0)
    detail = f"Gerada via faster-whisper ({model or 'small'})"
    if detected_lang:
        detail += f" [{detected_lang.upper()}]"
    if autosubs_err:
        detail += f" — AutoSubs indisponível: {autosubs_err[:120]}"
    elif wcpp_err:
        detail += f" — whisper.cpp indisponível: {wcpp_err[:120]}"
    if output_dir is not None:
        detail += " • salva no Acervo (pasta externa intacta)"
    return {
        "srt_path": str(final_srt_path),
        "engine_used": "faster-whisper",
        "gpu_backend": "cuda" if (use_gpu and _detect_cuda_available()) else "cpu",
        "gpu_name": hw["gpu_name"] if (use_gpu and _detect_cuda_available()) else "CPU",
        "fallback_used": True,
        "detected_lang": detected_lang,
        "content": content,
        "detail": detail,
    }
