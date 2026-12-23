"""Hardware-aware GPU detection and automatic dependency installer for subtitle generation.

Detects the local GPU vendor (NVIDIA, AMD, Intel, or CPU-only) and downloads the matching
prebuilt ``whisper.cpp`` runtime from GitHub so subtitle transcription runs on GPU without
requiring manual SDKs (CUDA Toolkit, ROCm, Vulkan SDK, or Visual C++ build tools):

- **AMD / Intel (Vulkan)**: ``seethebug/whisper.cpp-windows-vulkan`` (unmodified build of
  ``ggml-org/whisper.cpp`` ``b5907`` with ``GGML_VULKAN=ON`` and static CRT; fallback to
  ``lemonade-sdk/whisper.cpp-rocm`` ``v1.8.4`` Vulkan zip). Works out of the box on AMD
  Radeon RX 5700 (RDNA1 / gfx1010) and any Vulkan-capable AMD/Intel/NVIDIA GPU on Windows.
- **NVIDIA (CUDA)**: official ``ggml-org/whisper.cpp`` ``b5907`` CUDA 12.4 Windows x64 zip
  (fallback to CUDA 11.8 zip).
- **CPU (fallback)**: official ``ggml-org/whisper.cpp`` ``b5907`` Windows x64 CPU zip.

Also reuses GGML Whisper / Silero VAD models already downloaded by AutoSubs
(``%LOCALAPPDATA%\\com.autosubs\\models``) before downloading from Hugging Face.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import threading
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Callable

# ---------------------------------------------------------------------------
# Pinned prebuilt GitHub release sources (Windows x64)
# ---------------------------------------------------------------------------

WHISPER_CPP_SOURCES: dict[str, dict] = {
    "vulkan": {
        "label": "whisper.cpp Vulkan (AMD / Intel / NVIDIA)",
        "repo": "seethebug/whisper.cpp-windows-vulkan",
        "repo_url": "https://github.com/seethebug/whisper.cpp-windows-vulkan",
        "tag": "b5907-1",
        "filename": "whisper-win-x64-vulkan-b5907.zip",
        "url": "https://github.com/seethebug/whisper.cpp-windows-vulkan/releases/download/b5907-1/whisper-win-x64-vulkan-b5907.zip",
        "sha256": "504edde9059855271cca4573c605221dcdcdf941211f5d4de6822ab034800606",
        "approx_mb": 18,
        "fallback_url": "https://github.com/lemonade-sdk/whisper.cpp-rocm/releases/download/v1.8.4/whisper-v1.8.4-windows-vulkan-x64.zip",
        "fallback_repo": "lemonade-sdk/whisper.cpp-rocm",
        "fallback_filename": "whisper-v1.8.4-windows-vulkan-x64.zip",
    },
    "cuda": {
        "label": "whisper.cpp CUDA 12.4 (NVIDIA)",
        "repo": "ggml-org/whisper.cpp",
        "repo_url": "https://github.com/ggml-org/whisper.cpp",
        "tag": "b5907",
        "filename": "whisper-bin-win-cuda-12.4.0-x64.zip",
        "url": "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip",
        "sha256": "",
        "approx_mb": 702,
        "fallback_url": "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-11.8.0-x64.zip",
        "fallback_repo": "ggml-org/whisper.cpp",
        "fallback_filename": "whisper-bin-win-cuda-11.8.0-x64.zip",
    },
    "cpu": {
        "label": "whisper.cpp CPU x64",
        "repo": "ggml-org/whisper.cpp",
        "repo_url": "https://github.com/ggml-org/whisper.cpp",
        "tag": "b5907",
        "filename": "whisper-bin-x64.zip",
        "url": "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
        "sha256": "",
        "approx_mb": 9,
        "fallback_url": "",
        "fallback_repo": "",
        "fallback_filename": "",
    },
}

GGML_MODEL_FILES: dict[str, str] = {
    "tiny": "ggml-tiny.bin",
    "tiny.en": "ggml-tiny.en.bin",
    "base": "ggml-base.bin",
    "base.en": "ggml-base.en.bin",
    "small": "ggml-small.bin",
    "small.en": "ggml-small.en.bin",
    "medium": "ggml-medium.bin",
    "medium.en": "ggml-medium.en.bin",
    "large-v3-turbo": "ggml-large-v3-turbo.bin",
    "large-v3": "ggml-large-v3.bin",
}

GGML_HF_BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
SILERO_VAD_FILENAME = "ggml-silero-v5.1.2.bin"
SILERO_VAD_URL = (
    "https://github.com/seethebug/whisper.cpp-windows-vulkan/releases/download/"
    "b5907-1/ggml-silero-v5.1.2.bin"
)
SILERO_VAD_SHA256 = "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf"

_VIRTUAL_ADAPTER_HINTS = (
    "microsoft basic display",
    "microsoft remote display",
    "parsec virtual",
    "vmware svga",
    "virtualbox",
    "citrix",
    "indirect display",
    "spacedesk",
    "meta virtual",
    "rdpidd",
)

_INSTALL_LOCK = threading.Lock()
_HW_CACHE_LOCK = threading.Lock()
_HW_CACHE: dict | None = None


def _no_window_flags() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0


def _data_dir() -> Path:
    return Path(os.environ.get("ATELIER_DATA", Path(__file__).resolve().parent / "dados"))


def _whisper_bin_root() -> Path:
    custom = os.environ.get("ATELIER_WHISPER_CPP_DIR", "").strip()
    if custom:
        return Path(custom)
    return _data_dir() / "modelos" / "whisper-cpp-bin"


def _whisper_models_root() -> Path:
    return _data_dir() / "modelos" / "whisper-cpp"


def _autosubs_models_roots() -> list[Path]:
    roots: list[Path] = []
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            roots.append(Path(local_app) / "com.autosubs" / "models")
    else:
        home = Path.home()
        roots.extend(
            [
                home / ".local" / "share" / "com.autosubs" / "models",
                home / ".cache" / "com.autosubs" / "models",
                home / "Library" / "Application Support" / "com.autosubs" / "models",
            ]
        )
    return [p for p in roots if p.is_dir()]


# ---------------------------------------------------------------------------
# Hardware detection
# ---------------------------------------------------------------------------


def _classify_vendor(name: str) -> str:
    low = (name or "").lower()
    if any(tok in low for tok in ("nvidia", "geforce", "rtx ", "gtx ", "quadro", "tesla")):
        return "nvidia"
    if any(tok in low for tok in ("amd", "radeon", "ati ", "rx ", "ryzen")):
        return "amd"
    if any(tok in low for tok in ("intel", "arc ", "iris", "uhd graphics", "hd graphics")):
        return "intel"
    return "unknown"


def _is_virtual_adapter(name: str) -> bool:
    low = (name or "").lower()
    return any(hint in low for hint in _VIRTUAL_ADAPTER_HINTS)


def _probe_windows_gpus() -> list[dict]:
    gpus: list[dict] = []
    ps_cmd = (
        "Get-CimInstance Win32_VideoController | "
        "Select-Object Name, DriverVersion, AdapterRAM, VideoProcessor | "
        "ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            check=False,
            creationflags=_no_window_flags(),
        )
        raw = (proc.stdout or "").strip()
        if proc.returncode == 0 and raw:
            parsed = json.loads(raw)
            items = parsed if isinstance(parsed, list) else [parsed]
            for item in items:
                if not isinstance(item, dict):
                    continue
                name = str(item.get("Name") or "").strip()
                if not name or _is_virtual_adapter(name):
                    continue
                vendor = _classify_vendor(name)
                try:
                    vram_mb = int(round(int(item.get("AdapterRAM") or 0) / (1024 * 1024)))
                except (TypeError, ValueError):
                    vram_mb = 0
                gpus.append(
                    {
                        "name": name,
                        "vendor": vendor,
                        "driver_version": str(item.get("DriverVersion") or "").strip(),
                        "vram_mb": vram_mb,
                    }
                )
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    return gpus


def _probe_linux_gpus() -> list[dict]:
    gpus: list[dict] = []
    if shutil.which("lspci"):
        try:
            proc = subprocess.run(
                ["lspci"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=8,
                check=False,
            )
            if proc.returncode == 0:
                for line in (proc.stdout or "").splitlines():
                    if any(k in line for k in ("VGA compatible controller", "3D controller", "Display controller")):
                        desc = line.split(":", 2)[-1].strip()
                        if desc and not _is_virtual_adapter(desc):
                            gpus.append(
                                {
                                    "name": desc,
                                    "vendor": _classify_vendor(desc),
                                    "driver_version": "",
                                    "vram_mb": 0,
                                }
                            )
        except (OSError, subprocess.TimeoutExpired):
            pass
    return gpus


def _probe_macos_gpus() -> list[dict]:
    gpus: list[dict] = []
    try:
        proc = subprocess.run(
            ["system_profiler", "SPDisplaysDataType", "-json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            check=False,
        )
        if proc.returncode == 0 and (proc.stdout or "").strip():
            data = json.loads(proc.stdout)
            for item in data.get("SPDisplaysDataType", []) or []:
                name = str(item.get("sppci_model") or "").strip()
                if not name:
                    continue
                vendor = "apple" if "apple" in name.lower() else _classify_vendor(name)
                gpus.append({"name": name, "vendor": vendor, "driver_version": "", "vram_mb": 0})
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    return gpus


def _probe_vulkan() -> dict:
    has_dll = False
    if os.name == "nt":
        sys_root = os.environ.get("SystemRoot", r"C:\Windows")
        has_dll = (Path(sys_root) / "System32" / "vulkan-1.dll").is_file()
    else:
        has_dll = bool(shutil.which("vulkaninfo"))

    info = {
        "available": has_dll,
        "api_version": "",
        "devices": [],
    }
    vk_cmd = shutil.which("vulkaninfo")
    if not vk_cmd:
        return info

    try:
        proc = subprocess.run(
            [vk_cmd, "--summary"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            check=False,
            creationflags=_no_window_flags(),
        )
        out = (proc.stdout or "") + "\n" + (proc.stderr or "")
        devices: list[dict] = []
        current: dict = {}
        for line in out.splitlines():
            m_name = re.search(r"deviceName\s*=\s*(.+)", line)
            m_api = re.search(r"apiVersion\s*=\s*([^\s]+)", line)
            m_type = re.search(r"deviceType\s*=\s*([^\s]+)", line)
            m_vendor = re.search(r"vendorID\s*=\s*(0x[0-9a-fA-F]+)", line)
            if m_api and not current:
                current["api_version"] = m_api.group(1).strip()
            elif m_api:
                current["api_version"] = m_api.group(1).strip()
            if m_vendor:
                current["vendor_id"] = m_vendor.group(1).lower()
            if m_type:
                current["device_type"] = m_type.group(1).strip()
            if m_name:
                dname = m_name.group(1).strip()
                current["name"] = dname
                current["vendor"] = _classify_vendor(dname)
                if current["vendor"] == "unknown":
                    vid = current.get("vendor_id", "")
                    if vid == "0x1002":
                        current["vendor"] = "amd"
                    elif vid == "0x10de":
                        current["vendor"] = "nvidia"
                    elif vid == "0x8086":
                        current["vendor"] = "intel"
                devices.append(current)
                current = {}
        if devices:
            info["available"] = True
            info["devices"] = devices
            info["api_version"] = devices[0].get("api_version", "")
    except (OSError, subprocess.TimeoutExpired):
        pass
    return info


def _probe_nvidia_cuda() -> dict:
    ct2_cuda = False
    ct2_count = 0
    try:
        import ctranslate2

        ct2_count = int(ctranslate2.get_cuda_device_count())
        ct2_cuda = ct2_count > 0
    except Exception:
        pass

    nvidia_smi = bool(shutil.which("nvidia-smi"))
    smi_name = ""
    if nvidia_smi:
        try:
            proc = subprocess.run(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=8,
                check=False,
                creationflags=_no_window_flags(),
            )
            if proc.returncode == 0:
                lines = [ln.strip() for ln in (proc.stdout or "").splitlines() if ln.strip()]
                if lines:
                    smi_name = lines[0]
        except (OSError, subprocess.TimeoutExpired):
            pass

    return {
        "available": bool(ct2_cuda or smi_name),
        "nvidia_smi": bool(smi_name),
        "gpu_name": smi_name,
        "ctranslate2_cuda": ct2_cuda,
        "ctranslate2_device_count": ct2_count,
    }


def select_recommended_backend(
    gpus: list[dict],
    vulkan_info: dict,
    cuda_info: dict,
) -> tuple[str, str, dict | None]:
    """Choose the best whisper.cpp backend ('cuda', 'vulkan', or 'cpu') from hardware probes."""
    # Prefer discrete GPUs when multiple adapters are listed (e.g., laptop iGPU + dGPU)
    vk_devices = vulkan_info.get("devices") or []
    vk_has_nvidia = any(d.get("vendor") == "nvidia" for d in vk_devices)
    vk_has_amd = any(d.get("vendor") == "amd" for d in vk_devices)
    vk_has_intel = any(d.get("vendor") == "intel" for d in vk_devices)

    nvidia_gpu = next((g for g in gpus if g.get("vendor") == "nvidia"), None)
    amd_gpu = next((g for g in gpus if g.get("vendor") == "amd"), None)
    intel_gpu = next((g for g in gpus if g.get("vendor") == "intel"), None)

    if nvidia_gpu or cuda_info.get("available"):
        primary = nvidia_gpu or {"name": cuda_info.get("gpu_name") or "NVIDIA GPU", "vendor": "nvidia"}
        return "nvidia", "cuda", primary

    if amd_gpu or vk_has_amd:
        primary = amd_gpu or next((d for d in vk_devices if d.get("vendor") == "amd"), None)
        backend = "vulkan" if vulkan_info.get("available") else "cpu"
        return "amd", backend, primary

    if intel_gpu or vk_has_intel:
        primary = intel_gpu or next((d for d in vk_devices if d.get("vendor") == "intel"), None)
        backend = "vulkan" if vulkan_info.get("available") else "cpu"
        return "intel", backend, primary

    if vk_has_nvidia:
        primary = next((d for d in vk_devices if d.get("vendor") == "nvidia"), None)
        return "nvidia", "vulkan", primary

    return "cpu", "cpu", None


def detect_gpu_hardware(*, use_cache: bool = True) -> dict:
    """Detect local GPU vendor, name, Vulkan/CUDA capability, and recommended backend."""
    global _HW_CACHE
    if use_cache:
        with _HW_CACHE_LOCK:
            if _HW_CACHE is not None:
                return dict(_HW_CACHE)

    system = platform.system().lower()
    if system == "windows":
        gpus = _probe_windows_gpus()
    elif system == "darwin":
        gpus = _probe_macos_gpus()
    else:
        gpus = _probe_linux_gpus()

    vulkan_info = _probe_vulkan()
    cuda_info = _probe_nvidia_cuda()

    vendor, recommended_backend, primary_gpu = select_recommended_backend(gpus, vulkan_info, cuda_info)
    gpu_name = (primary_gpu or {}).get("name") or (gpus[0]["name"] if gpus else "CPU")
    driver_version = (primary_gpu or {}).get("driver_version", "")

    if vendor == "amd":
        dep_note = (
            "GPU AMD detectada — usa backend Vulkan (whisper.cpp) sem precisar de CUDA/ROCm SDK."
            if recommended_backend == "vulkan"
            else "GPU AMD detectada, mas driver Vulkan não encontrado. Atualize o driver AMD Adrenalin."
        )
    elif vendor == "nvidia":
        dep_note = "GPU NVIDIA detectada — usa backend CUDA (whisper.cpp / faster-whisper)."
    elif vendor == "intel":
        dep_note = (
            "GPU Intel detectada — usa backend Vulkan (whisper.cpp)."
            if recommended_backend == "vulkan"
            else "GPU Intel detectada, mas driver Vulkan não encontrado."
        )
    else:
        dep_note = "Nenhuma GPU dedicada compatível detectada — modo CPU."

    result = {
        "os": system,
        "arch": platform.machine().lower(),
        "vendor": vendor,
        "gpu_name": gpu_name,
        "driver_version": driver_version,
        "gpus": gpus,
        "vulkan": vulkan_info,
        "cuda": cuda_info,
        "recommended_backend": recommended_backend,
        "has_gpu": vendor in {"nvidia", "amd", "intel"} and recommended_backend in {"cuda", "vulkan"},
        "note": dep_note,
    }
    with _HW_CACHE_LOCK:
        _HW_CACHE = dict(result)
    return result


# ---------------------------------------------------------------------------
# Dependency & model management
# ---------------------------------------------------------------------------


def get_backend_dependency_spec(backend: str | None = None, gpu_info: dict | None = None) -> dict:
    """Return the pinned GitHub download specification for the chosen backend."""
    hw = gpu_info or detect_gpu_hardware()
    chosen = (backend or hw["recommended_backend"] or "cpu").strip().lower()
    if chosen not in WHISPER_CPP_SOURCES:
        chosen = "cpu"
    spec = dict(WHISPER_CPP_SOURCES[chosen])
    spec["backend"] = chosen
    spec["install_dir"] = str(_whisper_bin_root() / chosen)
    return spec


def find_whisper_cpp_exe(backend: str | None = None) -> str:
    """Locate an installed ``whisper-cli.exe`` (or ``whisper-cli``) binary for ``backend``."""
    chosen = (backend or detect_gpu_hardware()["recommended_backend"] or "cpu").strip().lower()
    search_dirs = [_whisper_bin_root() / chosen]
    if chosen != "cpu":
        search_dirs.append(_whisper_bin_root() / "cpu")
    env_exe = os.environ.get("ATELIER_WHISPER_CPP_EXE", "").strip().strip('"')
    if env_exe and Path(env_exe).is_file():
        return str(Path(env_exe).resolve())

    exe_names = ("whisper-cli.exe", "main.exe") if os.name == "nt" else ("whisper-cli", "main")
    for folder in search_dirs:
        if not folder.is_dir():
            continue
        for exe_name in exe_names:
            direct = folder / exe_name
            if direct.is_file():
                return str(direct.resolve())
            for match in folder.rglob(exe_name):
                if match.is_file():
                    return str(match.resolve())
    return ""


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().lower()


def _download_file(
    url: str,
    dest: Path,
    *,
    expected_sha256: str = "",
    progress_cb: Callable[[float, str], None] | None = None,
    label: str = "",
    timeout: int = 120,
) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = dest.with_suffix(dest.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "Atelie-Cursos-Offline/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            total = int(resp.headers.get("Content-Length") or 0)
            downloaded = 0
            with open(tmp_path, "wb") as out:
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
                    downloaded += len(chunk)
                    if progress_cb and total > 0:
                        pct = min(99.0, (downloaded / total) * 100.0)
                        progress_cb(pct, label or dest.name)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise

    if expected_sha256:
        actual = _sha256_file(tmp_path)
        if actual != expected_sha256.lower():
            tmp_path.unlink(missing_ok=True)
            raise RuntimeError(
                f"Falha na verificação SHA-256 de {dest.name} (esperado {expected_sha256[:12]}..., obtido {actual[:12]}...)."
            )

    os.replace(tmp_path, dest)
    return dest


def ensure_gpu_dependencies(
    *,
    backend: str | None = None,
    force: bool = False,
    progress_cb: Callable[[float, str], None] | None = None,
) -> dict:
    """Detect GPU hardware and download/install the matching ``whisper.cpp`` runtime from GitHub.

    - NVIDIA → CUDA 12.4 binary from ``ggml-org/whisper.cpp``
    - AMD / Intel → Vulkan binary from ``seethebug/whisper.cpp-windows-vulkan``
    - CPU → CPU binary from ``ggml-org/whisper.cpp``
    """
    hw = detect_gpu_hardware(use_cache=not force)
    chosen = (backend or hw["recommended_backend"] or "cpu").strip().lower()
    if chosen not in WHISPER_CPP_SOURCES:
        chosen = "cpu"

    if os.name != "nt":
        existing = find_whisper_cpp_exe(chosen)
        return {
            "ok": bool(existing),
            "backend": chosen,
            "vendor": hw["vendor"],
            "gpu_name": hw["gpu_name"],
            "exe_path": existing,
            "already_installed": bool(existing),
            "message": (
                f"whisper-cli encontrado em {existing}"
                if existing
                else "Download automático de binários pré-compilados está disponível para Windows x64. "
                "No Linux/macOS instale whisper.cpp (com Vulkan/Metal) ou use AutoSubs."
            ),
        }

    with _INSTALL_LOCK:
        existing = "" if force else find_whisper_cpp_exe(chosen)
        if existing and Path(existing).parent.name == chosen:
            return {
                "ok": True,
                "backend": chosen,
                "vendor": hw["vendor"],
                "gpu_name": hw["gpu_name"],
                "exe_path": existing,
                "already_installed": True,
                "source_repo": WHISPER_CPP_SOURCES[chosen]["repo"],
                "source_url": WHISPER_CPP_SOURCES[chosen]["repo_url"],
                "message": f"Dependência {chosen.upper()} já instalada para {hw['gpu_name']}.",
            }
        # Also accept nested extraction directories inside _whisper_bin_root()/chosen
        target_dir = _whisper_bin_root() / chosen
        if not force and existing and target_dir in Path(existing).resolve().parents:
            return {
                "ok": True,
                "backend": chosen,
                "vendor": hw["vendor"],
                "gpu_name": hw["gpu_name"],
                "exe_path": existing,
                "already_installed": True,
                "source_repo": WHISPER_CPP_SOURCES[chosen]["repo"],
                "source_url": WHISPER_CPP_SOURCES[chosen]["repo_url"],
                "message": f"Dependência {chosen.upper()} já instalada para {hw['gpu_name']}.",
            }

        spec = get_backend_dependency_spec(chosen, hw)
        cache_dir = _whisper_bin_root() / "_downloads"
        cache_dir.mkdir(parents=True, exist_ok=True)

        attempts = [(spec["url"], spec["filename"], spec["sha256"], spec["repo"])]
        if spec.get("fallback_url"):
            attempts.append(
                (spec["fallback_url"], spec["fallback_filename"], "", spec.get("fallback_repo") or spec["repo"])
            )

        last_err: Exception | None = None
        for url, filename, sha256, repo in attempts:
            zip_path = cache_dir / filename
            try:
                if progress_cb:
                    progress_cb(5.0, f"Baixando {spec['label']} ({repo})...")
                _download_file(
                    url,
                    zip_path,
                    expected_sha256=sha256,
                    progress_cb=progress_cb,
                    label=f"Baixando {filename}",
                )
                if target_dir.exists():
                    shutil.rmtree(target_dir, ignore_errors=True)
                target_dir.mkdir(parents=True, exist_ok=True)
                if progress_cb:
                    progress_cb(95.0, f"Extraindo {filename}...")
                with zipfile.ZipFile(zip_path, "r") as zf:
                    zf.extractall(target_dir)
                zip_path.unlink(missing_ok=True)

                exe = find_whisper_cpp_exe(chosen)
                if not exe or (target_dir not in Path(exe).resolve().parents and Path(exe).resolve().parent != target_dir.resolve()):
                    raise RuntimeError(f"whisper-cli.exe não encontrado após extrair {filename}.")

                # Record installed manifest for transparency
                manifest = {
                    "backend": chosen,
                    "vendor": hw["vendor"],
                    "gpu_name": hw["gpu_name"],
                    "source_repo": repo,
                    "source_url": url,
                    "filename": filename,
                    "exe_path": exe,
                }
                (target_dir / "install_manifest.json").write_text(
                    json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                if progress_cb:
                    progress_cb(100.0, f"{spec['label']} pronto!")
                return {
                    "ok": True,
                    "backend": chosen,
                    "vendor": hw["vendor"],
                    "gpu_name": hw["gpu_name"],
                    "exe_path": exe,
                    "already_installed": False,
                    "source_repo": repo,
                    "source_url": url,
                    "message": f"Dependência {chosen.upper()} instalada com sucesso ({repo}) para {hw['gpu_name']}.",
                }
            except (urllib.error.URLError, OSError, zipfile.BadZipFile, RuntimeError) as exc:
                last_err = exc
                zip_path.unlink(missing_ok=True)

        raise RuntimeError(
            f"Falha ao baixar dependência {chosen.upper()} para {hw['gpu_name']}: {last_err}"
        )


def find_ggml_model(model_name: str) -> str:
    """Locate a cached GGML model file in Atelie data dir or AutoSubs local cache."""
    clean = (model_name or "small").strip().lower()
    filename = GGML_MODEL_FILES.get(clean, GGML_MODEL_FILES["small"])

    local_candidate = _whisper_models_root() / filename
    if local_candidate.is_file() and local_candidate.stat().st_size > 1_000_000:
        return str(local_candidate.resolve())

    for root in _autosubs_models_roots():
        for match in root.rglob(filename):
            if match.is_file() and match.stat().st_size > 1_000_000:
                return str(match.resolve())
    return ""


def ensure_whisper_cpp_model(
    model_name: str = "small",
    *,
    progress_cb: Callable[[float, str], None] | None = None,
) -> str:
    """Return path to GGML model file, reusing AutoSubs cache or downloading from Hugging Face."""
    clean = (model_name or "small").strip().lower()
    if clean not in GGML_MODEL_FILES:
        clean = "small"
    existing = find_ggml_model(clean)
    if existing:
        return existing

    filename = GGML_MODEL_FILES[clean]
    dest = _whisper_models_root() / filename
    url = f"{GGML_HF_BASE_URL}/{filename}"
    if progress_cb:
        progress_cb(0.0, f"Baixando modelo Whisper ({filename})...")
    _download_file(url, dest, progress_cb=progress_cb, label=filename, timeout=300)
    return str(dest.resolve())


def find_vad_model() -> str:
    """Locate Silero VAD GGML model (reusing AutoSubs cache if present)."""
    local_candidate = _whisper_models_root() / SILERO_VAD_FILENAME
    if local_candidate.is_file() and local_candidate.stat().st_size > 100_000:
        return str(local_candidate.resolve())
    for root in _autosubs_models_roots():
        for match in root.rglob(SILERO_VAD_FILENAME):
            if match.is_file() and match.stat().st_size > 100_000:
                return str(match.resolve())
    return ""


def ensure_vad_model() -> str:
    existing = find_vad_model()
    if existing:
        return existing
    dest = _whisper_models_root() / SILERO_VAD_FILENAME
    try:
        _download_file(SILERO_VAD_URL, dest, expected_sha256=SILERO_VAD_SHA256, label=SILERO_VAD_FILENAME)
        return str(dest.resolve())
    except Exception:
        return ""


def list_cached_ggml_models() -> list[dict]:
    found: list[dict] = []
    seen: set[str] = set()
    for model_id, filename in GGML_MODEL_FILES.items():
        p = find_ggml_model(model_id)
        if p and model_id not in seen:
            seen.add(model_id)
            size_mb = round(Path(p).stat().st_size / (1024 * 1024), 1)
            found.append({"id": model_id, "filename": filename, "path": p, "size_mb": size_mb})
    return found


def get_gpu_status(*, refresh: bool = False) -> dict:
    """Return full status of detected GPU hardware, recommended backend, and installed runtimes."""
    hw = detect_gpu_hardware(use_cache=not refresh)
    recommended = hw["recommended_backend"]
    spec = get_backend_dependency_spec(recommended, hw)
    exe_path = find_whisper_cpp_exe(recommended)
    installed_for_backend = False
    install_manifest: dict = {}
    target_dir = _whisper_bin_root() / recommended
    if exe_path:
        ep = Path(exe_path).resolve()
        installed_for_backend = target_dir.resolve() in ep.parents or ep.parent == target_dir.resolve()
        mf = target_dir / "install_manifest.json"
        if mf.is_file():
            try:
                install_manifest = json.loads(mf.read_text(encoding="utf-8"))
            except ValueError:
                install_manifest = {}

    return {
        "os": hw["os"],
        "arch": hw["arch"],
        "vendor": hw["vendor"],
        "gpu_name": hw["gpu_name"],
        "driver_version": hw["driver_version"],
        "gpus": hw["gpus"],
        "has_gpu": hw["has_gpu"],
        "vulkan": hw["vulkan"],
        "cuda": hw["cuda"],
        "recommended_backend": recommended,
        "recommended_label": spec["label"],
        "recommended_repo": spec["repo"],
        "recommended_repo_url": spec["repo_url"],
        "recommended_approx_mb": spec["approx_mb"],
        "backend_installed": installed_for_backend,
        "whisper_cpp_exe": exe_path,
        "install_manifest": install_manifest,
        "cached_ggml_models": list_cached_ggml_models(),
        "vad_model_available": bool(find_vad_model()),
        "note": hw["note"],
        "sources": {
            k: {
                "label": v["label"],
                "repo": v["repo"],
                "repo_url": v["repo_url"],
                "tag": v["tag"],
                "filename": v["filename"],
                "approx_mb": v["approx_mb"],
            }
            for k, v in WHISPER_CPP_SOURCES.items()
        },
    }
