"""Local transcription and sparse frame OCR, performed outside request handlers."""
import os
import re
import subprocess
import tempfile
from pathlib import Path


def _win_long(path) -> str:
    raw = str(path or "")
    if not raw or os.name != "nt" or raw.startswith("\\\\?\\"):
        return raw
    ap = os.path.abspath(raw)
    return ("\\\\?\\UNC\\" + ap[2:]) if ap.startswith("\\\\") else ("\\\\?\\" + ap)


def timestamp(seconds):
    whole = int(max(0, seconds) * 1000)
    minutes, remainder = divmod(whole, 60000)
    secs, millis = divmod(remainder, 1000)
    return f"{minutes//60:02}:{minutes%60:02}:{secs:02}.{millis:03}"


def transcribe(video):
    import numpy as np
    from faster_whisper import WhisperModel
    from imageio_ffmpeg import get_ffmpeg_exe
    data = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
    model_path = os.environ.get("ATELIER_WHISPER_MODEL", str(data / "modelos" / "whisper-tiny"))
    if not model_path or not Path(model_path).is_dir():
        raise ValueError("Configure ATELIER_WHISPER_MODEL com a pasta do modelo Whisper local.")
    model = WhisperModel(model_path, device="cpu", compute_type="int8", local_files_only=True)
    ffmpeg = os.environ.get("ATELIER_FFMPEG") or get_ffmpeg_exe()
    # Process bounded audio windows so long lessons do not exhaust memory.
    cues = []
    for offset in range(0, int(inspect_video(video)) + 1, 300):
        result = subprocess.run([ffmpeg,"-hide_banner","-loglevel","error","-nostdin","-ss",str(offset),
            "-i",video,"-t","300","-vn","-ac","1","-ar","16000","-f","f32le","pipe:1"],
            capture_output=True, timeout=600, check=True)
        audio = np.frombuffer(result.stdout,dtype="<f4")
        if not audio.size:
            continue
        segments, _ = model.transcribe(audio, vad_filter=True, language=os.environ.get("ATELIER_SPEECH_LANG"))
        cues.extend(
            f"{timestamp(offset + segment.start)} --> {timestamp(offset + segment.end)}\n{segment.text.strip()}"
            for segment in segments
        )
    return "WEBVTT\n\n" + "\n\n".join(cues)


def ocr(video):
    from imageio_ffmpeg import get_ffmpeg_exe
    ffmpeg = os.environ.get("ATELIER_FFMPEG") or get_ffmpeg_exe()
    installed = Path(os.environ.get("ProgramFiles", "")) / "Tesseract-OCR" / "tesseract.exe"
    tesseract = os.environ.get("ATELIER_TESSERACT") or (str(installed) if installed.is_file() else "tesseract")
    with tempfile.TemporaryDirectory() as folder:
        result = subprocess.run([ffmpeg,"-hide_banner","-nostdin","-i",video,"-an",
            "-vf",r"select=isnan(prev_selected_t)+gte(t-prev_selected_t\,15)*gt(scene\,0.18),showinfo,scale=1280:-2",
            "-fps_mode","vfr","-frames:v","120",str(Path(folder) / "frame-%04d.png")],
            capture_output=True,encoding="utf-8",errors="replace",timeout=900,check=True)
        times = re.findall(r"pts_time:(\d+(?:\.\d+)?)",result.stderr)
        chunks = []
        for frame, seconds in zip(sorted(Path(folder).glob("frame-*.png")), times):
            result = subprocess.run([tesseract,str(frame),"stdout","-l",
                os.environ.get("ATELIER_OCR_LANG","eng")],capture_output=True,
                encoding="utf-8",errors="replace",timeout=30,check=True)
            if result.stdout.strip():
                chunks.append(f"[{timestamp(float(seconds))}]\n{result.stdout.strip()}")
        return "\n\n".join(chunks)


def process(kind,video):
    if not video or not os.path.isfile(_win_long(video)):
        raise ValueError("Vídeo não encontrado.")
    vpath = _win_long(video)
    return transcribe(vpath) if kind == "transcript" else ocr(vpath)


def inspect_video(path):
    import av
    try:
        with av.open(_win_long(path)) as media:
            if not media.streams.video:
                raise ValueError("O arquivo não tem uma faixa de vídeo.")
            return max(0, (media.duration or 0) / av.time_base)
    except (av.FFmpegError, OSError) as exc:
        raise ValueError("Não foi possível ler o vídeo enviado.") from exc
