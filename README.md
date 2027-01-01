<div align="center">

![PocketOS Banner](./assets/pocketos-banner.jpg)

# ❖ PocketOS

**Mini Debian-style OS in the Terminal • Interactive Mouse & Windows • SSH/SFTP Remote Desktop • Bootable UEFI/BIOS ISO**

[![Portal](https://img.shields.io/badge/Portal-GitHub%20Pages-E11D48?style=for-the-badge)](https://leosdc.github.io/PocketOS/)
[![License: MIT](https://img.shields.io/badge/License-MIT-4AE176?style=for-the-badge)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-74D8BD?style=for-the-badge)](https://nodejs.org/)
[![Debian 12](https://img.shields.io/badge/ISO-Debian%2012%20UEFI%2FBIOS-E11D48?style=for-the-badge)](#build-bootable-iso-uefi--legacy-bios)

**Language / Idioma:** [🇺🇸 English](#-english) · [🇧🇷 Português (Brasil)](#-português-brasil)

</div>

---

## 🇺🇸 English

**PocketOS** is an open-source mini Debian-style operating system that runs **directly inside your terminal** (PowerShell, Windows Terminal, Linux/macOS CLI) — and can also be built into a **bootable Debian 12 hybrid `.ISO` (UEFI + Legacy BIOS)** to install on real PCs or VMs.

Its core superpower: **SSH & SFTP with a real GUI inside the terminal**. Connect to any Linux server and PocketOS turns your terminal into a clickable, mouse-driven remote desktop with folders, file copy/cut/paste, syntax-highlighted remote editing, embedded VT100 PTY (`tmux`/`htop`/`vim`) and live system telemetry.

### Key Features
- **TrueColor 24-bit TUI Compositor & Mouse (SGR `?1003h` + `?1006h`)**: floating draggable and resizable (`╝`) windows, Z-index stacking, taskbar, Start Menu, desktop icons, Synchronized Output (`?2026h/l`) and Linux `/dev/input/mice` fallback.
- **Interactive UEFI/BIOS Setup & `systemd` Boot**: allocate virtual RAM (`128 MB`–`4096 MB`), vCPUs (`1`–`16`), language (`EN-US` / `PT-BR`), hostname, user and live theme before booting.
- **8 Themes (including 3 Pure Black `#000000` OLED Themes)**: *Debian Classic*, *Catppuccin Mocha*, *Dracula*, *Nord Polar*, *Matrix CRT*, *OLED Debian Pitch*, *OLED Midnight Cyan* and *OLED Amber Mono*.
- **SSH & SFTP Remote Desktop**:
  - **SSH Connector (`ssh2`)**: password (masked, never stored on disk) or private key (`~/.ssh`). Feeds the Desktop with your remote server's real folders;
  - **Dual-Pane SFTP Manager (`Local ⇄ Remote`)**: FileZilla-style uploads/downloads with double-click navigation + `sftp get/put/ls` in Terminal;
  - **Embedded VT100/TrueColor PTY**: run `tmux`, `htop`, `vim`, `btop` or custom interactive TUIs *inside* the PocketOS window with `DECCKM` arrows and SGR mouse forwarding.
- **Files Manager & Syntax-Highlighted Editor**: `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `F2` (Rename), `Del`, and syntax highlighting for `.sh`, `.json`, `.env`, `.yaml`, `.ts`, `.js`, `.py`, `.md` saving directly over SFTP (`Ctrl+S`).
- **PocketBrave Browser**: uses your real internet connection with **Brave Shields** (tracker/ad blocking) + **Chromium/Edge Headless CDP** rendering pages in 24-bit TrueColor with crisp Browsh-style text overlay.
- **PocketStore (APT GUI)**: visual Debian package manager (`update`, `search`, `install`, `remove`) working in Native Debian (ISO), Remote SSH and Standalone modes.

### Quick Start (Windows / Linux / macOS)
Requires **Node.js >= 22** in a VT100/TrueColor terminal (Windows Terminal, PowerShell 7, VS Code, iTerm2, xterm).

```bash
git clone https://github.com/Leosdc/PocketOS.git
cd PocketOS
npm install
npm run build
npm start
```

### Shortcuts & Commands
| Shortcut / Command | Action |
| :--- | :--- |
| `Ctrl+Alt+T` *(or `Alt+T` / `F2`)* | Open a new **Terminal** window |
| `Alt+Tab` / `Ctrl+W` / `F5` | Switch window / Close window / Force clean redraw |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `F2` | Copy, Cut, Paste and Rename in **Files** (Local or SFTP) & lines in **Editor** |
| `ssh user@host` / `sftp user@host` | Open **SSH/SFTP Connector** pre-filled |
| `sftp get <remote>` / `sftp put <local>` | Transfer files over active SFTP session |
| `brave [url]` / `store` / `sysmon` | Launch **PocketBrave**, **PocketStore (APT)** or **System Monitor** |
| `sudo`, `df`, `du`, `lscpu`, `neofetch`, `nano` | Debian coreutils, pipes (`\|`), chaining (`&&`, `\|\|`, `;`) and `Tab` autocomplete |

### Build Bootable `.ISO` (UEFI + Legacy BIOS)
With **Docker Desktop** running, build a complete **Debian 12 + Node 22 + Xorg/xterm + Chromium + OpenSSH Server + Interactive `whiptail` Disk Installer** ISO:

```powershell
npm run build:iso
```
Output: `dist-iso/PocketOS-1.0-amd64.iso` (ready for Rufus, Ventoy, VirtualBox, VMware, Hyper-V or QEMU) with bilingual GRUB2 menu (`English - US`, `Português - Brasil` and `Install to Disk`).

### Validation & Tests
```bash
npm run typecheck
npm run build
npm test
```

---

## 🇧🇷 Português (Brasil)

O **PocketOS** é um mini sistema operacional open-source estilo Debian que roda **diretamente dentro do terminal** (PowerShell, Windows Terminal, CLI Linux/macOS) — e também pode ser compilado em uma **`.ISO` bootável híbrida Debian 12 (UEFI + Legacy BIOS)** para instalar em PCs reais ou Máquinas Virtuais.

Seu grande diferencial: **SSH e SFTP com interface gráfica real dentro do terminal**. Conecte em qualquer servidor Linux e o PocketOS transforma o terminal em um desktop remoto com mouse, pastas, copiar/recortar/colar arquivos, editor remoto colorido, PTY VT100 embutido (`tmux`/`htop`/`vim`) e telemetria ao vivo.

### Principais Recursos
- **Compositor TUI TrueColor 24-bit & Mouse (SGR `?1003h` + `?1006h`)**: janelas flutuantes arrastáveis e redimensionáveis (`╝`), Z-index, barra de tarefas, Menu Iniciar, ícones no Desktop, Synchronized Output (`?2026h/l`) e fallback nativo `/dev/input/mice` no Linux.
- **BIOS Interativa & Boot `systemd`**: escolha RAM virtual (`128 MB`–`4096 MB`), núcleos vCPU (`1`–`16`), idioma (`PT-BR` / `EN-US`), hostname, usuário e tema ao vivo antes de bootar.
- **8 Temas (incluindo 3 Temas OLED `#000000` Puro)**: *Debian Classic*, *Catppuccin Mocha*, *Dracula*, *Nord Polar*, *Matrix CRT*, *OLED Debian Pitch*, *OLED Midnight Cyan* e *OLED Amber Mono*.
- **SSH & SFTP Remote Desktop**:
  - **SSH Conector (`ssh2`)**: senha mascarada (nunca salva em disco) ou chave privada (`~/.ssh`). Alimenta o Desktop com as pastas reais do servidor;
  - **Gerenciador SFTP de 2 Painéis (`Local ⇄ Remoto`)**: Upload/Download visual estilo FileZilla + `sftp get/put/ls` no Terminal;
  - **PTY VT100/TrueColor Embutido**: rode `tmux`, `htop`, `vim`, `btop` ou TUIs interativas *dentro* da janela do PocketOS com setas `DECCKM` e mouse SGR.
- **Gerenciador de Arquivos & Editor com Syntax Highlighting**: `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `F2` (Renomear), `Del` e coloração de sintaxe para `.sh`, `.json`, `.env`, `.yaml`, `.ts`, `.js`, `.py`, `.md` salvando direto via SFTP (`Ctrl+S`).
- **Navegador PocketBrave**: usa a internet real do PC com **Brave Shields** + **Chromium/Edge Headless CDP** renderizando páginas reais em TrueColor 24-bit com texto nítido sobreposto.
- **PocketStore (APT GUI)**: gerenciador visual de pacotes Debian (`update`, `search`, `install`, `remove`) funcionando no Debian Nativo (ISO), SSH Remoto e Standalone.

### Como Executar (Windows / Linux / macOS)
Pré-requisito: **Node.js >= 22** em um terminal com suporte a VT100/TrueColor (Windows Terminal / PowerShell 7 / VS Code).

```powershell
git clone https://github.com/Leosdc/PocketOS.git
cd PocketOS
npm install
npm run build
npm start
```

### Gerar `.ISO` Bootável (UEFI + Legacy BIOS)
Com o **Docker Desktop** aberto, gere a imagem completa **Debian 12 + Node 22 + Xorg/xterm + Chromium + OpenSSH Server + Instalador TUI `whiptail`**:

```powershell
npm run build:iso
```
A ISO sai em `dist-iso/PocketOS-1.0-amd64.iso` pronta para **Rufus**, **Ventoy**, **VirtualBox**, **VMware**, **Hyper-V** ou **QEMU**, com menu GRUB2 bilíngue (`Português - Brasil`, `English - US` e `Instalar no Disco`).

### Licença
Distribuído sob a licença **MIT** — veja [LICENSE](./LICENSE).
