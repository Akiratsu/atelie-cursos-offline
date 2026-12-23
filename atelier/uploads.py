import os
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
TRANSCRIPT_EXTENSIONS = {".txt", ".srt", ".vtt", ".idx"}
TRANSCRIPT_PRIORITY = {".vtt": 0, ".srt": 1, ".txt": 2, ".idx": 3}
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
IGNORED_DIR_NAMES = {
    "_atelier_assets",
    "__pycache__",
    ".git",
    ".venv",
    "node_modules",
}
LESSON_RESOURCE_FOLDER_SUFFIXES = (
    " - recursos",
    " - materiais",
    " - material",
    " - anexos",
    " - resources",
    " - assets",
    "_recursos",
    "_materiais",
    "_anexos",
    "_resources",
)
META_FILES = {"_curso_meta.json", "_formacao_meta.json"}
_PT_LANG_HINTS = {"pt", "pt-br", "pt_br", "ptbr", "por", "br", "portuguese", "portugues", "português"}
_EN_LANG_HINTS = {"en", "en-us", "en_us", "eng", "english", "ingles", "inglês"}
ATTACHMENT_EXTENSIONS = {
    ".rar", ".zip", ".7z", ".tar", ".gz", ".bz2",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".csv", ".rtf",
    ".txt", ".md", ".markdown", ".json", ".excalidraw",
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg",
    ".psd", ".ai", ".fig", ".sketch", ".xd", ".blend", ".clip", ".kra",
    ".sql", ".py", ".ts", ".tsx", ".js", ".jsx", ".html", ".css", ".yaml", ".yml", ".xml", ".ipynb",
}
TRANSCRIPT_LIMIT = 8 * 1024**2
_NUMERIC_PREFIX_RE = re.compile(
    r"^\s*(?:0\d{1,3}|[1-9]\d{0,2})\s*(?:[-–—]+|\.(?=\s)|\)(?=\s)|_(?=\s))\s*(.+)$"
)


def strip_numeric_prefix(name: str) -> str:
    """Remove leading ordering prefixes such as '01 - ', '1- ', '02. ', '03) '."""
    raw = str(name or "").strip()
    match = _NUMERIC_PREFIX_RE.match(raw)
    if match:
        cleaned = match.group(1).strip()
        if cleaned:
            return cleaned
    return raw


def clean_title_from_filename(filename: str) -> str:
    """Derive a clean lesson title from a video filename without extension or numeric prefix."""
    stem = Path(str(filename or "").strip()).stem
    cleaned = strip_numeric_prefix(stem) or stem
    return cleaned[:300]


def win_long_path(path: Path | str) -> str:
    """Return a Windows extended-length path (\\\\?\\...) when running on Windows."""
    raw = str(path)
    if not raw or os.name != "nt":
        return raw
    if raw.startswith("\\\\?\\"):
        return raw
    abs_path = os.path.abspath(raw)
    if abs_path.startswith("\\\\"):
        return "\\\\?\\UNC\\" + abs_path[2:]
    return "\\\\?\\" + abs_path


def strip_win_long_prefix(path: str) -> str:
    if path.startswith("\\\\?\\UNC\\"):
        return "\\\\" + path[8:]
    if path.startswith("\\\\?\\"):
        return path[4:]
    return path


def fs_is_file(path: Path | str | None) -> bool:
    if not path:
        return False
    try:
        return os.path.isfile(win_long_path(path))
    except OSError:
        return False


def fs_is_dir(path: Path | str | None) -> bool:
    if not path:
        return False
    try:
        return os.path.isdir(win_long_path(path))
    except OSError:
        return False


def fs_exists(path: Path | str | None) -> bool:
    if not path:
        return False
    try:
        return os.path.exists(win_long_path(path))
    except OSError:
        return False


def fs_stat_size(path: Path | str | None) -> int:
    if not path:
        return 0
    try:
        return os.stat(win_long_path(path)).st_size
    except OSError:
        return 0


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
    if not path.is_absolute() or str(path).startswith(("\\\\","//")) or not fs_is_file(path):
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
        with os.scandir(win_long_path(directory)) as it:
            return [Path(strip_win_long_prefix(entry.path)) for entry in it]
    except OSError:
        return []


def _walk_files(root_dir: Path) -> list[Path]:
    out: list[Path] = []
    try:
        for dirpath, _dirnames, filenames in os.walk(win_long_path(root_dir)):
            clean_dir = Path(strip_win_long_prefix(dirpath))
            for fn in filenames:
                out.append(clean_dir / fn)
    except OSError:
        return []
    return out


def _score_transcript_file(entry: Path, stem_variants, dir_rank: int, extra_lang_hint: str = ""):
    suffix = entry.suffix.lower()
    if suffix not in TRANSCRIPT_EXTENSIONS or not fs_is_file(entry):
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


def _collect_scored_transcripts(video_path, root=None):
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
        if fs_is_dir(root_path) and os.path.normcase(os.path.abspath(strip_win_long_prefix(str(root_path)))) != os.path.normcase(os.path.abspath(strip_win_long_prefix(str(parent)))):
            search_bases.append((2, root_path))

    seen_dirs = set()
    for base_rank, base_dir in search_bases:
        for child in _collect_dir_transcripts(base_dir):
            if not fs_is_dir(child) or child.name.casefold() not in SUBTITLE_DIR_NAMES:
                continue
            resolved_child = os.path.normcase(os.path.abspath(strip_win_long_prefix(str(child))))
            if resolved_child in seen_dirs:
                continue
            seen_dirs.add(resolved_child)
            for item in _walk_files(child):
                if not fs_is_file(item):
                    continue
                rel_parts = item.relative_to(child).parts[:-1]
                lang_hint = rel_parts[-1] if rel_parts else ""
                hit = _score_transcript_file(item, stem_variants, dir_rank=base_rank, extra_lang_hint=lang_hint)
                if hit:
                    scored.append(hit)

    scored.sort(key=lambda row: row[:5])
    return scored


def find_matching_transcript(video_path, root=None):
    """Find best matching .vtt/.srt/.txt transcript next to video or in subs/subtitles/legendas subfolders."""
    scored = _collect_scored_transcripts(video_path, root=root)
    return scored[0][5] if scored else None


def find_all_matching_transcripts(video_path, root=None):
    """Return all matching .vtt/.srt/.txt subtitle files for a video (used for batch renaming)."""
    scored = _collect_scored_transcripts(video_path, root=root)
    seen = set()
    files = []
    for row in scored:
        candidate = row[5]
        try:
            key = str(candidate.resolve()).casefold()
        except OSError:
            key = str(candidate).casefold()
        if key not in seen:
            seen.add(key)
            files.append(candidate)
    return files


def _stem_matches_video(entry_stem_cf: str, stem_cf: str, all_video_stems: set[str]) -> bool:
    if entry_stem_cf == stem_cf:
        return True
    matched_len = 0
    for sep in (" - ", ".", "_", "-"):
        if entry_stem_cf.startswith(f"{stem_cf}{sep}"):
            matched_len = len(stem_cf)
            break
    if not matched_len:
        return False
    # Ensure a longer video stem in the same directory doesn't own this file
    for other_stem in all_video_stems:
        if len(other_stem) <= matched_len:
            continue
        if entry_stem_cf == other_stem:
            return False
        for sep in (" - ", ".", "_", "-"):
            if entry_stem_cf.startswith(f"{other_stem}{sep}"):
                return False
    return True


def find_matching_resource_dirs(video_path: Path) -> list[Path]:
    """Find companion resource folders like '01 - Aula - Recursos/' next to video."""
    parent = video_path.parent
    stem_cf = video_path.stem.casefold()
    found = []
    for child in sorted(_collect_dir_transcripts(parent), key=lambda p: natural_sort_key(p.name)):
        if not fs_is_dir(child):
            continue
        cname = child.name.casefold()
        if cname in SUBTITLE_DIR_NAMES or cname in IGNORED_DIR_NAMES:
            continue
        if any(cname == f"{stem_cf}{sfx}" for sfx in LESSON_RESOURCE_FOLDER_SUFFIXES):
            found.append(child)
        elif cname == stem_cf:
            has_videos = any(p.suffix.lower() in VIDEO for p in _walk_files(child))
            if not has_videos:
                found.append(child)
    return found


def find_matching_attachments(video_path, matched_transcript=None):
    """Find companion attachments (.rar/.zip/.7z/.pdf/.txt/docs/images) and '<stem> - Recursos/' files."""
    parent = video_path.parent
    stem_cf = video_path.stem.casefold()
    entries = _collect_dir_transcripts(parent)
    all_video_stems = {
        entry.stem.casefold()
        for entry in entries
        if fs_is_file(entry) and entry.suffix.lower() in VIDEO
    }
    all_video_stems.add(stem_cf)

    transcript_key = (
        os.path.normcase(os.path.abspath(strip_win_long_prefix(str(matched_transcript))))
        if matched_transcript is not None
        else ""
    )

    found = []
    seen = set()
    for entry in sorted(entries, key=lambda p: natural_sort_key(p.name)):
        if not fs_is_file(entry):
            continue
        suffix = entry.suffix.lower()
        if suffix in VIDEO or suffix in {".vtt", ".srt"} or entry.name in META_FILES:
            continue
        if suffix not in ATTACHMENT_EXTENSIONS:
            continue
        key = os.path.normcase(os.path.abspath(strip_win_long_prefix(str(entry))))
        if transcript_key and key == transcript_key:
            continue
        if _stem_matches_video(entry.stem.casefold(), stem_cf, all_video_stems):
            if key not in seen:
                seen.add(key)
                found.append(entry)

    for res_dir in find_matching_resource_dirs(video_path):
        sub_items = sorted(
            _walk_files(res_dir),
            key=lambda p: tuple(natural_sort_key(part) for part in p.relative_to(res_dir).parts),
        )
        for item in sub_items:
            if item.suffix.lower() in VIDEO or item.name in META_FILES:
                continue
            key = os.path.normcase(os.path.abspath(strip_win_long_prefix(str(item))))
            if key not in seen:
                seen.add(key)
                found.append(item)

    return found


def scan(folder):
    cleaned = str(folder or "").strip().strip('"').strip("'")
    root = Path(cleaned).expanduser()
    if not cleaned or not root.is_absolute() or not fs_is_dir(root):
        raise ValueError("Informe o caminho absoluto de uma pasta existente.")

    def order(path):
        return tuple(natural_sort_key(part) for part in path.relative_to(root).parts)

    videos = []
    for path in _walk_files(root):
        if not fs_is_file(path) or path.suffix.lower() not in VIDEO:
            continue
        rel_parts = [part.casefold() for part in path.relative_to(root).parts[:-1]]
        if any(part in IGNORED_DIR_NAMES for part in rel_parts):
            continue
        videos.append(path)
    videos.sort(key=order)
    if not videos:
        raise ValueError("Nenhum vídeo compatível nesta pasta.")
    return root, videos


