# PRD — Biblioteca de cursos offline

## Objetivo

Organizar os cursos que já estão no PC e transformar cada aula em um espaço de estudo com vídeo, transcrição, materiais, prompts, anotações e tarefas. O usuário deve conseguir retomar a aula do ponto em que parou e aplicar o conteúdo com ajuda de uma IA local. A primeira versão roda no Windows, abre na tela de login ou na biblioteca e funciona sem internet após a instalação das dependências e dos modelos escolhidos.

## Levantamento da referência

| Evidência | Observação | Requisito local |
|---|---|---|
| Catálogo público | A formação agrupa cursos por tema e mostra contagem de módulos, aulas e duração. | Seletor de formação, grupos de cursos e cartões com metadados calculados. |
| Aula pública | A aula mostra navegação hierárquica, próxima aula, seções e progresso. O conteúdo exige login. | Página de aula acessível à conta local, com sumário e navegação anterior/próxima. |
| Captura da home | Há seletor no topo, retomada, busca, agenda, favoritos, histórico, notificações e XP. | Reproduzir o fluxo com dados da biblioteca e identidade visual própria. |
| Capturas da aula | O vídeo divide espaço com o sumário lateral. Prompts e recursos aparecem junto da aula, além de tarefas, notas e dúvidas. | Player, sumário recolhível, blocos copiáveis e área pessoal de estudo. |
| Captura do Copiloto IA | O modal inclui instruções, vídeo opcional e um botão para copiar um prompt completo. | Copiloto vinculável ao curso ou módulo, com prévia, cópia e abertura no chat local. |
| Relato do usuário | Há uma área de transcrição no topo e um agente integrado com contexto das aulas, recursos e prompts. | Transcrição com busca e saltos no tempo e chat com fontes clicáveis. O comportamento interno da referência não foi verificado. |

Fontes públicas consultadas: [catálogo da formação](https://curso.ibe.ia.br/p/automakers), [grupo Agentes Autônomos](https://curso.ibe.ia.br/a/nova-secao-cd1n6od) e [estrutura pública da aula](https://curso.ibe.ia.br/l/hermesagent-01a-intro). A afirmação sobre Lovable veio do usuário. O frontend observado e as capturas não estabelecem a tecnologia do backend, o provedor de IA ou o esquema de dados da plataforma.

A verificação posterior na aula logada no Brave confirmou ações de copiar a transcrição, copiar código, curtir ou não curtir, favoritar, concluir ou concluir e avançar, além do botão do assistente Bia. A arquitetura de administração e IA continua sendo uma proposta para o Ateliê.

## Experiência do aluno

- **Biblioteca.** Selecionar uma formação no topo, retomar a última aula acessada e navegar por grupos. Cada curso é independente e tem progresso próprio. Um curso também pode existir sem formação. A hierarquia é formação → grupo → curso → módulo ou seção → aula. Cursos com uma única seção podem abrir diretamente na primeira aula.
- **Aula.** Exibir título e ação de transcrição no cabeçalho, vídeo no conteúdo principal e sumário recolhível. Mostrar aula atual, duração, status e progresso por módulo. Em janelas estreitas, abrir o sumário como painel sobreposto. O player oferece velocidade, tela cheia e salto de 10 segundos. Persiste a posição por usuário periodicamente e ao pausar ou sair. Conclusão explícita e retomada são estados distintos.
- **Transcrição.** Abrir painel pesquisável, indicar o trecho atual e permitir saltar para o tempo de um trecho. Aceitar VTT, SRT e texto simples. Texto sem marcação aparece sem navegação temporal. Permitir copiar o trecho ou a transcrição, gerar por áudio local e corrigir o resultado na administração.
- **Recursos.** Listar arquivos locais e links cadastrados. Abrir ou baixar arquivos autorizados. Indicar links externos que exigem internet. Oferecer prompts recolhíveis com cópia integral e notas privadas editáveis, também copiáveis.
- **Estudo.** Marcar tarefas, registrar dúvidas com status, favoritar aulas e cursos, consultar histórico e agenda pessoal. Atualizar progresso a partir das aulas concluídas e mostrar contagem de tarefas. Atribuir XP uma vez por atividade concluída e calcular sequência por dia no fuso configurado. Notificações locais sinalizam lembretes e importações finalizadas.
- **Visual.** Manter a lógica de navegação da referência, a retomada em destaque e a divisão entre player, materiais e índice. Usar nome, paleta, tipografia e componentes próprios. Garantir foco visível, atalhos do player que respeitem campos de texto e navegação por teclado. Abrir diretamente na área autenticada depois do login.

## Administração e importação

### Imagens e montagem do catálogo

As capturas do inspetor de imagens da referência mostram capas verticais de 607 × 1080 px e horizontais de 1080 × 607 px. O Ateliê usa esses tamanhos nas capas de curso. O painel aceita uma imagem por formato e reaproveita a disponível quando apenas uma é enviada. O enquadramento é aplicado ao gerar a imagem de apresentação.

As capas da formação seguem o mesmo padrão das capas de curso. A horizontal tem 1080 × 607 px e é exibida no desktop. A vertical tem 607 × 1080 px e é exibida no celular. O painel aceita arquivos separados e gera um recorte central para a outra orientação quando apenas uma imagem for enviada. Em Administração, o atalho para a área do aluno abre a biblioteca na conta atual. Uma conta de aluno matriculada é usada para validar as restrições de acesso.

- **Capas por curso.** Na criação e na edição, oferecer um campo para selecionar ou arrastar uma imagem do PC, com prévia do cartão, ajuste do enquadramento, texto alternativo e ações para substituir ou remover. Aceitar JPEG, PNG e WebP. Armazenar a imagem na biblioteca local e gerar uma miniatura para o catálogo. Sem capa, mostrar um cartão com o título e uma imagem padrão do Ateliê.
- **Imagens por contexto.** Permitir capa da formação, capa do curso e imagem opcional para o destaque de retomada. Na aula, permitir anexar imagens de referência e exercícios aos recursos, com prévia ampliada e opção de baixar. As capas e miniaturas entram no backup.
- **Montagem igual na organização da referência.** O administrador cria a formação que aparece no seletor superior, adiciona trilhas na ordem desejada e coloca cursos independentes dentro de cada trilha. No catálogo, cada trilha tem título, cartões com capa, nome, descrição, duração, quantidade de módulos e aulas e uma ação para ver todos os cursos da trilha. Um curso abre em sua página ou direto na aula, conforme a configuração. A aula exibe o vídeo, materiais e o índice lateral com módulos e aulas na ordem definida.
- **Editor e prévia.** Criar e reordenar trilhas, cursos, módulos e aulas pelo painel, com controles utilizáveis por teclado. Permitir montar o catálogo manualmente ou importar uma pasta e revisar a hierarquia proposta. Oferecer uma prévia da biblioteca e da aula antes de disponibilizar o curso para as contas locais. Usar as imagens do próprio usuário e os componentes visuais do Ateliê.
- **Aceite.** Criar uma formação de desenho, montar duas trilhas com cursos independentes, carregar uma capa diferente para cada curso, reordenar os módulos e conferir a ordem e as capas no catálogo de aluno. Abrir uma imagem de referência pela aula com a internet desligada e verificar que as capas reaparecem após restaurar o backup.

- No primeiro uso, criar a conta Root com senha definida pelo usuário. Depois, Root pode manter uso pessoal, criar contas de aluno ou habilitar cadastro local. Sessões e permissões são verificadas no servidor. Cada aluno tem dados pessoais isolados e acesso aos cursos atribuídos a ele. Root pode gerenciar o catálogo e também estudar.
- Criar, ordenar, duplicar, arquivar e restaurar formações, grupos, cursos, módulos e aulas. Editar capa, descrição, recursos, transcrição, prompts, tarefas e copiloto. A prévia usa a mesma página de aula do aluno.
- Importar a partir de raiz local escolhida pelo administrador. A prévia sugere a estrutura por pastas e ordem natural pelos nomes dos arquivos; Root pode reordenar, corrigir títulos e decidir quais arquivos anexar antes de confirmar. Uma opção referencia arquivos no lugar e outra copia para a biblioteca gerenciada. Reimportar oferece reuso de arquivos já registrados e preserva IDs e progresso. Registrar resultado por item e permitir repetir apenas as falhas.
- Detectar mídia ausente e permitir reassociar a raiz após troca de disco ou letra. Inspecionar duração e codecs localmente. Aceitar MP4 e WebM compatíveis com o navegador e oferecer conversão em fila com FFmpeg para os demais. Acompanhar processamento e reexecutar tarefas com erro.
- Exportar biblioteca e dados de estudo em backup restaurável. Para arquivos gerenciados, oferecer inclusão da mídia. Para arquivos referenciados, salvar o manifesto e verificar a raiz na restauração. Validar o backup antes de promover os dados restaurados.

## Copiloto e agente de IA

**Copiloto de implementação.** Root define instruções, objetivo, vídeo opcional e um modelo de prompt por curso ou módulo. O aluno abre a prévia e pode copiar o prompt como Markdown ou enviar ao chat local. O pacote inclui apenas o contexto selecionado e compatível com seu acesso. O copiloto pode propor uma arquitetura, checklist, código e arquivos para download a partir do que foi ensinado. A execução dos arquivos fica a cargo do usuário na primeira versão.

**Assistente da biblioteca.** Chat global com escopo explícito de aula, curso ou biblioteca autorizada. Indexar transcrições com tempo, prompts, descrições e conteúdo extraível dos recursos locais. Usar recuperação por texto e, quando configurado, busca semântica local. Respostas sobre o curso devem apontar para aula, timestamp ou recurso. Quando faltar material, o chat informa a lacuna e oferece indexar ou transcrever a aula.

**Entendimento do vídeo.** No escopo inicial, gerar texto a partir do áudio com um motor local como Whisper, em tarefa assíncrona. Para aulas que dependem de telas, uma etapa posterior extrai quadros em mudanças de cena e usa OCR ou um modelo de visão local, com referências de tempo. A resposta informa quais fontes foram processadas. A interface funciona com IA desligada ou sem modelo instalado, permitindo estudar e copiar prompts normalmente.

**Dados da IA.** Guardar chats por usuário e permitir apagar conversas. Excluir notas privadas da indexação compartilhada e incluir apenas quando o dono solicitar. Atualizações e exclusões de recursos invalidam o índice. Conteúdo de aulas, anexos e transcrições entra como fonte, sem conceder permissões ao chat. Modelos e cache ficam configuráveis para uso em disco com espaço disponível.

## Perfil e Conexões de IA (MCP)

### Levantamento da referência

A captura do perfil mostra as abas **Visão Geral**, **Assinatura** e **Conexões de IA**. A tela de conexões oferece um endereço MCP copiável, instruções para Claude, ChatGPT, Claude Code e Cursor, contador de aulas lidas no dia e limite de duas conexões. A mensagem informa que a terceira desconecta a mais antiga e o contador mostra um teto de 50 aulas por dia. A captura não revela as ferramentas efetivamente publicadas, como a cota é contabilizada, o mecanismo de autenticação ou se o conector lê o vídeo diretamente. A capacidade de usar aulas para construir projetos foi relatada pelo usuário.

### Versão local proposta

- **Perfil → Conexões de IA.** Mostrar como conectar um cliente local, copiar configuração e listar conexões autorizadas com nome, cursos permitidos, criação, último uso e opção de revogar. Cada conexão tem credencial própria, exibida uma vez, com verificação a cada leitura. Exibir atividade diária e limites configuráveis localmente. A referência de duas conexões e 50 aulas/dia orienta a interface, sem impor as cotas do serviço hospedado ao uso pessoal.
- **Transporte.** Usar MCP via `stdio` como opção inicial para clientes executados no PC. Avaliar Streamable HTTP em loopback para clientes que aceitam esse transporte. O servidor local deve responder apenas na máquina. Clientes que rodam o conector na nuvem exigem outra arquitetura, fora do escopo offline. A versão e a compatibilidade de cada cliente devem ser verificadas na implementação. [Transportes do SDK MCP para Python](https://py.sdk.modelcontextprotocol.io/client/transports/)
- **Acesso.** Vincular cada conexão a uma conta e a cursos escolhidos por ela. Aplicar o escopo ao listar, buscar e abrir materiais, mesmo quando o cliente já conhece o identificador. Entregar referências por ID em vez de caminhos locais. Anotações privadas ficam fora do escopo padrão. O servidor oferece operações de leitura do acervo. Se o usuário usar um agente de código para implementar o exercício, o agente trabalha no projeto escolhido pelo usuário, com as permissões próprias daquele ambiente.
- **Offline.** Testar o MCP e o assistente com cliente e modelo locais após a instalação. Explicar no perfil que um cliente que usa inferência em nuvem pode enviar os trechos ao provedor de IA, mesmo quando o MCP roda no PC.

| Ferramenta MCP proposta | Resultado esperado |
|---|---|
| `listar_cursos` | Trilhas, cursos autorizados, módulos e contagens. Suporta paginação. |
| `listar_aulas` | Índice ordenado por curso e seção, com IDs e disponibilidade de recursos e transcrição. |
| `buscar_conteudo` | Trechos relevantes de transcrições, prompts e recursos textuais, filtrados por curso, com fontes. |
| `ler_aula` | Objetivo, descrição, tarefas, prompts, referências de recursos e trechos paginados de transcrição com tempo quando disponível. |
| `ler_recurso` | Texto extraído de arquivo compatível ou metadados e referência local para abrir pelo Ateliê. Indica o que ainda não foi processado. |
| `preparar_projeto` | Instruções do copiloto, objetivo da atividade, materiais autorizados, etapas sugeridas e links para as aulas e timestamps. O cliente usa esse pacote para orientar ou gerar o projeto. |

**Aceite do conector.** Em um cliente MCP local, conectar, listar os cursos, localizar uma aula e preparar um exercício de desenho ou projeto a partir dos seus materiais. Cada trecho deve apontar para a aula correspondente e ter timestamp quando a fonte fornecer marcação. Testar que um ID fora do escopo é recusado e que revogar uma conexão bloqueia a próxima chamada. Testar o fluxo com a internet desligada e um modelo local instalado.

## Arquitetura proposta

O Ateliê é uma aplicação web com frontend e backend. A primeira distribuição roda no Windows e é acessada pelo navegador em localhost. A implementação continua na stack do protótipo existente. A possibilidade de hospedagem futura orienta a separação entre rotas, regras de negócio, persistência e armazenamento.

| Camada | Proposta |
|---|---|
| Interface | Templates Jinja, HTML, CSS e JavaScript, com player HTML5 e layout responsivo. |
| Backend | Python 3.13 e Flask, servindo a interface e a API HTTP na mesma origem. A configuração local usa 127.0.0.1 e o inicializador Windows. |
| Persistência | SQLite com migrações e FTS5 para busca. IDs estáveis para evitar perda de progresso ao alterar títulos, ordem ou caminhos. |
| Mídia | Stream de arquivos com HTTP Range e resolução de caminhos sob raízes autorizadas. Metadados no banco, mídia no sistema de arquivos. |
| Processamento | Worker local para importação, conversão, transcrição e indexação. Jobs persistidos com estado, progresso, erro e retomada após reinício. |
| IA | Adaptador para servidor local de inferência, por exemplo Ollama. O modelo de texto e o motor de transcrição têm configurações independentes. |
| Evolução | Para hospedar a mesma aplicação Flask, usar servidor WSGI de produção e HTTPS. Avaliar migração de SQLite para um banco servidor e de arquivos locais para armazenamento gerenciado conforme a necessidade de múltiplos usuários. Revisar autenticação e permissões para acesso remoto antes da publicação. |

### Dados e contratos

- **Catálogo:** `Formation`, `CourseGroup`, `Course`, `Module`, `Lesson`, `Asset`, `Prompt`, `CopilotTemplate`, `Transcript`, `TranscriptSegment` e `Task`.
- **Uso pessoal:** `User`, `Session`, `Enrollment`, `LessonProgress`, `Favorite`, `Note`, `Question`, `TaskCompletion`, `AgendaEvent` e `XpEvent`. Atualizações concorrentes de player conservam a atualização mais recente; XP e progresso de conclusão são gravados na mesma transação.
- **Operação e IA:** `LibraryRoot`, `ImportBatch`, `Job`, `KnowledgeChunk`, `ChatThread`, `ChatMessage` e referências de fonte. Índice derivado pode ser reconstruído do catálogo.
- **API do aluno:** sessão e conta, catálogo autorizado, favoritos e histórico, mídia e recursos, consulta de transcrição, progresso, notas, tarefas e agenda.
- **API administrativa:** manutenção do catálogo, contas e matrículas, prévia e confirmação da importação, processamento de mídia, edição de transcrição, estado dos jobs e backup.
- **API de IA:** estado do modelo, conversa com transmissão da resposta, histórico, geração do pacote do copiloto e links para fontes. Toda consulta de contexto reaplica as permissões do usuário.

## Entrega e validação

| Etapa | Entrega | Aceite mínimo |
|---|---|---|
| 1 | Instalação local, Root, conta aluno, catálogo, importação e player | Com internet desligada, importar dois cursos de uma pasta, fazer login como aluno e retomar uma aula após fechar a aplicação. A conta aluno não acessa administração ou curso sem matrícula. |
| 2 | Transcrições, anexos, prompts, notas, tarefas, histórico, favoritos, agenda e progresso | Buscar um trecho e saltar ao ponto correto; copiar prompt e nota; validar acesso a anexos e isolamento de notas entre contas; repetir conclusão sem duplicar XP. |
| 3 | Copiloto e chat local com fontes | Copiar o pacote do copiloto, responder sobre uma aula indexada citando um trecho navegável e testar isolamento de fontes entre usuários. Reiniciar durante a indexação e observar retomada da fila. |
| 4 | Visão local opcional e endurecimento da operação | Referenciar um quadro processado, recuperar mídia após mudança de raiz e restaurar um backup com aulas, progresso, contas e anotações. |

O PRD assume uso inicial em uma máquina Windows, com vídeos e materiais que o usuário já tem no PC. Pagamentos, página de vendas e hospedagem ficam para uma eventual edição publicada. As metas de desempenho da IA dependem do hardware, do modelo e do tamanho do acervo e devem ser medidas com uma amostra dos arquivos locais.

## Distribuição pelo GitHub

Após o pedido de implementação e a validação da versão funcional, publicar o código em um repositório GitHub da conta do usuário, privado por padrão. A entrega inclui instruções de instalação no Windows, inicializador, configuração do MCP e teste de instalação a partir de um clone limpo. O repositório deve excluir o banco pessoal, vídeos, materiais de curso, credenciais, modelos, arquivos de sessão e logs. O pacote pode trazer dados de exemplo próprios para validar a instalação. A recuperação do acervo pessoal usa um backup separado do repositório.
