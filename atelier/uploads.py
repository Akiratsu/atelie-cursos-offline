import re
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from flask import current_app, g, request
from werkzeug.datastructures import FileStorage

from app_state import MEDIA
from media_jobs import inspect_video

VIDEO = {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".ogv"}
TRANSCRIPT_EXTENSIONS = {".txt", ".srt", ".vtt"}
TRANSCRIPT_PRIORITY = {".vtt": 0, ".srt": 1, ".txt": 2}
SUBTITLE_DIR_NAMES = {
    "subs",
    "sub",
    "subss",
    "subtitles",
    "subtitle",
    "legendas",
    "legenda",
    "captions",
    "caption",
    "srt",
    "vtt",
}
_PT_LANG_HINTS = {"pt", "pt-br", "pt_br", "ptbr", "por", "br", "portuguese", "portugues", "português"}
_EN_LANG_HINTS = {"en", "en-us", "en_us", "eng", "english", "ingles", "inglês"}
ATTACHMENT_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".zip", ".md", ".json", ".excalidraw"}
TRANSCRIPT_LIMIT = 8 * 1024**2


@contextmanager
def staged_uploads():
    paths = []
    g.staged_uploads = paths
    try:
        yield
    except Exception:
        for path in paths:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                current_app.logger.exception("Falha ao remover arquivo não cadastrado")
        raise
    finally:
        g.pop("staged_uploads", None)


def track_upload(path):
    if "staged_uploads" in g:
        g.staged_uploads.append(path)
    return path


def save_attachment(item):
    destination = track_upload(MEDIA / uuid4().hex)
    item.save(destination)
    return str(destination.resolve())


def read_transcript(stream):
    data = stream.read(TRANSCRIPT_LIMIT + 1)
    if len(data) > TRANSCRIPT_LIMIT:
        raise ValueError("A transcrição pode ter até 8 MiB.")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
    if "\x00" in text:
        raise ValueError("Use um arquivo de texto válido para a transcrição.")
    return text.replace("\r\n", "\n").replace("\r", "\n").strip()


def local_file(value):
    path = Path(value.strip().strip('"')).expanduser()
    if not path.is_absolute() or str(path).startswith(("\\\\","//")) or not path.is_file():
        raise ValueError("Informe o caminho completo de um arquivo existente neste PC.")
    return path


def save_upload(field, extensions, *, measure=False):
    item = request.files.get(field)
    if item and item.filename:
        return store_upload(item, field, extensions, measure=measure)
    value = request.form.get(field+"_path","").strip()
    if value:
        path = local_file(value)
        with path.open("rb") as stream:
            return store_upload(FileStorage(stream,filename=path.name), field, extensions, measure=measure)
    return ("", 0) if measure else ""


def store_upload(item, field, extensions, *, measure=False):
    suffix = Path(item.filename).suffix.lower()
    if suffix not in extensions:
        raise ValueError("Formato de arquivo incompatível.")
    image_sizes = {"cover":(1920,1920),"horizontal_cover":(1920,1920),"trail_cover":(1920,1920),
                   "formation_cover":(1920,1920),"formation_mobile":(1920,1920),"module_cover":(1920,1920)}
    if field in image_sizes:
        from PIL import Image, ImageOps, UnidentifiedImageError
        target = track_upload(MEDIA / f"{uuid4().hex}.webp")
        try:
            with Image.open(item.stream,formats=["JPEG","PNG","WEBP"]) as image:
                if image.width * image.height > 24_000_000:
                    raise ValueError("A imagem pode ter até 24 megapixels.")
                thumbnail = ImageOps.exif_transpose(image)
                thumbnail.thumbnail(image_sizes[field])
                thumbnail.save(target,format="WEBP")
        except (OSError,UnidentifiedImageError,Image.DecompressionBombError) as exc:
            raise ValueError("Não foi possível abrir a imagem da capa.") from exc
        return str(target.resolve())
    name = re.sub(r"[^\w. -]", "_", Path(item.filename).stem)[:140].strip(". ")
    target = MEDIA / f"{uuid4().hex}-{name or 'arquivo'}{suffix}"
    temporary = target.with_suffix(".part")
    try:
        item.save(temporary)
        duration = inspect_video(temporary) if field in {"video", "copilot_video"} else 0
        if temporary.stat().st_size == 0:
            raise ValueError("O arquivo está vazio.")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    path = str(track_upload(target).resolve())
    return (path, duration) if measure else path


def resource_links(text):
    links = []
    for line in text.splitlines():
        if not line.strip():
            continue
        title, separator, url = (part.strip() for part in line.partition("|"))
        try:
            parsed = urlsplit(url)
            valid = (parsed.scheme in {"http", "https"} and parsed.hostname and
                     parsed.username is None and parsed.password is None)
        except ValueError:
            valid = False
        if not (separator and title and valid) or re.search(r"[\s\\]", url):
            raise ValueError("Informe cada link no formato Nome | https://exemplo.com.")
        links.append({"title": title, "url": url})
    return links


def natural_sort_key(value):
    return [
        (0, int(part)) if part.isdigit() else (1, part.casefold())
        for part in re.split(r"(\d+)", str(value))
        if part
    ]


def _lang_rank(hint: str) -> int:
    clean = str(hint or "").strip("._- ").casefold()
    if clean in _PT_LANG_HINTS:
        return 0
    if clean in _EN_LANG_HINTS:
        return 1
    return 2 if clean else 1


def _collect_dir_transcripts(directory: Path):
    try:
        entries = [entry for entry in directory.iterdir()]
    except OSError:
        return []
    return entries


def _score_transcript_file(entry: Path, stem_variants, dir_rank: int, extra_lang_hint: str = ""):
    suffix = entry.suffix.lower()
    if suffix not in TRANSCRIPT_EXTENSIONS or not entry.is_file():
        return None
    file_stem = entry.stem.casefold()
    for base_rank, target_stem in stem_variants:
        if file_stem == target_stem:
            return (
                dir_rank,
                base_rank * 2,
                _lang_rank(extra_lang_hint),
                TRANSCRIPT_PRIORITY.get(suffix, 9),
                entry.name.casefold(),
                entry,
            )
        for sep in (".", "_", "-"):
            prefix = f"{target_stem}{sep}"
            if file_stem.startswith(prefix):
                lang_part = file_stem[len(prefix) :]
                if not lang_part or " " in lang_part or len(lang_part) > 15:
                    continue
                return (
                    dir_rank,
                    base_rank * 2 + 1,
                    min(_lang_rank(lang_part), _lang_rank(extra_lang_hint)) if extra_lang_hint else _lang_rank(lang_part),
                    TRANSCRIPT_PRIORITY.get(suffix, 9),
                    entry.name.casefold(),
                    entry,
                )
    return None


def find_matching_transcript(video_path, root=None):
    """Find matching .vtt/.srt/.txt transcript next to video or in subs/subtitles/legendas subfolders."""
    parent = video_path.parent
    stem_cf = video_path.stem.casefold()
    stem_variants = [(0, stem_cf)]
    if Path(video_path.stem).suffix.lower() in VIDEO:
        alt_stem = Path(video_path.stem).stem.casefold()
        if alt_stem and alt_stem != stem_cf:
            stem_variants.append((1, alt_stem))

    scored = []
    # 1. Same folder as video
    for entry in _collect_dir_transcripts(parent):
        hit = _score_transcript_file(entry, stem_variants, dir_rank=0)
        if hit:
            scored.append(hit)

    # 2. Subtitle subdirectories next to video (subs/, subss/, subtitles/, legendas/, etc.)
    search_bases = [(1, parent)]
    if root is not None:
        root_path = Path(root)
        if root_path.is_dir() and root_path.resolve() != parent.resolve():
            search_bases.append((2, root_path))

    seen_dirs = set()
    for base_rank, base_dir in search_bases:
        for child in _collect_dir_transcripts(base_dir):
            if not child.is_dir() or child.name.casefold() not in SUBTITLE_DIR_NAMES:
                continue
            try:
                resolved_child = child.resolve()
            except OSError:
                continue
            if resolved_child in seen_dirs:
                continue
            seen_dirs.add(resolved_child)
            for item in child.rglob("*"):
                if not item.is_file():
                    continue
                rel_parts = item.relative_to(child).parts[:-1]
                lang_hint = rel_parts[-1] if rel_parts else ""
                hit = _score_transcript_file(item, stem_variants, dir_rank=base_rank, extra_lang_hint=lang_hint)
                if hit:
                    scored.append(hit)

    if scored:
        scored.sort(key=lambda row: row[:5])
        return scored[0][5]
    return None


def find_matching_attachments(video_path):
    """Find companion attachments (<stem>.pdf/.png/.zip/.md/.json/.excalidraw) next to video."""
    found = []
    for suffix in (".pdf", ".png", ".jpg", ".jpeg", ".webp", ".zip", ".md", ".json", ".excalidraw"):
        candidate = video_path.with_suffix(suffix)
        if candidate.is_file():
            found.append(candidate)
    return found


def scan(folder):
    cleaned = str(folder or "").strip().strip('"').strip("'")
    root = Path(cleaned).expanduser()
    if not cleaned or not root.is_absolute() or not root.is_dir():
        raise ValueError("Informe o caminho absoluto de uma pasta existente.")

    def order(path):
        return tuple(natural_sort_key(part) for part in path.relative_to(root).parts)

    videos = sorted((path for path in root.rglob("*") if path.suffix.lower() in VIDEO and path.is_file()), key=order)
    if not videos:
        raise ValueError("Nenhum vídeo compatível nesta pasta.")
    return root, videos


