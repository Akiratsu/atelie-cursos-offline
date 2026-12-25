@echo off
setlocal
chcp 65001 >nul
set "ATELIER_UPDATE_DIR=%~dp0"
set "ATELIER_UPDATE_SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:ATELIER_UPDATE_SELF,[Text.Encoding]::UTF8); $m='# === ATELIER_PS1_START ==='; $i=$t.LastIndexOf($m); if($i -lt 0){Write-Host 'Erro interno ao carregar script.' -ForegroundColor Red; exit 1}; & ([scriptblock]::Create($t.Substring($i+$m.Length)))"
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
# === ATELIER_PS1_START ===
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$RepoUrl = 'https://github.com/Akiratsu/atelie-cursos-offline'
$ZipUrl  = 'https://github.com/Akiratsu/atelie-cursos-offline/archive/refs/heads/main.zip'
$Branch  = 'main'

function Write-Info([string]$msg) { Write-Host $msg -ForegroundColor Cyan }
function Write-Ok([string]$msg)   { Write-Host $msg -ForegroundColor Green }
function Write-Warn([string]$msg) { Write-Host $msg -ForegroundColor Yellow }
function Write-Err([string]$msg)  { Write-Host $msg -ForegroundColor Red }

function Get-FileHashSafe([string]$path) {
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    }
    return ''
}

function Resolve-Layout([string]$startDir) {
    $d = [IO.Path]::GetFullPath($startDir).TrimEnd('\', '/')
    if (Test-Path -LiteralPath (Join-Path $d 'Iniciar.cmd')) {
        $parent = Split-Path -Path $d -Parent
        return @{
            AtelierDir = $d
            RepoRoot   = $parent
            HasParent  = ($parent -and (Test-Path -LiteralPath (Join-Path $parent '.git')) -or ((Split-Path -Leaf $d) -ieq 'atelier' -and (Test-Path -LiteralPath (Join-Path $parent 'README.md'))))
        }
    }
    $sub = Join-Path $d 'atelier'
    if (Test-Path -LiteralPath (Join-Path $sub 'Iniciar.cmd')) {
        return @{
            AtelierDir = $sub
            RepoRoot   = $d
            HasParent  = $true
        }
    }
    throw "Nao encontrei Iniciar.cmd em '$d' nem em '$sub'. Coloque Atualizar.cmd na raiz do Atelie (onde fica o Iniciar.cmd) ou na pasta pai do repositorio."
}

function Get-ConfiguredPort([string]$atelierDir) {
    $port = 8765
    $localCmd = Join-Path $atelierDir 'instancia.local.cmd'
    if (Test-Path -LiteralPath $localCmd) {
        $content = Get-Content -LiteralPath $localCmd -Raw -ErrorAction SilentlyContinue
        if ($content -match 'ATELIER_PORT=([0-9]{2,5})') {
            $port = [int]$matches[1]
        }
    }
    return $port
}

function Test-ServerRunning([int]$port) {
    try {
        $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop
        return ($null -ne $conn)
    } catch {
        return $false
    }
}

function Should-SkipAtelierRel([string]$rel) {
    $norm = $rel.Replace('\', '/').TrimStart('/')
    $first = ($norm -split '/')[0]
    if ($first -ieq '.venv') { return $true }
    if ($first -ieq 'dados') { return $true }
    if ($first -ilike 'dados-*') { return $true }
    if ($first -ieq '__pycache__') { return $true }
    if ($first -ieq 'instancia.local.cmd') { return $true }
    if ($norm -ieq 'frontend/node_modules' -or $norm -ilike 'frontend/node_modules/*') { return $true }
    if ($norm -ilike 'frontend/*.tsbuildinfo') { return $true }
    if ($norm -ieq 'Atualizar.cmd') { return $true }
    return $false
}

function Copy-TreeSafe([string]$srcDir, [string]$dstDir, [string]$selfFullPath) {
    $srcFull = [IO.Path]::GetFullPath($srcDir).TrimEnd('\', '/')
    $dstFull = [IO.Path]::GetFullPath($dstDir).TrimEnd('\', '/')
    $selfNorm = ''
    if ($selfFullPath) { $selfNorm = [IO.Path]::GetFullPath($selfFullPath).ToLowerInvariant() }

    # Clean stale hashed frontend assets before copying fresh build
    $srcAssets = Join-Path $srcFull 'static\spa\assets'
    $dstAssets = Join-Path $dstFull 'static\spa\assets'
    if (Test-Path -LiteralPath $srcAssets -PathType Container) {
        if (Test-Path -LiteralPath $dstAssets -PathType Container) {
            Get-ChildItem -LiteralPath $dstAssets -Force | Remove-Item -Force -Recurse -ErrorAction SilentlyContinue
        } else {
            New-Item -ItemType Directory -Path $dstAssets -Force | Out-Null
        }
    }

    $copied = 0
    $files = Get-ChildItem -LiteralPath $srcFull -Recurse -File -Force
    foreach ($f in $files) {
        $rel = $f.FullName.Substring($srcFull.Length).TrimStart('\', '/')
        if (Should-SkipAtelierRel $rel) { continue }
        $target = Join-Path $dstFull $rel
        if ($selfNorm -and ([IO.Path]::GetFullPath($target).ToLowerInvariant() -eq $selfNorm)) { continue }
        $targetParent = Split-Path -Path $target -Parent
        if (-not (Test-Path -LiteralPath $targetParent)) {
            New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
        }
        Copy-Item -LiteralPath $f.FullName -Destination $target -Force
        $copied++
    }
    return $copied
}

function Update-RequirementsIfNeeded([string]$atelierDir, [string]$oldHash) {
    $reqPath = Join-Path $atelierDir 'requirements.txt'
    $newHash = Get-FileHashSafe $reqPath
    $pyExe = Join-Path $atelierDir '.venv\Scripts\python.exe'
    if ($oldHash -and $newHash -and ($oldHash -ne $newHash) -and (Test-Path -LiteralPath $pyExe)) {
        Write-Info ''
        Write-Info 'requirements.txt mudou! Atualizando dependencias Python...'
        & $pyExe -m pip install -r $reqPath
        if ($LASTEXITCODE -ne 0) {
            throw 'Falha ao atualizar dependencias Python.'
        }
        Write-Ok 'Dependencias Python atualizadas.'
    }
}

try {
    Write-Host '==================================================' -ForegroundColor DarkGray
    Write-Host '   Atelie - Atualizador Automatico (GitHub)       ' -ForegroundColor White
    Write-Host '==================================================' -ForegroundColor DarkGray
    Write-Host ''

    $startDir = $env:ATELIER_UPDATE_DIR
    $selfPath = $env:ATELIER_UPDATE_SELF
    $layout = Resolve-Layout $startDir
    $atelierDir = $layout.AtelierDir
    $repoRoot = $layout.RepoRoot

    Write-Host "Pasta do Atelie: $atelierDir"
    Write-Host "Origem GitHub:   $RepoUrl ($Branch)"
    Write-Host ''

    # Warn if server appears to be running on its configured port
    $port = Get-ConfiguredPort $atelierDir
    if (Test-ServerRunning $port) {
        Write-Warn "AVISO: O servidor parece estar ativo na porta $port."
        Write-Warn 'Feche a janela do Iniciar.cmd antes de atualizar para evitar arquivos travados.'
        $ans = Read-Host 'Deseja continuar mesmo assim? (S/N)'
        if ($ans -notmatch '^(s|sim|y|yes)$') {
            Write-Host 'Atualizacao cancelada pelo usuario.'
            exit 0
        }
        Write-Host ''
    }

    $reqPath = Join-Path $atelierDir 'requirements.txt'
    $oldReqHash = Get-FileHashSafe $reqPath

    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    $gitRoot = ''
    if ($gitCmd) {
        if (Test-Path -LiteralPath (Join-Path $repoRoot '.git')) {
            $gitRoot = $repoRoot
        } elseif (Test-Path -LiteralPath (Join-Path $atelierDir '.git')) {
            $gitRoot = $atelierDir
        }
    }

    if ($gitRoot) {
        Write-Info "Modo Git detectado em: $gitRoot"
        Write-Info "Verificando novidades em origin/$Branch..."
        & git -C $gitRoot fetch origin $Branch
        if ($LASTEXITCODE -ne 0) {
            throw 'Falha ao conectar ao GitHub via Git. Verifique sua internet.'
        }
        $localSha = (& git -C $gitRoot rev-parse HEAD).Trim()
        $remoteSha = (& git -C $gitRoot rev-parse "origin/$Branch").Trim()
        if ($localSha -eq $remoteSha) {
            $lastLog = (& git -C $gitRoot log -1 --oneline).Trim()
            Write-Ok ''
            Write-Ok "Voce ja esta na versao mais atual! ($lastLog)"
            exit 0
        }
        Write-Info 'Baixando e aplicando atualizacao (seus dados em dados/ e .venv/ ficam intactos)...'
        & git -C $gitRoot pull --ff-only origin $Branch
        if ($LASTEXITCODE -ne 0) {
            throw 'Nao foi possivel aplicar git pull --ff-only (talvez existam arquivos modificados localmente). Nenhum dado seu foi apagado.'
        }
        $newLog = (& git -C $gitRoot log -1 --oneline).Trim()
        Write-Ok ''
        Write-Ok "Atualizado com sucesso via Git! Commit atual: $newLog"
    } else {
        Write-Info 'Modo Download Direto (sem pasta .git detectada).'
        Write-Info 'Baixando a versao mais recente do GitHub...'
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

        $tmpRoot = Join-Path ([IO.Path]::GetTempPath()) ("atelie_update_" + [guid]::NewGuid().ToString('N'))
        $zipPath = Join-Path $tmpRoot 'main.zip'
        $extPath = Join-Path $tmpRoot 'extracted'
        New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null
        try {
            if ($env:ATELIER_UPDATE_ZIP_OVERRIDE -and (Test-Path -LiteralPath $env:ATELIER_UPDATE_ZIP_OVERRIDE)) {
                Copy-Item -LiteralPath $env:ATELIER_UPDATE_ZIP_OVERRIDE -Destination $zipPath -Force
            } else {
                Invoke-WebRequest -Uri $ZipUrl -OutFile $zipPath -UseBasicParsing
            }
            Write-Info 'Extraindo arquivos...'
            Expand-Archive -LiteralPath $zipPath -DestinationPath $extPath -Force

            $extractedRoot = Get-ChildItem -LiteralPath $extPath -Directory | Select-Object -First 1
            if (-not $extractedRoot) {
                throw 'Arquivo ZIP baixado esta vazio ou invalido.'
            }
            $srcAtelier = Join-Path $extractedRoot.FullName 'atelier'
            if (-not (Test-Path -LiteralPath $srcAtelier -PathType Container)) {
                throw 'Pasta atelier/ nao encontrada dentro do ZIP do GitHub.'
            }

            Write-Info 'Atualizando arquivos da plataforma (preservando dados/, .venv/ e instancia.local.cmd)...'
            $copied = Copy-TreeSafe $srcAtelier $atelierDir $selfPath

            # Update root docs/meta files when running inside full repo layout
            if ($layout.HasParent -and ($repoRoot -ne $atelierDir)) {
                foreach ($rf in @('README.md', 'PRD.md', '.gitignore', '.gitattributes')) {
                    $sFile = Join-Path $extractedRoot.FullName $rf
                    if (Test-Path -LiteralPath $sFile -PathType Leaf) {
                        Copy-Item -LiteralPath $sFile -Destination (Join-Path $repoRoot $rf) -Force
                    }
                }
            }

            Write-Ok ''
            Write-Ok "Atualizado com sucesso! ($copied arquivo(s) sincronizado(s))"
            Write-Host 'Seus cursos, banco dados/, legendas, capas e .venv/ NAO foram alterados.' -ForegroundColor Gray
        } finally {
            if (Test-Path -LiteralPath $tmpRoot) {
                Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }

    Update-RequirementsIfNeeded $atelierDir $oldReqHash

    Write-Host ''
    Write-Ok 'Pronto! Abra o Iniciar.cmd e pressione Ctrl+F5 no navegador.'
    exit 0
} catch {
    Write-Host ''
    Write-Err "ERRO: $($_.Exception.Message)"
    exit 1
}
