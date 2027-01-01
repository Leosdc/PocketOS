# Changelog

All notable changes to **PocketOS** are documented in this file in **English** and **Português (Brasil)**.
Todas as mudanças notáveis do **PocketOS** são documentadas neste arquivo em **Inglês** e **Português (Brasil)**.

**Language / Idioma:** [🇺🇸 English](#-english) · [🇧🇷 Português (Brasil)](#-português-brasil)

---

## 🇺🇸 English

### [v1.0.1] - 2026-12-31
#### Added
- **Official GitHub Pages Portal (`site/`)**: interactive PocketOS web portal with smooth scroll animations, live GitHub REST API Health Check (repo, PRs, issues, contributors), animated Changelog `git diff` viewer, system gallery and Dark / OLED `#000000` / Light theme toggle, deployed automatically via `.github/workflows/pages.yml`.
- **Interactive TUI Disk Installer (`whiptail`)**: replaced linear text prompts in `iso/pocketos-install.sh` with a themed visual installer featuring language menu (`EN-US` / `PT-BR`), disk picker, masked password box, confirmation summary and progress gauge.
- **Dual-Pane SFTP Manager & Desktop Icons**: added `[ ⇅ ] SFTP` app (`Local ⇄ Remote` uploads/downloads) and single-width icons across Desktop, Start Menu, taskbar and window controls.
- **PocketStore (APT GUI) & Native Debian Mode**: visual APT package manager + `POCKETOS_NATIVE=1` mode on the ISO with `openssh-server` and `sftp get/put/ls`.
- **3 Pure-Black `#000000` OLED Themes**: *OLED Debian Pitch*, *OLED Midnight Cyan* and *OLED Amber Mono*.

#### Fixed
- **ISO Disk Footprint (`rsync -x`)**: added `--one-file-system` and excluded `/usr/lib/live/*` to prevent copying mounted SquashFS twice (~5 GB reduced to ~1.5–1.8 GB, 3x faster install).
- **ISO Mouse & Boot**: replaced `gpm` with minimal `Xorg + fullscreen xterm` TrueColor 24-bit + `/dev/input/mice` fallback; included `/boot` inside SquashFS so installed disks boot cleanly without the ISO.
- **Embedded SSH PTY**: added `DECCKM (?1h)` arrow support and SGR mouse forwarding for `tmux` and interactive TUIs.

### [v1.0.0] - 2026-12-31
#### Added
- **24-bit TrueColor TUI Compositor & Window Manager**: double-buffered diff rendering, Synchronized Output (`?2026h/l`), anti-wrap protection, SGR Mouse (`?1003h` + `?1006h`), draggable & resizable (`╝`) windows, taskbar and Start Menu.
- **Interactive BIOS & `systemd` Boot**: live RAM, vCPU, theme and bilingual (`pt-BR` / `en-US`) configuration.
- **PocketKernel Standalone & Debian Shell**: persistent FHS VFS (`.pocketos/disk.json`), OOM process control, `sudo`, Linux coreutils, pipes, redirection, `.sh` execution, `&&`/`||`/`;` chaining and `Tab` autocomplete.
- **SSH/SFTP Remote Desktop**: `ssh2` connector, remote Desktop icons, `Ctrl+C`/`Ctrl+X`/`Ctrl+V`/`F2` in Files, syntax-highlighted Editor with SFTP save (`Ctrl+S`), remote SysMon and embedded VT100 PTY.
- **PocketBrave Browser**: real internet access with Brave Shields, Chromium/Edge Headless CDP 24-bit rendering and Browsh-style text overlay.
- **Bootable Debian 12 Hybrid ISO Builder**: UEFI + Legacy BIOS pipeline via Docker (`npm run build:iso`).

---

## 🇧🇷 Português (Brasil)

### [v1.0.1] - 2026-12-31
#### Adicionado
- **Portal Oficial GitHub Pages (`site/`)**: portal web interativo do PocketOS com animações em scroll suave, Health Check ao vivo via API do GitHub (repo, PRs, issues, colaboradores), diff animado de changelogs, galeria de prints e alternador de tema Dark / OLED `#000000` / Claro, publicado automaticamente via `.github/workflows/pages.yml`.
- **Instalador de Disco TUI Interativo (`whiptail`)**: substituiu prompts lineares em `iso/pocketos-install.sh` por interface visual com tema PocketOS, menu de idioma (`PT-BR` / `EN-US`), seletor de disco, senha mascarada, confirmação e barra de progresso (`gauge`).
- **Gerenciador SFTP 2 Painéis & Ícones**: app `[ ⇅ ] SFTP` (`Local ⇄ Remoto` com Upload/Download) e ícones single-width no Desktop, Menu Iniciar, taskbar e janelas.
- **PocketStore (APT GUI) & Modo Debian Nativo**: loja visual APT + modo `POCKETOS_NATIVE=1` na ISO com `openssh-server` e comandos `sftp get/put/ls`.
- **3 Temas OLED `#000000` Puro**: *OLED Debian Pitch*, *OLED Midnight Cyan* e *OLED Amber Mono*.

#### Corrigido
- **Tamanho da Instalação na ISO (`rsync -x`)**: adicionado `--one-file-system` e exclusão de `/usr/lib/live/*` para evitar cópia duplicada do SquashFS (reduzindo de ~5 GB para ~1,5–1,8 GB, 3x mais rápido).
- **Mouse e Boot na ISO**: substituído `gpm` por `Xorg + xterm fullscreen` TrueColor 24-bit + fallback `/dev/input/mice`; incluído `/boot` no SquashFS para boot real do HD após ejetar a ISO.
- **PTY SSH Embutido**: suporte a `DECCKM (?1h)` nas setas e repasse de SGR Mouse para `tmux` e TUIs interativas.

### [v1.0.0] - 2026-12-31
#### Adicionado
- **Compositor TUI TrueColor 24-bit & Window Manager**: double-buffer com diff rendering, Synchronized Output (`?2026h/l`), proteção anti-wrap, SGR Mouse (`?1003h` + `?1006h`), janelas arrastáveis/redimensionáveis (`╝`), barra de tarefas e Menu Iniciar.
- **BIOS Interativa & Boot `systemd`**: alocação de RAM, vCPUs, tema ao vivo e suporte bilíngue (`pt-BR` / `en-US`).
- **PocketKernel Standalone & Shell Debian**: VFS FHS persistente (`.pocketos/disk.json`), controle de processos com OOM, `sudo`, coreutils Linux, pipes, redirecionamento, scripts `.sh`, encadeamento `&&`/`||`/`;` e autocomplete `Tab`.
- **SSH/SFTP Remote Desktop**: conector `ssh2`, ícones remotos no Desktop, `Ctrl+C`/`Ctrl+X`/`Ctrl+V`/`F2` em Arquivos, Editor com Syntax Highlighting e salvamento SFTP (`Ctrl+S`), SysMon remoto e PTY VT100 embutido.
- **Navegador PocketBrave**: acesso real à internet com Brave Shields, motor Chromium/Edge Headless CDP em 24-bit e text overlay estilo Browsh.
- **Builder `.ISO` Debian 12 Híbrida**: pipeline UEFI + Legacy BIOS via Docker (`npm run build:iso`).
