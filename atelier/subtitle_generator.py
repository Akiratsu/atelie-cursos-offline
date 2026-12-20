"""Local subtitle (.srt) generation via AutoSubs CLI with faster-whisper fallback."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Callable

from fs_sync import strip_win_long_prefix, win_long_path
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
]

_WHISPER_MODELS = {
    "tiny", "tiny.en", "base", "base.en", "small", "small.en",
    "medium", "medium.en", "large-v3", "large-v3-turbo",
}

_SRT_CUE_HINT_RE = re.compile(r"\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}")


def _no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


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
    """Verify whether the AutoSubs CLI responds to --version."""
    exe = detect_autosubs_exe(configured_path)
    if not exe:
        return {
            "ok": False,
            "exe_path": "",
            "version": "",
            "error": "AutoSubs.exe não encontrado neste PC. Baixe em Releases ou informe o caminho manualmente.",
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
            return {"ok": True, "exe_path": exe, "version": out or "OK", "error": ""}
        return {
            "ok": False,
            "exe_path": exe,
            "version": "",
            "error": out or f"AutoSubs retornou código {proc.returncode}.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"ok": False, "exe_path": exe, "version": "", "error": str(exc)}


def format_srt_timestamp(seconds: float) -> str:
    whole = int(max(0.0, float(seconds)) * 1000)
    minutes, remainder = divmod(whole, 60000)
    secs, millis = divmod(remainder, 1000)
    return f"{minutes // 60:02d}:{minutes % 60:02d}:{secs:02d},{millis:03d}"


def build_output_srt_path(video_path: Path, lang: str = "") -> Path:
    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", str(lang or "").strip().lower()).split("-")[0].split("_")[0]
    if clean_lang and clean_lang != "auto":
        return video_path.with_name(f"{video_path.stem}.{clean_lang}.srt")
    return video_path.with_suffix(".srt")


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


def _generate_with_autosubs(
    video_path: Path,
    output_srt: Path,
    exe_path: str,
    model: str = "small",
    lang: str = "",
) -> str:
    cmd = [exe_path, str(video_path), "--model", model or "small", "-f", "srt", "-o", str(output_srt)]
    clean_lang = str(lang or "").strip()
    if clean_lang and clean_lang.lower() != "auto":
        cmd.extend(["--lang", clean_lang])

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
    if proc.returncode != 0:
        raise RuntimeError(_parse_autosubs_error(proc.stderr or proc.stdout, proc.returncode))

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


def _generate_with_faster_whisper(
    video_path: Path,
    output_srt: Path,
    model_name: str = "tiny",
    lang: str = "",
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> tuple[str, Path]:
    import numpy as np
    from faster_whisper import WhisperModel
    from imageio_ffmpeg import get_ffmpeg_exe

    data = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
    local_tiny = Path(os.environ.get("ATELIER_WHISPER_MODEL", str(data / "modelos" / "whisper-tiny")))
    chosen = model_name if model_name in _WHISPER_MODELS else "small"

    if chosen == "tiny" and local_tiny.is_dir() and any(local_tiny.iterdir()):
        whisper_model = WhisperModel(str(local_tiny), device="cpu", compute_type="int8", local_files_only=True)
    else:
        try:
            whisper_model = WhisperModel(chosen, device="cpu", compute_type="int8")
        except Exception:
            if local_tiny.is_dir() and any(local_tiny.iterdir()):
                whisper_model = WhisperModel(str(local_tiny), device="cpu", compute_type="int8", local_files_only=True)
            else:
                raise

    ffmpeg = os.environ.get("ATELIER_FFMPEG") or get_ffmpeg_exe()
    duration = max(1.0, float(inspect_video(str(video_path)) or 0.0))
    clean_lang = str(lang or "").strip()
    whisper_lang = None if (not clean_lang or clean_lang.lower() == "auto") else clean_lang.split("-")[0]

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
            segments, info = whisper_model.transcribe(audio, vad_filter=True, language=whisper_lang)
            if not detected_lang and info is not None:
                cand_lang = str(getattr(info, "language", "") or "").strip().lower().split("-")[0]
                if cand_lang:
                    detected_lang = cand_lang
            for seg in segments:
                txt = seg.text.strip()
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
        final_output_srt = build_output_srt_path(video_path, lang=detected_lang)

    srt_content = ("\n\n".join(blocks) + "\n") if blocks else "1\n00:00:00,000 --> 00:00:02,000\n[Sem fala detectada]\n"
    os.makedirs(win_long_path(final_output_srt.parent), exist_ok=True)
    with open(win_long_path(final_output_srt), "w", encoding="utf-8") as fh:
        fh.write(srt_content)
    return srt_content, final_output_srt


def generate_subtitle_for_video(
    video_path: Path | str,
    *,
    exe_path: str = "",
    model: str = "small",
    lang: str = "",
    allow_fallback: bool = True,
    cancel_check: Callable[[], bool] | None = None,
    progress_cb: Callable[[float], None] | None = None,
) -> dict:
    """Generate a .srt subtitle next to the video using AutoSubs CLI or faster-whisper fallback."""
    vp = Path(os.path.abspath(strip_win_long_prefix(str(video_path))))
    if not os.path.isfile(win_long_path(vp)):
        raise FileNotFoundError(f"Arquivo de vídeo não encontrado: {vp}")

    output_srt = build_output_srt_path(vp, lang=lang)
    detected_exe = detect_autosubs_exe(exe_path)
    autosubs_err = ""

    if detected_exe:
        try:
            if progress_cb:
                progress_cb(15.0)
            content = _generate_with_autosubs(vp, output_srt, detected_exe, model=model, lang=lang)
            final_srt = output_srt
            clean_req = str(lang or "").strip().lower()
            if not clean_req or clean_req == "auto":
                from subtitle_translator import detect_text_language
                detected_lang = detect_text_language(content)
                if detected_lang:
                    tagged_srt = build_output_srt_path(vp, lang=detected_lang)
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
            return {
                "srt_path": str(final_srt),
                "engine_used": "autosubs",
                "fallback_used": False,
                "content": content,
                "detail": f"Gerada via AutoSubs ({model or 'small'})",
            }
        except Exception as exc:
            autosubs_err = str(exc)
            if not allow_fallback:
                raise RuntimeError(autosubs_err) from exc
    elif not allow_fallback:
        raise RuntimeError("AutoSubs.exe não encontrado e fallback desativado.")

    if cancel_check and cancel_check():
        raise InterruptedError("Cancelado antes do fallback.")

    content, final_srt_path = _generate_with_faster_whisper(
        vp,
        output_srt,
        model_name=model or "tiny",
        lang=lang,
        cancel_check=cancel_check,
        progress_cb=progress_cb,
    )
    if progress_cb:
        progress_cb(100.0)
    detail = "Gerada via faster-whisper (fallback local)"
    if autosubs_err:
        detail += f" — AutoSubs indisponível: {autosubs_err[:180]}"
    return {
        "srt_path": str(final_srt_path),
        "engine_used": "faster-whisper",
        "fallback_used": True,
        "content": content,
        "detail": detail,
    }
