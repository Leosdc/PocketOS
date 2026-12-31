# PocketOS 12 (Debian Mini Standalone)

Um mini sistema operacional estilo **Debian Linux** 100% standalone que roda diretamente dentro do **PowerShell / Windows Terminal / CLI** — com **compositor gráfico TUI TrueColor 24-bit**, **mouse interativo**, **janelas arrastáveis**, **pastas**, **tela de BIOS/Boot configurável** e **shell Debian**.

## Destaques
- **BIOS / Setup Interativo no Boot**: escolha **RAM alocada** (`128 MB`–`4096 MB`), **núcleos de CPU** (`1`–`16` vCPUs), **hostname**, **usuário** e **tema visual ao vivo** com mouse ou teclado.
- **Sequência de Boot `systemd`**: inicialização animada `[  OK  ]` refletindo o hardware virtual configurado.
- **Mouse Interativo Real no Terminal (SGR `?1003h` + `?1006h`)**: cursor vivo (`▲`), hover, clique, duplo clique em pastas/arquivos, arraste de janelas pela barra de título, arraste de ícones no desktop e scroll.
- **Window Manager Completo**: janelas empilháveis com Z-index, minimizar (`_`), maximizar (`□`), fechar (`×`), barra de tarefas com CPU/RAM/relógio e Menu Iniciar.
- **PocketKernel Standalone + VFS Persistente**: filesystem Linux FHS (`/`, `/etc`, `/home/<user>/Desktop`, `/Documents`, `/Projects`, `/var/log`) salvo automaticamente em `.pocketos/disk.json`, tabela de processos com controle de OOM e gerenciador de pacotes `apt`.
- **5 Temas TrueColor 24-bit**: *Debian Classic*, *Catppuccin Mocha*, *Dracula*, *Nord Polar* e *Matrix CRT*.
- **Apps Nativos em Janelas**: **Terminal** (shell Debian com `sudo`, pipes `|` e `>`/`>>`), **PocketBrave** (navegador web usando a internet real do PC com **Brave Shields** e links clicáveis), **Arquivos (Files)**, **Editor (Nano)**, **Monitor de Sistema (SysMon)** e **Configurações (Settings)**.

## Como Executar
Pré-requisito: **Node.js >= 22** em um terminal com suporte a VT100/TrueColor (Windows Terminal / PowerShell 7 / VS Code Terminal).

```powershell
cd C:\Dev\PocketOS
npm install
npm run build
npm start
```

Ou diretamente em modo desenvolvimento:
```powershell
npm run dev
```

## Atalhos & Comandos Debian
| Atalho / Comando | Ação |
| :--- | :--- |
| `Ctrl+Alt+T` *(ou `Alt+T` / `F2`)* | Abre uma nova janela do **Terminal** |
| `Alt+Tab` | Alterna entre janelas abertas |
| `Ctrl+W` / `Alt+F4` | Fecha a janela em foco |
| `Ctrl+Q` | Desliga o PocketOS restaurando o terminal |
| `neofetch`, `free`, `ps`, `uname -a`, `dmesg` | Diagnóstico do sistema |
| `ls`, `ll`, `cd`, `cat`, `mkdir`, `rm`, `grep`, `find` | Navegação e manipulação no VFS |
| `apt list`, `apt install cowsay`, `apt install tree` | Instala pacotes extras do PocketOS |
| `nano <arquivo>` | Abre o arquivo na janela do **Editor** (`Ctrl+S` salva) |
| `brave [url]`, `curl [-I] <url>`, `wget <url>` | Navegador **PocketBrave** e downloads reais usando a internet do PC |

## Validação & Testes
```powershell
npm run typecheck
npm run build
npm test
```
