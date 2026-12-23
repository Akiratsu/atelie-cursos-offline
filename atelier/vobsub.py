"""Pure-Python VobSub (.idx/.sub) decoder with offline OCR conversion to SRT/WebVTT.

Supports DVD MPEG-2 PS VobSub v7 bitmap subtitles without external binaries:
- Parses .idx metadata (frame size, palette, language index, timestamps, filepos).
- Decodes MPEG-2 PS private stream 1 SPU packets and 2-bit RLE bitmap fields.
- Extracts crisp text offline via Windows built-in Windows.Media.Ocr (or Tesseract if installed),
  stitching batches into tall composite PNGs so 200+ cues convert in just a few seconds.
- Respects external folder isolation by writing converted .srt caches into ``output_dir``
  (e.g. ``Acervo/_Externos/<course>/``) without touching the original folder.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

from PIL import Image

from fs_sync import strip_win_long_prefix, win_long_path

_IDX_SIZE_RE = re.compile(r"size\s*:\s*(\d+)\s*x\s*(\d+)", re.IGNORECASE)
_IDX_PALETTE_RE = re.compile(r"palette\s*:\s*(.+)", re.IGNORECASE)
_IDX_ID_RE = re.compile(r"id\s*:\s*([a-zA-Z_-]+)\s*,\s*index\s*:\s*(\d+)", re.IGNORECASE)
_IDX_TS_RE = re.compile(
    r"timestamp\s*:\s*(-?)(\d{2}):(\d{2}):(\d{2}):(\d{3})\s*,\s*filepos\s*:\s*([0-9a-fA-F]+)",
    re.IGNORECASE,
)

# Short OCR cleanup rules for common bitmap font artifacts in English/Latin subtitles
_OCR_WORD_FIXES = [
    (re.compile(r"\s+([,.;:!?])"), r"\1"),
    (re.compile(r"([(\[{])\s+"), r"\1"),
    (re.compile(r"\s+([)\]}])"), r"\1"),
]


def _no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def _fmt_srt_ts(ms: int) -> str:
    ms = max(0, int(ms))
    hours, rem = divmod(ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def parse_idx_entries(idx_path: Path | str) -> dict:
    """Parse VobSub .idx header, palette, languages, and all timestamp/filepos entries."""
    p = Path(os.path.abspath(strip_win_long_prefix(str(idx_path))))
    size = (720, 480)
    palette = [(0, 0, 0), (255, 255, 255), (128, 128, 128), (64, 64, 64)] + [(0, 0, 0)] * 12
    custom_colors_on = False
    custom_tridx = 0
    custom_cols: list[tuple[int, int, int]] | None = None
    entries: list[dict] = []
    languages: list[str] = []
    cur_lang = ""
    cur_idx = 0

    with open(win_long_path(p), "r", encoding="utf-8-sig", errors="replace") as fh:
        for raw in fh:
            s = raw.strip()
            if not s or s.startswith("#"):
                continue
            m = _IDX_SIZE_RE.match(s)
            if m:
                size = (int(m.group(1)), int(m.group(2)))
                continue
            m = _IDX_PALETTE_RE.match(s)
            if m:
                cols = [c.strip() for c in m.group(1).split(",") if re.fullmatch(r"[0-9a-fA-F]{6}", c.strip())]
                if len(cols) == 16:
                    palette = [(int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)) for c in cols]
                continue
            if s.lower().startswith("custom colors:"):
                custom_colors_on = "custom colors: on" in s.lower()
                mt = re.search(r"tridx\s*:\s*([01]{4})", s, re.IGNORECASE)
                if mt:
                    custom_tridx = int(mt.group(1), 2)
                mc = re.search(r"colors\s*:\s*([0-9a-fA-F,\s]+)", s, re.IGNORECASE)
                if mc:
                    cc = [c.strip() for c in mc.group(1).split(",") if re.fullmatch(r"[0-9a-fA-F]{6}", c.strip())]
                    if len(cc) == 4:
                        custom_cols = [(int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)) for c in cc]
                continue
            m = _IDX_ID_RE.match(s)
            if m:
                cur_lang = m.group(1).lower()
                cur_idx = int(m.group(2))
                if cur_lang not in languages:
                    languages.append(cur_lang)
                continue
            m = _IDX_TS_RE.match(s)
            if m:
                sign = -1 if m.group(1) == "-" else 1
                ms = (int(m.group(2)) * 3600 + int(m.group(3)) * 60 + int(m.group(4))) * 1000 + int(m.group(5))
                entries.append(
                    {
                        "start_ms": max(0, sign * ms),
                        "filepos": int(m.group(6), 16),
                        "lang": cur_lang,
                        "track_idx": cur_idx,
                    }
                )

    return {
        "size": size,
        "palette": palette,
        "custom_colors_on": custom_colors_on,
        "custom_tridx": custom_tridx,
        "custom_colors": custom_cols,
        "languages": languages,
        "entries": entries,
    }


def _extract_spu_packet(sub_bytes: bytes, start_pos: int, end_pos: int, track_idx: int = 0) -> bytes:
    """Extract a single DVD SPU payload from MPEG-2 PS private stream 1 packets."""
    target_sid = 0x20 + (track_idx & 0x1F)
    pos = max(0, start_pos)
    limit = min(len(sub_bytes), max(pos, end_pos))
    chunks = bytearray()
    spu_size: int | None = None

    while pos + 14 <= limit:
        if sub_bytes[pos : pos + 4] != b"\x00\x00\x01\xba":
            nxt = sub_bytes.find(b"\x00\x00\x01\xba", pos + 1, limit)
            if nxt == -1:
                break
            pos = nxt
        if (sub_bytes[pos + 4] & 0xC0) == 0x40:
            stuff = sub_bytes[pos + 13] & 0x07
            pes = pos + 14 + stuff
        else:
            pes = pos + 12
        if pes + 9 > limit or sub_bytes[pes : pes + 3] != b"\x00\x00\x01":
            pos += 4
            continue
        sid = sub_bytes[pes + 3]
        pes_len = (sub_bytes[pes + 4] << 8) | sub_bytes[pes + 5]
        pes_end = min(limit, pes + 6 + pes_len) if pes_len else limit
        if sid == 0xBD and pes + 9 <= pes_end:
            hdr_len = sub_bytes[pes + 8]
            payload_start = pes + 9 + hdr_len
            if payload_start < pes_end and sub_bytes[payload_start] == target_sid:
                chunks.extend(sub_bytes[payload_start + 1 : pes_end])
                if spu_size is None and len(chunks) >= 4:
                    cand = (chunks[0] << 8) | chunks[1]
                    if cand >= 4:
                        spu_size = cand
                if spu_size is not None and len(chunks) >= spu_size:
                    return bytes(chunks[:spu_size])
        pos = pes_end if pes_end > pos else pos + 4

    return bytes(chunks[:spu_size]) if spu_size and len(chunks) >= spu_size else bytes(chunks)


def _decode_spu_to_image(
    spu: bytes,
    palette: list[tuple[int, int, int]],
    *,
    custom_colors_on: bool = False,
    custom_tridx: int = 0,
    custom_colors: list[tuple[int, int, int]] | None = None,
) -> tuple[Image.Image, int] | None:
    """Decode a DVD SPU packet into an RGBA PIL image and its duration in milliseconds."""
    if len(spu) < 4:
        return None
    ctrl_off = (spu[2] << 8) | spu[3]
    if ctrl_off >= len(spu):
        return None

    colors = [0, 1, 2, 3]
    alphas = [0, 15, 15, 15]
    x1 = y1 = x2 = y2 = 0
    off_top = off_bot = 0
    duration_ms = 0
    pos = ctrl_off
    seen: set[int] = set()

    while pos + 4 <= len(spu) and pos not in seen:
        seen.add(pos)
        date = (spu[pos] << 8) | spu[pos + 1]
        nxt = (spu[pos + 2] << 8) | spu[pos + 3]
        p = pos + 4
        while p < len(spu):
            cmd = spu[p]
            p += 1
            if cmd == 0xFF:
                break
            elif cmd in (0x00, 0x01):
                pass
            elif cmd == 0x02:
                duration_ms = max(200, int(date * 1024 / 90))
            elif cmd == 0x03 and p + 2 <= len(spu):
                c = (spu[p] << 8) | spu[p + 1]
                p += 2
                colors = [c & 0xF, (c >> 4) & 0xF, (c >> 8) & 0xF, (c >> 12) & 0xF]
            elif cmd == 0x04 and p + 2 <= len(spu):
                a = (spu[p] << 8) | spu[p + 1]
                p += 2
                alphas = [a & 0xF, (a >> 4) & 0xF, (a >> 8) & 0xF, (a >> 12) & 0xF]
            elif cmd == 0x05 and p + 6 <= len(spu):
                b = spu[p : p + 6]
                p += 6
                x1 = (b[0] << 4) | (b[1] >> 4)
                x2 = ((b[1] & 0xF) << 8) | b[2]
                y1 = (b[3] << 4) | (b[4] >> 4)
                y2 = ((b[4] & 0xF) << 8) | b[5]
            elif cmd == 0x06 and p + 4 <= len(spu):
                off_top = (spu[p] << 8) | spu[p + 1]
                off_bot = (spu[p + 2] << 8) | spu[p + 3]
                p += 4
            elif cmd == 0x07 and p + 2 <= len(spu):
                ln = (spu[p] << 8) | spu[p + 1]
                p += ln
            else:
                break
        if nxt == pos:
            break
        pos = nxt

    w = x2 - x1 + 1
    h = y2 - y1 + 1
    if w <= 0 or h <= 0 or w > 4096 or h > 4096:
        return None

    if custom_colors_on and custom_colors and len(custom_colors) == 4:
        rgba_lut = [
            (*custom_colors[i], 0 if ((custom_tridx >> (3 - i)) & 1) else 255)
            for i in range(4)
        ]
    else:
        rgba_lut = [(*palette[colors[i]], int(alphas[i] * 255 / 15)) for i in range(4)]

    # Render black-on-white high-contrast image directly for optimal OCR accuracy
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = img.load()

    def _decode_field(start_off: int, row_start: int) -> None:
        bit_pos = start_off * 8
        total_bits = len(spu) * 8

        def _nib() -> int:
            nonlocal bit_pos
            if bit_pos + 4 > total_bits:
                return 0
            byte = spu[bit_pos >> 3]
            n = (byte >> 4) if (bit_pos & 4) == 0 else (byte & 0xF)
            bit_pos += 4
            return n

        y = row_start
        while y < h:
            x = 0
            while x < w:
                n = _nib()
                if n < 0x4:
                    n = (n << 4) | _nib()
                    if n < 0x10:
                        n = (n << 4) | _nib()
                        if n < 0x40:
                            n = (n << 4) | _nib()
                cidx = n & 0x3
                length = n >> 2
                if length == 0:
                    length = w - x
                c = rgba_lut[cidx]
                end_x = min(w, x + length)
                if c[3] > 0:
                    for xx in range(x, end_x):
                        px[xx, y] = c
                x = end_x
            if bit_pos & 4:
                bit_pos += 4
            y += 2

    if 0 < off_top < len(spu):
        _decode_field(off_top, 0)
    if 0 < off_bot < len(spu):
        _decode_field(off_bot, 1)

    return img, duration_ms


def _prepare_ocr_image(rgba_img: Image.Image) -> Image.Image:
    """Flatten RGBA subtitle bitmap onto a crisp high-contrast black-text-on-white canvas."""
    w, h = rgba_img.size
    # Detect whether visible pixels are mostly bright (white subs) or dark
    px = rgba_img.load()
    lum_sum = 0
    lum_cnt = 0
    step_x = max(1, w // 48)
    step_y = max(1, h // 16)
    for yy in range(0, h, step_y):
        for xx in range(0, w, step_x):
            r, g, b, a = px[xx, yy]
            if a > 80:
                lum_sum += 0.299 * r + 0.587 * g + 0.114 * b
                lum_cnt += 1
    is_light_text = (lum_sum / lum_cnt) >= 128 if lum_cnt else True
    bg_color = (0, 0, 0, 255) if is_light_text else (255, 255, 255, 255)
    canvas = Image.new("RGBA", (w + 32, h + 24), bg_color)
    canvas.alpha_composite(rgba_img, (16, 12))
    rgb = canvas.convert("RGB")
    if is_light_text:
        # Invert to dark ink on white background (best accuracy for Windows OCR & Tesseract)
        from PIL import ImageOps
        rgb = ImageOps.invert(rgb)
    # Slightly upscale tiny DVD subtitles so OCR never drops thin punctuation
    if h < 48:
        rgb = rgb.resize((int(rgb.width * 1.5), int(rgb.height * 1.5)), Image.Resampling.LANCZOS)
    return rgb


def _clean_ocr_text(text: str) -> str:
    lines = []
    for ln in (text or "").splitlines():
        s = " ".join(ln.strip().split())
        if not s:
            continue
        for pat, rep in _OCR_WORD_FIXES:
            s = pat.sub(rep, s)
        lines.append(s)
    return "\n".join(lines).strip()


def _ocr_images_windows(image_paths: list[Path], lang_hint: str = "") -> list[str]:
    """Run Windows built-in Windows.Media.Ocr over a batch of PNGs inside a single PowerShell process."""
    if not image_paths:
        return []

    ps_script = r"""
param([string]$ListPath, [string]$LangHint)
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, $type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait() | Out-Null
  return $task.Result
}

$engine = $null
if ($LangHint) {
  try {
    $avail = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
    $match = $avail | Where-Object { $_.LanguageTag -like "$LangHint*" } | Select-Object -First 1
    if ($match) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
    }
  } catch {}
}
if (-not $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if (-not $engine) {
  $first = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1
  if ($first) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($first) }
}
if (-not $engine) {
  Write-Error "Nenhum idioma de OCR disponivel no Windows."
  exit 1
}

$paths = Get-Content -LiteralPath $ListPath -Encoding UTF8
$results = New-Object System.Collections.Generic.List[string]
foreach ($p in $paths) {
  if (-not $p -or -not (Test-Path -LiteralPath $p)) {
    $results.Add("")
    continue
  }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocrRes = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @($ocrRes.Lines | ForEach-Object { $_.Text })
    $results.Add(($lines -join "`n"))
    $stream.Dispose()
  } catch {
    $results.Add("")
  }
}
$results | ConvertTo-Json -Compress
"""
    with tempfile.TemporaryDirectory(prefix="atelie_vobsub_ps_") as td:
        td_path = Path(td)
        script_file = td_path / "ocr_batch.ps1"
        list_file = td_path / "images.txt"
        script_file.write_text(ps_script, encoding="utf-8-sig")
        list_file.write_text("\n".join(str(p) for p in image_paths), encoding="utf-8")
        proc = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                str(script_file),
                "-ListPath",
                str(list_file),
                "-LangHint",
                (lang_hint or "").split("-")[0][:4],
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=300,
            check=False,
            creationflags=_no_window_flags(),
        )
        if proc.returncode != 0:
            raise RuntimeError((proc.stderr or proc.stdout or "Falha no OCR do Windows.").strip()[-300:])
        import json

        raw = (proc.stdout or "").strip()
        if not raw:
            return [""] * len(image_paths)
        parsed = json.loads(raw)
        if isinstance(parsed, str):
            return [_clean_ocr_text(parsed)]
        if isinstance(parsed, list):
            return [_clean_ocr_text(str(x or "")) for x in parsed]
        return [""] * len(image_paths)


def _ocr_images_tesseract(image_paths: list[Path], lang_hint: str = "") -> list[str]:
    exe = shutil.which("tesseract")
    if not exe:
        raise RuntimeError("Tesseract não encontrado.")
    lang_map = {"pt": "por", "en": "eng", "es": "spa", "fr": "fra", "de": "deu", "it": "ita", "ja": "jpn", "ko": "kor", "zh": "chi_sim", "ru": "rus"}
    t_lang = lang_map.get((lang_hint or "").lower().split("-")[0], "eng")
    out: list[str] = []
    for p in image_paths:
        proc = subprocess.run(
            [exe, str(p), "stdout", "-l", t_lang, "--psm", "6"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
            check=False,
            creationflags=_no_window_flags(),
        )
        out.append(_clean_ocr_text(proc.stdout if proc.returncode == 0 else ""))
    return out


def get_vobsub_cache_srt_path(idx_path: Path | str, output_dir: Path | str | None = None, lang: str = "") -> Path:
    """Return the deterministic cached SRT path for a VobSub .idx file."""
    p = Path(os.path.abspath(strip_win_long_prefix(str(idx_path))))
    clean_lang = re.sub(r"[^a-zA-Z0-9_-]", "", (lang or "").strip().lower()).split("-")[0][:8]
    if clean_lang and clean_lang != "auto":
        name = f"{p.stem}.{clean_lang}.idx.srt"
    else:
        name = f"{p.stem}.idx.srt"
    if output_dir is not None and str(output_dir).strip():
        out_dir = Path(os.path.abspath(strip_win_long_prefix(str(output_dir))))
        return out_dir / name
    return p.with_name(name)


def extract_vobsub_to_srt(
    idx_path: Path | str,
    *,
    output_dir: Path | str | None = None,
    lang_hint: str = "",
    use_cache: bool = True,
    progress_cb: Callable[[float], None] | None = None,
    cancel_check: Callable[[], bool] | None = None,
) -> tuple[str, Path, str]:
    """Decode a VobSub (.idx/.sub) pair into clean SRT text via offline OCR and cache it.

    Returns ``(srt_text, cached_srt_path, detected_lang)``.
    """
    p_idx = Path(os.path.abspath(strip_win_long_prefix(str(idx_path))))
    if not os.path.isfile(win_long_path(p_idx)):
        raise FileNotFoundError(f"Arquivo .idx não encontrado: {p_idx}")
    p_sub = p_idx.with_suffix(".sub")
    if not os.path.isfile(win_long_path(p_sub)):
        raise FileNotFoundError(
            f"O arquivo .sub correspondente não foi encontrado para '{p_idx.name}'."
        )

    meta = parse_idx_entries(p_idx)
    entries = meta["entries"]
    if not entries:
        raise ValueError(f"Nenhuma legenda (timestamp) encontrada em '{p_idx.name}'.")

    resolved_lang = (lang_hint or (meta["languages"][0] if meta["languages"] else "")).strip().lower().split("-")[0]
    cache_path = get_vobsub_cache_srt_path(p_idx, output_dir=output_dir, lang=resolved_lang)
    # Check both lang-tagged cache and plain cache
    if use_cache and os.path.isfile(win_long_path(cache_path)):
        try:
            with open(win_long_path(cache_path), "r", encoding="utf-8-sig", errors="replace") as fh:
                cached = fh.read().strip()
            if cached and "-->" in cached:
                return cached + "\n", cache_path, resolved_lang
        except OSError:
            pass

    with open(win_long_path(p_sub), "rb") as fh:
        sub_bytes = fh.read()

    # Decode all subtitle bitmaps into temp PNGs
    decoded_items: list[dict] = []
    with tempfile.TemporaryDirectory(prefix="atelie_vobsub_img_") as td:
        td_path = Path(td)
        img_paths: list[Path] = []
        for i, ent in enumerate(entries):
            if cancel_check and cancel_check():
                raise InterruptedError("Conversão VobSub cancelada pelo administrador.")
            start_pos = ent["filepos"]
            end_pos = entries[i + 1]["filepos"] if i + 1 < len(entries) else len(sub_bytes)
            spu = _extract_spu_packet(sub_bytes, start_pos, end_pos, track_idx=ent["track_idx"])
            dec = _decode_spu_to_image(
                spu,
                meta["palette"],
                custom_colors_on=meta["custom_colors_on"],
                custom_tridx=meta["custom_tridx"],
                custom_colors=meta["custom_colors"],
            )
            if not dec:
                continue
            rgba, dur_ms = dec
            start_ms = ent["start_ms"]
            next_start = entries[i + 1]["start_ms"] if i + 1 < len(entries) else (start_ms + max(dur_ms, 3000))
            if dur_ms <= 0:
                dur_ms = min(5000, max(500, next_start - start_ms - 50))
            end_ms = min(max(start_ms + 300, start_ms + dur_ms), max(start_ms + 300, next_start - 20))
            ocr_img = _prepare_ocr_image(rgba)
            png_path = td_path / f"cue_{i:05d}.png"
            ocr_img.save(png_path, format="PNG")
            img_paths.append(png_path)
            decoded_items.append({"start_ms": start_ms, "end_ms": end_ms})

        if not decoded_items:
            raise ValueError(f"Não foi possível decodificar imagens de legenda em '{p_idx.name}'.")

        if progress_cb:
            progress_cb(30.0)

        # Prefer Windows built-in OCR (fast, zero-install, great on Latin EN/PT/ES/FR/DE/IT),
        # fall back to Tesseract if available (also covers KO/JA/ZH if traineddata installed).
        texts: list[str]
        if os.name == "nt" and resolved_lang not in {"ko", "ja", "zh", "ru", "uk"}:
            texts = _ocr_images_windows(img_paths, lang_hint=resolved_lang)
        elif shutil.which("tesseract"):
            texts = _ocr_images_tesseract(img_paths, lang_hint=resolved_lang)
        elif os.name == "nt":
            texts = _ocr_images_windows(img_paths, lang_hint=resolved_lang)
        else:
            raise RuntimeError(
                "Nenhum motor de OCR disponível neste sistema para converter .idx/.sub em texto. "
                "Instale o Tesseract OCR."
            )

    if progress_cb:
        progress_cb(85.0)

    srt_blocks: list[str] = []
    cue_num = 1
    for meta_item, txt in zip(decoded_items, texts):
        if not txt or not txt.strip():
            continue
        srt_blocks.append(
            f"{cue_num}\n{_fmt_srt_ts(meta_item['start_ms'])} --> {_fmt_srt_ts(meta_item['end_ms'])}\n{txt.strip()}"
        )
        cue_num += 1

    if not srt_blocks:
        raise ValueError(
            f"O OCR não conseguiu extrair texto válido de '{p_idx.name}' "
            f"(idioma: {resolved_lang or 'desconhecido'})."
        )

    srt_text = "\n\n".join(srt_blocks) + "\n"
    os.makedirs(win_long_path(cache_path.parent), exist_ok=True)
    with open(win_long_path(cache_path), "w", encoding="utf-8") as fh:
        fh.write(srt_text)

    if progress_cb:
        progress_cb(100.0)
    return srt_text, cache_path, resolved_lang
