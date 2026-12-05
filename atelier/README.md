# Ateliê

Plataforma web privada para estudar usando arquivos do próprio PC.

## Instalar no Windows

1. Abra `Iniciar.cmd` na pasta `Atelie-Sandbox`. Se o ambiente Python ainda não estiver configurado, instale Python 3.13. Na primeira execução, o inicializador instala as dependências.
2. Abra no Brave o endereço mostrado pelo inicializador. A porta preferida desta cópia é 8765. Se o banco estiver vazio, crie a conta Root na tela de login.
3. Em **Administração → Catálogo**, monte a formação, a trilha e o curso. Crie os módulos e adicione os vídeos por **Enviar vídeos**.
4. Em **Administração → Contas e matrículas**, crie uma conta de aluno e matricule-a no curso. Abra uma janela privativa no Brave para testar o login do aluno sem sair da conta Root.

Em **Contas locais**, abra uma conta de aluno para desativar, reativar, redefinir a senha ou excluir. Em **Módulos**, edite os nomes e as instruções do copiloto. Na aula, **Copiar para a IA** reúne as instruções do curso e do módulo e o prompt daquela aula.

Para compatibilidade no Brave, prefira MP4 com vídeo H.264 e áudio AAC ou WebM. A duração pode ser preenchida manualmente ou calculada no envio. A pasta de dados padrão é `dados`, configurável com `ATELIER_DATA`.

### Duas instalações no mesmo PC

Abra `Iniciar.cmd` em cada cópia. Cada pasta usa seu próprio acervo `dados` por padrão. O iniciador reaproveita o servidor se esse acervo já estiver aberto e procura a próxima porta livre se a porta preferida estiver ocupada por outra aplicação. O endereço é exibido no terminal e aberto no navegador padrão. A primeira porta preferida é 8765. Se quiser personalizar, coloque `set "ATELIER_PORT=8766"` num arquivo `instancia.local.cmd` ao lado do inicializador. Para evitar a abertura automática do navegador, defina `ATELIER_OPEN_BROWSER=0`. Os logins são separados por acervo e porta.

## Recuperar a senha de administrador

Abra `Gerenciar-Admin.bat` na pasta `atelier`. O menu mostra qual acervo foi aberto e fica disponível até você escolher **0**. Use **1** para listar contas, **2** para redefinir uma senha, **3** para criar outro administrador ou **4** para mudar o nome de login. As opções de senha e renomeação mostram uma lista numerada de contas. A senha é digitada duas vezes, sem aparecer no terminal. A redefinição mantém os cursos e os dados de estudo e invalida as sessões e conexões MCP anteriores da conta.

Para uma cópia de teste, abra o menu no mesmo terminal em que você configurou `ATELIER_DATA`, ou passe a pasta explicitamente, por exemplo `.\Gerenciar-Admin.bat --dados .\dados-teste`. O utilitário exige acesso local ao arquivo do banco. Para um ambiente hospedado, defina um processo de recuperação com verificação da identidade do administrador.

## Montar um curso

Em **Administração → Catálogo**, abra uma formação e escolha **Nova trilha**. A capa horizontal usa **1080 × 607 px**. Trilhas com o mesmo nome aparecem com posição e ID. Na trilha, use **Seções da trilha** para agrupar cursos e **Novo curso** para escolher a seção ou cadastrar diretamente na trilha. Em **Editar curso**, você pode mover um curso existente.

No curso, use **Novo módulo** para organizar as aulas e **Enviar vídeos** para arrastar arquivos ou pastas. No Brave, também é possível selecionar vários vídeos ou escolher uma pasta. A fila sugere um módulo pelo nome da pasta que contém cada vídeo. Confira os títulos e destinos antes de enviar. **Cancelar restante** deixa o envio atual terminar, e **Repetir falhas** reenvia só os itens que falharam. Mantenha a página aberta enquanto houver itens na fila.

Use **Editar aula** para alterar os dados, anexar materiais ou trocar o vídeo. O envio individual e os caminhos completos no PC continuam disponíveis. **Importar aulas de uma pasta**, em **Novo curso**, referencia os vídeos em seus caminhos de origem.

## Testar o percurso do aluno

Na biblioteca, abra a formação e a trilha do curso. Use **Começar curso** ou **Continuar curso** no índice. Se o curso abrir diretamente no player, use o caminho no topo para voltar ao índice. Em telas estreitas, abra **Mostrar lista de aulas** para navegar pelos módulos.

Assista a um trecho, pause e recarregue a aula para conferir a retomada. Em **Minhas anotações**, escreva e salve uma nota. Use **Concluir e avançar** para abrir a próxima aula. Volte ao índice e confira a contagem de aulas concluídas e o destino de **Continuar curso**. Os dados de estudo pertencem à conta usada para o teste.

## Recompilar a interface

A versão publicada inclui a interface compilada em `static/spa`. Ao alterar o código em `frontend`, rode `npm ci` e `npm run build` nessa pasta.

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
