# Ateliê — Plataforma LMS Offline & Estúdio de Cursos

Plataforma web **100% local e offline** para organizar e estudar acervos completos de cursos em vídeo, trilhas guiadas, e-books, transcrições, prompts e recursos conectados a agentes de IA via **MCP (Model Context Protocol)** — construída com **Flask + SQLite** no backend e **React 19 + TypeScript + Vite + Tailwind CSS v4 + Media Chrome** no frontend.

> Todo o código compilado e pronto para uso acompanha o repositório em [`atelier/static/spa`](atelier/static/spa), sem exigir Node.js para rodar como aluno ou administrador.

---

## Principais Recursos

### Área do Aluno
* **Hierarquia em 4 camadas:** **Formações / Especializações + Categorias Personalizadas** (seletor dinâmico no topo esquerdo e `/formacoes`, onde **Trilhas Guiadas** aparecem como conteúdo vinculado às formações/categorias válidas) → **Prateleiras em Carrossel Horizontal estilo `ibe.IA`** (cards `9:16` de `216×384px` com zoom `1.1×`, metadados/descrição/`Acessar` revelados no hover, espaçamento `48px` entre cards e `81px` entre blocos, setas laterais `‹`/`›` e atalho **`VER TUDO`** para página dedicada `/grupo/:id` com card *Continue assistindo* e grade responsiva) → **Trilhas Guiadas compartilháveis (N:N)** (`/trilha/:id` com banner hero, `Ver caminho`, trilha do tempo vertical por seções, passos circulares horizontais `▶` `COMEÇAR` / `✓` `CONCLUÍDO` / `🔒` bloqueio sequencial) → **Cursos** → **Dupla Camada de Módulos**:
  * **Sessões:** cursos com **1 sessão** abrem direto no player com os módulos internos disponíveis; cursos com **2+ sessões** exibem a **aba Sessões** e cada card abre direto no player isolado daquela sessão.
  * **Módulos Internos:** seções recolhíveis na barra lateral do player (`INTRODUÇÃO`, `ENTENDENDO O MCP`, etc.) respeitando a ordem definida no Admin.
* **Player LMS Offline ([`muxinc/media-chrome`](https://github.com/muxinc/media-chrome)):**
  * Tela cheia edge-to-edge e duplo clique no vídeo, Picture-in-Picture, avanço/retrocesso de 10s, controle de velocidade (`0.5×` a `2×`) e retomada automática de posição.
  * **Legendas nativas `.srt` e `.vtt` em qualquer idioma** (conversão automática SRT → WebVTT em `/aula/:id/legendas.vtt`) com **menu visual estilo YouTube** ao lado do botão **`CC`** para ajustar altura vertical na tela (`↑ Subir` / `↓ Descer`), tamanho, fonte, cor e opacidade em tempo real.
* **Conclusão Reversível:** botão **`Concluir aula`** e **`Concluída · Desfazer`** para desmarcar aulas e recalcular XP/nível caso queira rever antes de concluir de fato.
* **Copiloto IA por Módulo:** cartão clicável na barra lateral com modal de instruções, vídeo explicativo recolhível, prompt em Markdown, botão **`Copiar para a IA`** e **`Copiar + MCP`**.
* **Transcrição, Prompts & Materiais:**
  * Preferência padrão **`TXT`** (texto limpo para colar em IA) no botão **Copiar transcrição**, com seletor rápido para **`SRT`** ou **`VTT`** e busca interativa por timestamps clicáveis.
  * Múltiplos blocos de prompts copiáveis, checklists com XP, anotações por aula, dúvidas, favoritos, histórico e download/preview de anexos.
* **Menu Lateral (`☰`), Links Úteis & Biblioteca de E-books (`/ebooks`):** atalhos configuráveis no menu e leitor integrado de PDFs offline.
* **Gamificação & Temas:** XP, Nível, Ofensiva (streak), busca global (`Ctrl+K`), Agenda (`/agenda`), **6 paletas Dark + Light** (`/configuracoes`) e **Assistente IA** flutuante conectado ao Ollama local.

### Admin Studio (`/admin`)
* **Catálogo & Estúdio:** **Área de Edição em Foco (Individual ou Multi)** para isolar apenas 1 ou N formações selecionadas na árvore lateral e no painel buscável (ideal para 40–50+ cursos), separando **Portais (Formações, Especializações e Categorias Personalizadas)** de **Trilhas Guiadas compartilhadas (N:N)** (com vinculação e edição inline das etapas direto na formação), vinculação de cursos existentes ou novos nas seções da trilha com bloqueio sequencial opcional, ordenação drag-and-drop (`@dnd-kit`), upload em lote com pareamento automático de `.vtt`/`.srt`/`.txt`, **importador de curso em 1 clique por seletor nativo de pasta do Windows** (inclusive direto para uma **Sessão existente** ou **Nova Sessão** dentro de um curso, ordem natural `1, 2, 10`, subpastas em `Módulo / Tópico` ou `Módulos Internos` e pareamento `.pt.srt` ou dentro de `subs/` / `subtitles/` / `legendas/`) e construtor visual de **Sessões**, **Módulos Internos** e **Copiloto IA** (com pré-visualização).
* **Gerador de Capas com IA (Individual & em Cadeia):** crie capas para **Formações, Trilhas, Cursos (vertical/horizontal) e Sessões/Módulos** com pré-visualização antes de salvar ou aplicação em cadeia preservando capas existentes — escolha entre **Pollinations.ai** (gratuito), **Pillow Offline** (zero internet), **Google Gemini** (`gemini-nano-banana-2.1`), **Hugging Face** (`FLUX.1`), **OpenAI Images** (`gpt-image-1`) ou endpoints **Compatíveis / WebUI local**.
* **Estúdio de Legendas & Tradução (`?secao=legendas`):**
  * **Aceleração automática por GPU (`gpu_backend.py`):** detecta o hardware e baixa automaticamente o binário correto no Windows x64 — **AMD / Intel via Vulkan** ([`seethebug/whisper.cpp-windows-vulkan`](https://github.com/seethebug/whisper.cpp-windows-vulkan), sem precisar de CUDA/ROCm SDK) ou **NVIDIA via CUDA** ([`ggml-org/whisper.cpp`](https://github.com/ggml-org/whisper.cpp)) — reaproveitando os modelos GGML/VAD já baixados pelo AutoSubs.
  * **Motores de transcrição & tempo real:** `whisper.cpp` GPU (`-pp` com **% real em tempo real**, padrão no modo `auto`), **AutoSubs CLI** (headless com `--gpu` / `--no-gpu` e etapas ao vivo) e `faster-whisper` (fallback). Inclui monitor sticky com cronômetro, barra da aula atual + barra geral ponderada, badge da GPU (`Compute 0` no Gerenciador do Windows) e cancelamento imediato.
  * **Tradução em lote & VobSub:** Google Tradutor gratuito em lote, Google Cloud API v2, **Argos Translate (100% offline)**, **OpenAI GPT** e **DeepSeek**, com suporte a `.srt`, `.vtt`, `.txt` e **`.idx/.sub` (VobSub)**, isolamento de pastas externas em `Acervo/_Externos`, **seleção estrita** (1 aula, selecionadas, curso inteiro ou formação) e persistência dos filtros/seleções em `localStorage`.
* **Links & E-books (`?secao=recursos`):** painel próprio para criar/reordenar links do menu lateral e subir PDFs/e-books offline.
* **Contas & Matrículas (`?secao=contas`):** edição do Admin Root, criação de outros Admins, cadastro de alunos e liberação granular por curso.
* **Sistema & IA (`?secao=sistema`):** diagnóstico de Whisper, Tesseract OCR, Ollama e integridade de vídeos, além da preferência global de cópia de transcrição (`TXT` / `SRT` / `VTT`) e legendas automáticas.

---

## Início Rápido (Windows)

1. Entre na pasta [`atelier`](atelier) e execute **`Iniciar.cmd`**.
2. Na primeira execução, um ambiente `.venv` é criado e as dependências Python (`Flask`, `mcp`, `Pillow`, `PyAV`, `faster-whisper`, `imageio-ffmpeg`, `argostranslate`, `deep-translator`) são instaladas automaticamente.
3. Acesse o endereço exibido no terminal (padrão `http://127.0.0.1:8765/`) e crie sua conta **Root** na tela inicial.

Para detalhes completos de arquitetura, variáveis de ambiente, servidor **MCP local** (`Claude Code`, `Codex CLI`, `Cursor`), backup/restore e guia para desenvolvedores, leia **[`atelier/README.md`](atelier/README.md)** e o **[`PRD.md`](PRD.md)**.
