# Changelog

Todas as mudanças notáveis do **PocketOS** serão documentadas neste arquivo.

## [Unreleased / Dev]

### Adicionado (`feat/iso-builder-and-i18n`)
- **Internacionalização completa (`pt-BR` e `en-US`)** na BIOS, Desktop, Menu Iniciar, Configurações (troca ao vivo) e detecção automática via `POCKETOS_LANG` / `/proc/cmdline` (`pocketos.lang=...`).
- **Pipeline de Build da `.ISO` Bootável Híbrida (UEFI + Legacy BIOS)** em `iso/` (`Dockerfile`, `build-iso.sh`, `pocketos-install.sh`) e `scripts/build-iso.ps1` (`npm run build:iso`) empacotando Debian 12 + Node 22 + Chromium + Wi-Fi/SSH + PocketOS + Instalador de Disco bilíngue.
- **Hybrid Text Overlay (estilo Browsh)** no **PocketBrave** renderizando texto nítido por cima do screenshot TrueColor 24-bit do Chromium CDP.

### Adicionado (`feat/ssh-remote-desktop`)
- **SSH Remote Desktop (GUI via SSH/SFTP)** usando `ssh2`: aplicativo **SSH Conector** (`[SSH ]` no Desktop / Menu Iniciar / `ssh user@host` no Terminal) com autenticação por senha (mascarada e nunca salva em disco) ou chave privada (`~/.ssh`).
- Ao conectar, o Desktop exibe as pastas e arquivos reais do servidor remoto, a taskbar mostra `[SSH: host]`, o **SysMon** monitora RAM/vCPUs/processos reais do servidor e o **Terminal** executa comandos diretamente no servidor remoto.
- **Clipboard `Ctrl+C`, `Ctrl+X`, `Ctrl+V` e Renomear (`F2`)** no Gerenciador de Arquivos (local e SFTP/SSH remoto com `posixShellQuote` anti-injeção) e `Ctrl+C`/`Ctrl+X`/`Ctrl+V` de linhas + salvamento remoto via SFTP (`Ctrl+S`) no **Editor**.

### Adicionado (`feat/pocket-brave-visual-engine`)
- Motor de imagens reais **PNG (nativo via `node:zlib`) e JPEG (`jpeg-js`)** renderizado em **TrueColor 24-bit Half-Block (`▀`)** (2 pixels verticais por célula com composição alpha sobre o tema) + toggle `[Img: ON/OFF]`.
- Suporte a **formulários, inputs de texto e botões interativos** (`<form>`, `<input>`, `<button>`) clicáveis e submetíveis diretamente dentro das páginas no **PocketBrave**.
- Detecção real de charset (`UTF-8`, `ISO-8859-1`, `Windows-1252`) corrigindo acentuação em sites como Google e agrupamento horizontal de links curtos em barras de navegação.

### Adicionado (`feat/pocket-brave-browser`)
- Navegador web nativo **PocketBrave** usando a internet real do PC (`fetch` nativo com timeout de 10s, limite de 2MB e sanitização anti-ANSI-injection), com **Brave Shields** (bloqueio e contador de scripts/trackers), página inicial Brave Origin, busca via DuckDuckGo Lite, barra de URL editável (`Ctrl+L`) e links clicáveis com o mouse.
- Comandos reais de rede no Terminal Debian: `brave [url]`, `curl [-I] <url>` e `wget <url>` (salvando diretamente no VFS).

### Corrigido & Expandido (`fix/tui-mouse-and-linux-commands`)
- Corrigida corrupção visual ao mover o mouse no Windows Terminal / PowerShell (desabilitado auto-wrap `?7l`, célula `(w-1, h-1)` protegida contra scroll implícito, Synchronized Output `?2026h/l`, posicionamento absoluto após caracteres não-ASCII, buffer de sequências SGR parciais, glifos single-width e frame scheduling em 60fps + `F5`/`Ctrl+R`).
- Adicionados `sudo`, `su`, `id`, `df`, `du`, `stat`, `chmod`, `chown`, `rmdir`, `which`, `env`, `export`, `unset`, `lscpu`, `lsblk`, `ip`/`ifconfig`, `ping`, `sort`, `uniq`, `sed`, `diff`, `cal`, `man`, `md5sum`, `sha256sum`, `base64`, `seq`, `basename`, `dirname`, `bash`/`./script.sh`, `reboot`, `poweroff`, encadeamento `&&`/`||`/`;`, `apt search`/`show`/`upgrade` e autocomplete com `Tab`.

### Adicionado (`feat/pocketos-core`)
- Motor TUI VT100 double-buffered com TrueColor 24-bit e parser SGR Mouse (`?1003h` + `?1006h`) com suporte a hover, clique, duplo clique, arraste e scroll.
- 5 temas 24-bit (*Debian Classic*, *Catppuccin Mocha*, *Dracula*, *Nord Polar* e *Matrix CRT*).
- Tela interativa de UEFI/BIOS Setup (RAM, vCPUs, tema ao vivo, hostname e usuário) e sequência animada de boot estilo `systemd`.
- **PocketKernel Standalone** com VFS Linux FHS persistente (`.pocketos/disk.json`), escalonamento/processos com proteção OOM e pacotes `apt`.
- **Shell Debian** com pipes (`|`), redirecionamento (`>`/`>>`), histórico e comandos padrão (`ls`, `cd`, `cat`, `grep`, `ps`, `free`, `neofetch`, `apt`, `nano`, etc.).
- **Window Manager** com área de trabalho, ícones arrastáveis, janelas flutuantes com Z-index, barra de tarefas, menu Iniciar e atalhos Debian (`Ctrl+Alt+T` / `Alt+T` / `Alt+Tab`).
- Aplicativos nativos em janela: **Terminal**, **Arquivos**, **Editor**, **Monitor de Sistema** e **Configurações**.
- Suíte de testes unitários cobrindo VFS, PocketKernel, Shell Debian e parser de eventos SGR/teclado.
