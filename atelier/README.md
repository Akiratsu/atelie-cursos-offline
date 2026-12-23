# Ateliê — Documentação Técnica e Guia de Uso

Plataforma LMS privada e offline para estudar acervos locais com vídeos, legendas, transcrições, prompts, e-books, copilotos modulares e integração nativa com IA via **MCP (`mcp_server.py`)**.

---

## Sumário

1. [Instalação e Execução (Windows)](#1-instalação-e-execução-windows)
2. [Recursos da Plataforma (Aluno & Admin)](#2-recursos-da-plataforma-aluno--admin)
3. [Copiloto IA + Servidor MCP Local](#3-copiloto-ia--servidor-mcp-local)
4. [Legendas (`.srt`/`.vtt`), Transcrição (`TXT`/`SRT`/`VTT`) e IA Offline](#4-legendas-srtvtt-transcrição-txtsrtvtt-e-ia-offline)
5. [Backup, Restauração e Recuperação de Senha](#5-backup-restauração-e-recuperação-de-senha)
6. [Guia para Desenvolvedores (DEV)](#6-guia-para-desenvolvedores-dev)

---

## 1. Instalação e Execução (Windows)

### Rodando o servidor local
1. Execute **`Iniciar.cmd`** na pasta `atelier`.
2. Se ainda não houver `.venv`, o script cria o ambiente virtual usando Python 3.13 (ou `python` do `PATH`) e instala `requirements.txt`.
3. O servidor sobe em loopback (`127.0.0.1`), cria/migra automaticamente o SQLite em `dados/biblioteca.sqlite` e abre o navegador padrão.
4. No primeiro acesso, a tela `/login` permite cadastrar o primeiro usuário **`root` (Administrador)**.

### Rodando múltiplas instâncias no mesmo PC
O gerenciador [`local_server.py`](local_server.py) usa `instancia.lock` e testa `/_atelie/instancia` para evitar subir duas vezes a mesma cópia e escolhe a próxima porta livre automaticamente a partir de `ATELIER_PORT` (padrão `8765`).

Para fixar uma porta (por exemplo `8766`) ou desligar abertura automática de aba sem editar arquivos versionados, crie um arquivo `instancia.local.cmd` (ignorado pelo Git) ao lado de `Iniciar.cmd`:

```bat
@echo off
set "ATELIER_PORT=8766"
set "ATELIER_OPEN_BROWSER=0"
```

---

## 2. Recursos da Plataforma (Aluno & Admin)

### Estrutura do Catálogo (4 Níveis + Dupla Camada)
1. **Categorias Personalizadas no Topo (`TopNav` + `/formacoes` + `portal_categories`):**
   - Além de **`Formações`** e **`Especializações`**, o **Admin Studio** permite criar e remover categorias personalizadas para o seletor do canto superior esquerdo e `/formacoes`, além de oferecer a **Área de Edição (Individual ou Multi)** para isolar 1 ou várias formações sem poluir o estúdio com dezenas de cursos de uma vez.
2. **Trilhas Guiadas N:N (`/trilha/:id`):**
   - Conteúdo guiado independente (`kind='trilha'`) vinculado a **1 ou várias formações/categorias** (`formation_trails`) — nunca exibido como uma categoria avulsa — reutilizando **cursos existentes ou novos** (`trail_courses`).
   - Possui banner hero, barra **`Ver caminho`** (`X de Y etapas`), botão **`Ativar trilha`**, linha do tempo vertical por seção com etapas circulares horizontais (**`▶ COMEÇAR`** / **`✓ CONCLUÍDO`** / **`🔒`** com bloqueio sequencial configurável).
3. **Sessões vs. Abertura Direta (`/curso/:id`):**
   - **1 Sessão/Módulo** (no modo `auto`): abre **direto no player** com os Módulos Internos na barra lateral.
   - **2+ Sessões/Módulos** (no modo `auto`): abre a **aba Sessões** com os cards de cada sessão; clicar em qualquer card leva direto ao player daquela sessão isolada.
   - O modo pode ser forçado por curso em **Configurar Curso** (`auto`, `direct`, `modules`).
4. **Módulos Internos (`lessons.topic` + `modules.topics_json`):**
   - No **Admin Studio**, cada sessão permite criar seções internas vazias (ex: `Introdução`, `Entendendo o MCP`), reordenar (`↑`/`↓`), renomear, excluir seção (sem apagar aulas) e mover aulas pelo seletor rápido.

### Player LMS & Estudo (`/aula/:id`)
* **Player `muxinc/media-chrome` ([`VideoPlayer.tsx`](frontend/src/components/VideoPlayer.tsx)):** Tela cheia (`Fullscreen` + duplo clique), Picture-in-Picture, salto ±10s, velocidade (`0.5×`–`2×`), volume, botão **`CC`** e menu **Estilo das Legendas (Estilo YouTube)** para mover verticalmente (`↑ Subir` / `↓ Descer`), escolher fonte, tamanho, cor e fundo.
* **Desfazer Conclusão:** Aulas concluídas exibem **`Concluída · Desfazer`** para voltar `done = 0` e remover os 20 XP daquela aula até você rever e concluir novamente.
* **Menu Lateral (`☰`), Dropdown `Links` e Biblioteca `/ebooks`:** Configuráveis na aba **`Links & E-books`** do Admin para adicionar links externos/internos ao menu e enviar PDFs/materiais para leitura offline em modal ou download.
* **Temas Dark & Busca:** 6 paletas escuras + modo claro em `/configuracoes` e busca global rápida via **`Ctrl+K`**.

### Gerador de Capas com IA (Individual & em Cadeia)
* **Provedores Plugáveis (em Admin → Sistema & IA):**
  * **Gratuito / Sem chave:** **`Pollinations.ai`** (`flux`) e **`Gerador Offline (Pillow)`** (100% local, sem internet ou créditos).
  * **BYOK (Traga sua chave / créditos):** **Google Gemini** (`gemini-nano-banana-2.1` via Interactions API), **Hugging Face Inference** (`FLUX.1-schnell`), **OpenAI Images** (`gpt-image-1` / `dall-e-3`) e **API Compatível / SD WebUI** (Automatic1111, Forge, OpenRouter).
* **Geração Individual com Pré-visualização:** nos editores de **Formação** (desktop/mobile), **Trilha**, **Curso** (vertical e horizontal) e **Sessão/Módulo**, o botão **`Gerar com IA`** permite escolher estilo (`SaaS Dark`, `Editorial Minimal`, `Cyber AI`, `Criativo Vibrante`), ajustar ou regenerar o prompt e aplicar a capa já convertida em `.webp`.
* **Geração em Cadeia:** botões **`Gerar Capas em Cadeia`** e **`Capas com IA`** no topo da Formação, Trilha ou Curso geram em fila todas as capas faltantes (com opção de incluir ou não módulos/sessões, pular capas existentes e interromper a fila após o item atual).
* **Segurança:** a chave `image_api_key` fica armazenada apenas no SQLite local, é mascarada nas respostas da API REST e removida automaticamente nos backups portáteis (`.zip`).

---

## 3. Copiloto IA + Servidor MCP Local

### Copiloto IA nos Módulos
* Em **Admin Studio → Curso**, clique em **`+ Copiloto IA`** / **`Copiloto IA`** no cabeçalho de qualquer módulo para cadastrar subtítulo, prompt estruturado em Markdown e vídeo explicativo (com botão **`Pré-visualizar como aluno`**).
* Quando cadastrado, o card **`COPILOTO IA — Copie e cole na sua IA`** aparece automaticamente na barra direita das aulas daquele módulo, oferecendo **`Copiar para a IA`** e **`Copiar + MCP`**.

### Conectar Claude Code, Codex CLI, Cursor ou Antigravity via MCP
1. Acesse **`/perfil`** na barra superior, dê um nome para a conexão e marque os cursos autorizados.
2. Copie o comando gerado para **Claude Code (CLI)**, bloco **TOML do Codex CLI (`~/.codex/config.toml`)** ou **JSON do Cursor / Antigravity**.
3. O servidor stdio [`mcp_server.py`](mcp_server.py) autentica pelo hash SHA-256 do `ATELIER_MCP_TOKEN` sem expor o banco a outros cursos e disponibiliza as ferramentas:
   * `listar_cursos(pagina=1)` — formações, trilhas, cursos e contagem de módulos/aulas;
   * `listar_aulas(curso, pagina=1)` — aulas ordenadas com status de transcrição, prompts, recursos e copiloto;
   * `buscar_conteudo(pergunta, curso=None)` (alias `buscar_trechos`) — busca textual em transcrições, prompts, tarefas e anexos;
   * `ler_aula(aula, pagina=1)` (alias `consultar_aula`) — descrição, transcrição paginada (12k chars), lista de prompts, tarefas, OCR, links e copiloto;
   * `ler_recurso(recurso_id)` — lê arquivos de texto anexados (`.txt`, `.md`, `.json`, `.excalidraw`, código-fonte, `.sql`, etc.);
   * `obter_copiloto(curso, modulo=None)` — retorna o prompt completo do Copiloto IA do módulo/curso + aulas vinculadas;
   * `preparar_projeto(curso, objetivo, modulo=None)` — agrega Copiloto IA, aulas e trechos relacionados para iniciar projetos no IDE/CLI.

---

## 4. Estúdio de Legendas (GPU AMD/NVIDIA), Tradução e IA Offline

* **Detecção Automática de Hardware GPU ([`gpu_backend.py`](gpu_backend.py)):**
  * **AMD / Intel (Vulkan):** baixa automaticamente `whisper.cpp` Vulkan pré-compilado de [`seethebug/whisper.cpp-windows-vulkan`](https://github.com/seethebug/whisper.cpp-windows-vulkan) (`b5907-1`, verificado por SHA-256; fallback [`lemonade-sdk/whisper.cpp-rocm`](https://github.com/lemonade-sdk/whisper.cpp-rocm)), **sem precisar de CUDA Toolkit, ROCm SDK ou Visual C++ Build Tools**. Testado na **AMD Radeon RX 5700** (`Vulkan 1.4`, ~8× tempo real no modelo `small`).
  * **NVIDIA (CUDA):** baixa automaticamente `whisper.cpp` CUDA oficial de [`ggml-org/whisper.cpp`](https://github.com/ggml-org/whisper.cpp) (`b5907`, CUDA 12.4 com fallback 11.8).
  * **CPU:** fallback automático quando não há GPU compatível ou driver Vulkan.
  * **Cache compartilhado:** reaproveita modelos GGML e Silero VAD (`ggml-silero-v5.1.2.bin`) já baixados pelo AutoSubs em `%LOCALAPPDATA%\com.autosubs\models`.
  > No **Gerenciador de Tarefas do Windows**, o uso Vulkan da GPU AMD aparece em **`Compute 0`** (não no gráfico padrão `3D`).
* **Geração de Legendas com Progresso em Tempo Real ([`subtitle_generator.py`](subtitle_generator.py) & [`subtitle_jobs.py`](subtitle_jobs.py)):**
  * **Ordem padrão (`auto`):** `whisper.cpp` GPU com `-pp` (**porcentagem real em tempo real** direto da GPU) → **`AutoSubs.exe` CLI** (headless com `--gpu`/`--no-gpu` e streaming de etapas ao vivo, sem precisar abrir a interface gráfica) → **`faster-whisper`** (fallback final por segmento).
  * **Monitor de Fila em Tempo Real (`?secao=legendas`):** polling de `1s`, barra da aula atual (`%` + estágio + cronômetro decorrido), barra geral ponderada da fila, badge da GPU ativa, cancelamento imediato do subprocesso e persistência automática de **Formação**, **Curso selecionado**, **Origem → Destino**, **Motor** e filtros em `localStorage` (`atelier_subtitles_ui_state_v1`).
  * **Seleção Estrita:** ao marcar 1 ou mais aulas, os botões do topo trocam automaticamente para **`Gerar Selecionadas (N)`** / **`Traduzir Selecionadas (N)`** e a API `/api/admin/subtitles/enqueue` valida estritamente `lesson_ids` (nunca expande para o curso inteiro se a seleção vier vazia).
* **Tradução em Lote & VobSub ([`subtitle_translator.py`](subtitle_translator.py) & [`vobsub.py`](vobsub.py)):**
  * Provedores suportados: **Google Tradutor (gratuito em lote)**, **Google Cloud API v2**, **Argos Translate (100% offline)**, **OpenAI GPT** e **DeepSeek**, preservando timestamps 100%.
  * Suporta `.srt`, `.vtt`, `.txt` e **`.idx/.sub` (VobSub)** com OCR offline e conversão para WebVTT no player; permite correção/exclusão de siglas em massa e mantém pastas externas intactas salvando saídas em `Acervo/_Externos`.
* **Legendas Nativas + Estilo ao Vivo:** Ao enviar `.srt` ou `.vtt` em qualquer idioma (UTF-8, UTF-16 ou CP1252), o endpoint `/aula/<id>/legendas.vtt` normaliza e entrega WebVTT ao player com overlay estilizado sincronizado, permitindo redimensionar, trocar cores/fundo e subir/descer a legenda livremente na tela (`localStorage`). Transcrições `.txt` puras (sem timestamps) ficam apenas para leitura, botão Copiar e consultas MCP/IA.
* **Preferência ao Copiar Transcrição:** Por padrão, o botão **`Copiar transcrição`** no topo da aula entrega **`TXT`** limpo (sem timestamps) para facilitar o uso em IAs, com seletor rápido **`TXT | SRT | VTT`** ao lado. Você pode alterar o padrão global e o comportamento automático de legendas em **Admin Studio → Sistema & IA**.
* **Whisper Local (`faster-whisper`):** Baixe um modelo CTranslate2 (ex: `Systran/faster-whisper-tiny`) em `dados/modelos/whisper-tiny` ou aponte `ATELIER_WHISPER_MODEL`. Configure `ATELIER_SPEECH_LANG=pt` para forçar idioma.
* **Tesseract OCR:** Detectado automaticamente em `C:\Program Files\Tesseract-OCR\tesseract.exe` (ou configure `ATELIER_TESSERACT` e `ATELIER_OCR_LANG`).
* **Ollama (Assistente IA):** Mantenha o serviço local ativo em `http://127.0.0.1:11434` com `qwen2.5:0.5b` (ou outro via `ATELIER_OLLAMA_MODEL`), recomendando `OLLAMA_NO_CLOUD=1`.

---

## 5. Backup, Restauração e Recuperação de Senha

### Backup Portátil (ZIP)
Feche o servidor antes de exportar ou restaurar:

```powershell
.\.venv\Scripts\python.exe backup.py exportar D:\Backups\atelie.zip
.\.venv\Scripts\python.exe backup.py restaurar D:\Backups\atelie.zip D:\AtelieRestaurado
$env:ATELIER_DATA = "D:\AtelieRestaurado"
.\Iniciar.cmd
```

O backup empacota o `biblioteca.sqlite`, capas de formações/trilhas/cursos/módulos, vídeos (inclusive importados de pastas externas), anexos, vídeos de copiloto e e-books (`platform_resources`), removendo tokens MCP ativos e chaves `image_api_key` por segurança.

### Gerenciar ou Recuperar Conta Root no Terminal
Execute `Gerenciar-Admin.bat` (ou `.venv\Scripts\python.exe admin_local.py --dados .\dados`) para listar contas, redefinir senha (invalidando sessões e tokens antigos), criar novo administrador ou renomear login.

---

## 6. Guia para Desenvolvedores (DEV)

### Estrutura do Projeto (`atelier/`)
```text
atelier/
├── app.py              # Entrada Flask, rotas SPA, streaming Range HTTP 206, WebVTT (/legendas.vtt) e arquivos
├── api.py              # API REST JSON (/api/*) para Autenticação, Aluno e Admin Studio
├── app_state.py        # Configuração DATA/PORT/MEDIA, conexão SQLite WAL e helpers de contexto
├── catalog.py          # Migrações automáticas idempotentes do SQLite (formations..platform_settings)
├── services.py         # Regras de negócio, permissões, fila de jobs media, limpeza de mídia órfã
├── knowledge.py        # Motor de busca textual e indexação em transcrições, prompts e anexos
├── media_jobs.py          # Inspeção de vídeo (PyAV), transcrição faster-whisper e OCR Tesseract
├── gpu_backend.py         # Detecção de GPU (AMD/Intel Vulkan, NVIDIA CUDA, CPU) e download automático
├── subtitle_generator.py  # Geração .srt via whisper.cpp (-pp % real), AutoSubs CLI e faster-whisper
├── subtitle_jobs.py       # Fila persistente de legendas/tradução com progresso, ETA e tempo decorrido
├── subtitle_translator.py # Tradução em lote (Google, Argos offline, OpenAI GPT, DeepSeek) e faixas
├── vobsub.py              # Decodificador VobSub (.idx/.sub), OCR offline e conversão para WebVTT
├── fs_sync.py             # Sincronização com Acervo/pastas externas e manifestos de curso
├── live_sync.py           # Monitoramento em tempo real das pastas do Acervo
├── uploads.py             # Staging transacional, decodificação de legendas e tratamento Pillow (WEBP)
├── cover_generator.py     # Gerador de capas com IA (Pillow offline, Pollinations, Gemini, HF, OpenAI, Compatível)
├── mcp_server.py          # Servidor MCP stdio (FastMCP) para Claude Code / Codex / Cursor
├── mcp_http.py            # Servidor MCP sobre HTTP local
├── backup.py           # CLI de exportação e restauração de acervo em ZIP
├── local_server.py     # Lock de instância única + descoberta automática de porta loopback
├── admin_local.py      # CLI interativa de recuperação/gestão de contas Root
├── test_atelier.py     # Suíte de testes de integração (API + SQLite + MCP stdio + Backup)
├── static/spa/         # Build de produção do frontend servido pelo Flask
└── frontend/           # Aplicação React 19 + TypeScript + Vite 6 + Tailwind CSS v4
    ├── package.json    # media-chrome, @dnd-kit/*, lucide-react, react-router-dom
    └── src/
        ├── api/        # Cliente fetch com tratamento de CSRF e upload com progresso XHR
        ├── components/ # TopNav (Switcher + Drawer ☰), VideoPlayer, CopilotModal, SearchDialog, etc.
        ├── context/    # AuthContext (sessão, CSRF, temas dark, preferências e toasts)
        ├── pages/      # student/ (Library, Course, Lesson, Formations, Ebooks, Extra) & admin/
        ├── types/      # Contratos TypeScript da API REST
        └── utils/      # Parsers SRT/VTT/TXT, conversores e presets de tema
```

### Variáveis de Ambiente Suportadas
| Variável | Padrão | Descrição |
| :--- | :--- | :--- |
| `ATELIER_DATA` | `./dados` | Diretório onde ficam `biblioteca.sqlite`, `arquivos/` e `modelos/`. |
| `ATELIER_PORT` | `8765` | Porta preferida em `127.0.0.1` (incrementa até +20 portas se ocupada). |
| `ATELIER_OPEN_BROWSER` | `0` (`1` no `Iniciar.cmd`) | Abre o navegador automaticamente ao iniciar o servidor. |
| `ATELIER_WHISPER_MODEL` | `dados/modelos/whisper-tiny` | Caminho para modelo CTranslate2 do `faster-whisper`. |
| `ATELIER_WHISPER_CPP_DIR` | `dados/modelos/whisper-cpp-bin` | Diretório onde os binários `whisper.cpp` (Vulkan/CUDA/CPU) são instalados. |
| `ATELIER_WHISPER_CPP_EXE` | auto-detecção | Caminho manual para um executável `whisper-cli.exe` existente. |
| `ATELIER_AUTOSUBS_EXE` | auto-detecção | Caminho manual para o `autosubs.exe` / CLI do AutoSubs. |
| `ATELIER_SPEECH_LANG` | auto-detect | Código ISO do idioma da fala (ex: `pt`, `en`, `ko`). |
| `ATELIER_TESSERACT` | detecção padrão Windows | Caminho do executável `tesseract`. |
| `ATELIER_OCR_LANG` | `eng` | Idioma do OCR (`por`, `eng`, etc.). |
| `ATELIER_OLLAMA_MODEL` | `qwen2.5:0.5b` | Modelo consultado em `127.0.0.1:11434/api/chat`. |
| `ATELIER_SESSION_MINUTES` | `720` | Duração da sessão HTTP autenticada. |
| `ATELIER_SESSION_SECRET` | `dados/segredo.txt` | Chave secreta Flask para assinatura de cookie. |

### Endpoints Principais da API REST (`/api`)
* **Sessão & Auth:** `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/auth/logout` (mutações exigem header `X-CSRF-Token`).
* **Aluno:** `GET /api/student/formations`, `GET /api/student/library`, `GET /api/student/courses/<id>`, `GET /api/student/lessons/<id>`, `POST /api/student/lessons/<id>/study` (`position`, `notes`, `tasks`, `question`, `resolve`, `favorite`, `like`, `dislike`, `done`, `next`, `undone`), `GET /api/student/search`, `GET /api/student/platform-resources`, `GET /api/student/progress`, `GET|POST /api/student/agenda`, `GET|POST /api/student/profile`, `POST /api/student/assistant`.
* **Admin (`role=root`):** CRUD de `/api/admin/formations`, `/api/admin/trails`, `/api/admin/trail-sections`, `/api/admin/courses`, `/api/admin/courses/pick-folder` (seletor nativo Windows), `/api/admin/courses/scan-folder`, `/api/admin/courses/import-folder` (ordem natural + 2 níveis `Módulo / Tópico` + `.pt.srt` e pastas `subs/`/`legendas/`), `/api/admin/modules`, `/api/admin/modules/<id>/topics`, `/api/admin/modules/<id>/rename-topic`, `/api/admin/lessons`, `/api/admin/lessons/<id>/topic`, `/api/admin/courses/<id>/upload-queue` (envio idempotente por UUID), `/api/admin/platform-resources`, `/api/admin/settings`, `/api/admin/covers/preview`, `/api/admin/covers/generate-target`, `/api/admin/covers/plan`, `/api/admin/users`, `/api/admin/admins`, `/api/admin/enrollments`, `/api/admin/system-status`.
* **Estúdio de Legendas & Tradução (`role=root`):** `GET|PATCH /api/admin/subtitles/settings`, `GET /api/admin/subtitles/gpu-status`, `POST /api/admin/subtitles/gpu-install`, `POST /api/admin/subtitles/test-autosubs`, `POST /api/admin/subtitles/test-translator`, `GET /api/admin/subtitles/argos/packages`, `POST /api/admin/subtitles/argos/install`, `GET /api/admin/subtitles/course/<id>`, `POST /api/admin/subtitles/enqueue` (validação estrita de `lesson_ids` / `lesson_id` / `course_id` / `formation_id`), `GET /api/admin/subtitles/queue`, `POST /api/admin/subtitles/queue/pause|resume|cancel|clear`, `POST /api/admin/subtitles/retag-bulk`, `POST /api/admin/subtitles/delete-bulk`.
* **Mídia & Arquivos:** `/arquivo/<kind>/<id>` (com suporte a HTTP Range `206` em vídeos), `/aula/<id>/legendas.vtt` (SRT/VTT → WebVTT) e `/aula/<id>/transcricao.txt`.

### Workflow de Desenvolvimento Frontend & Testes

```powershell
# 1. Instalar dependências do frontend (em atelier/frontend)
cd atelier\frontend
npm ci

# Desenvolvimento com HMR (configure proxy ou rode build para servir pelo Flask)
npm run dev

# Checagem TypeScript + Build de produção para atelier/static/spa
npm run build
```

```powershell
# 2. Rodar suíte automatizada completa (Backend + API + SQLite FKs + MCP stdio real + Backup/Restore)
cd atelier
.\.venv\Scripts\python.exe -m unittest -v test_atelier
```

> **Segurança:** O servidor escuta estritamente em `127.0.0.1`, protege mutações com token CSRF, separa cookies por porta (`session_cookie(port)`), valida URLs (`http://`, `https://` ou rota interna `/`), aplica hash de senha com `werkzeug.security` e nunca versiona `dados/`, `.venv/`, `node_modules/` ou chaves locais.
