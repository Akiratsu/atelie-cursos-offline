# Ateliê

Plataforma web privada para estudar usando arquivos do próprio PC.

## Instalar no Windows

1. Instale Python 3.13 e abra `Iniciar.cmd`. Na primeira execução, o inicializador instala as dependências.
2. Abra [127.0.0.1:8765](http://127.0.0.1:8765) no Brave e crie a conta Root.
3. Em **Administração**, crie uma formação, uma trilha e um curso. Use **Adicionar aula e enviar vídeo** para carregar um arquivo por aula. Também é possível indicar uma pasta, conferir a prévia e importar a estrutura. A importação referencia os vídeos no lugar. O envio individual copia o arquivo para o acervo.
4. Crie contas de aluno e atribua cursos em **Matrículas**. Os alunos têm agenda, estudos, dúvidas e notas próprios.

Em **Contas locais**, abra uma conta de aluno para desativar, reativar, redefinir a senha ou excluir. A desativação mantém os dados de estudo. A exclusão exige digitar o nome da conta. Em **Organizar módulos**, edite o nome e as instruções do copiloto de cada módulo. O botão **Copiar para a IA** na aula reúne as instruções do curso, as do módulo e o prompt daquela aula. As anotações pessoais continuam no painel de estudo da aula.

Para compatibilidade no Brave, prefira MP4 com vídeo H.264 e áudio AAC ou WebM. A duração pode ser preenchida manualmente ou calculada no envio. A pasta de dados padrão é `dados`, configurável com `ATELIER_DATA`.

### Duas instalações no mesmo PC

Abra `Iniciar.cmd` em cada cópia. Cada pasta usa seu próprio acervo `dados` por padrão. O iniciador reaproveita o servidor se esse acervo já estiver aberto e procura a próxima porta livre se a porta preferida estiver ocupada por outra aplicação. O endereço é exibido no terminal e aberto no navegador padrão. A primeira porta preferida é 8765. Se quiser personalizar, coloque `set "ATELIER_PORT=8766"` num arquivo `instancia.local.cmd` ao lado do inicializador. Para evitar a abertura automática do navegador, defina `ATELIER_OPEN_BROWSER=0`. Os logins são separados por acervo e porta.

## Recuperar a senha de administrador

Abra `Gerenciar-Admin.bat` na pasta `atelier`. O menu mostra qual acervo foi aberto e fica disponível até você escolher **0**. Use **1** para listar contas, **2** para redefinir uma senha, **3** para criar outro administrador ou **4** para mudar o nome de login. As opções de senha e renomeação mostram uma lista numerada de contas. A senha é digitada duas vezes, sem aparecer no terminal. A redefinição mantém os cursos e os dados de estudo e invalida as sessões e conexões MCP anteriores da conta.

Para uma cópia de teste, abra o menu no mesmo terminal em que você configurou `ATELIER_DATA`, ou passe a pasta explicitamente, por exemplo `.\Gerenciar-Admin.bat --dados .\dados-teste`. O utilitário exige acesso local ao arquivo do banco. Para um ambiente hospedado, defina um processo de recuperação com verificação da identidade do administrador.

## Montar uma trilha com capa

Em **Administração → Formações e trilhas → Nova trilha**, selecione a formação, dê um nome e envie a capa horizontal de **1080 × 607 px**. Você pode selecionar o arquivo, arrastá-lo para o campo ou abrir **Usar caminho no PC** e colar o caminho completo. Depois de salvar, abra **Editar trilha** e clique em **Adicionar curso à trilha**. A administração abre com a trilha já selecionada. Esse fluxo também está disponível na página da trilha pela biblioteca.

Nas aulas, o seletor, a área de soltar e o caminho completo também estão disponíveis para vídeos, materiais e transcrições. Enviar pelo caminho copia o vídeo ou material para a pasta de dados da instalação. **Importar uma pasta** continua referenciando os vídeos em seus caminhos de origem.

## IA local

- **Assistente:** instale o Ollama, mantenha o serviço em loopback e baixe `qwen2.5:0.5b` com `ollama pull qwen2.5:0.5b`. Use `ATELIER_OLLAMA_MODEL` se preferir outro modelo local. Após baixar, pode consultar suas aulas sem internet. Configure `OLLAMA_NO_CLOUD=1` antes de iniciar o serviço para desativar recursos remotos.
- **Transcrição:** baixe `Systran/faster-whisper-tiny` em `dados/modelos/whisper-tiny` ou configure `ATELIER_WHISPER_MODEL` com o caminho de um modelo CTranslate2 compatível. O botão **Gerar transcrição local** fica na edição da aula. Configure `ATELIER_SPEECH_LANG=pt` para forçar português. Sem essa opção, o motor detecta o idioma. Revise a transcrição na edição da aula.
- **OCR:** instale Tesseract e use **Extrair texto de quadros** na edição da aula. A instalação padrão do Windows é detectada. Para outros caminhos, configure `ATELIER_TESSERACT`. O OCR usa inglês por padrão. Instale dados de português e configure `ATELIER_OCR_LANG=por` se necessário. FFmpeg já vem como dependência do projeto.
- **MCP:** em **Perfil → Conexões de IA**, selecione os cursos e gere a configuração. Cole o JSON no cliente MCP desktop adequado. Revogue pelo perfil quando quiser retirar o acesso. Para manter o conteúdo no PC, use um cliente com inferência local. A ferramenta fornece contexto de estudo, e a criação do projeto ocorre no cliente.

## Backup e restauração

Feche o app e execute na pasta `atelier`:

```powershell
.\.venv\Scripts\python.exe backup.py exportar D:\Backups\atelie.zip
.\.venv\Scripts\python.exe backup.py restaurar D:\Backups\atelie.zip D:\AtelieRestaurado
$env:ATELIER_DATA = 'D:\AtelieRestaurado'
.\Iniciar.cmd
```

Crie a pasta de destino do ZIP antes de exportar. A restauração exige uma pasta de acervo nova. O backup inclui o banco, capas e arquivos referenciados, inclusive vídeos importados de outras pastas. As conexões MCP são recriadas depois da restauração. Guarde o ZIP em local privado.

## Verificação

Use `.\.venv\Scripts\python.exe -m unittest -v test_atelier` para testar a aplicação e um cliente MCP real com um acervo temporário. O servidor vincula a porta a `127.0.0.1`. Para acesso remoto, use as etapas de evolução descritas no PRD.
