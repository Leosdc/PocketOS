# PocketOS — Diretrizes do Projeto

## Visão
**PocketOS** é um mini sistema operacional estilo **Debian** 100% standalone, executado dentro do PowerShell / Windows Terminal / CLI, com **compositor gráfico TUI próprio (VT100/TrueColor/SGR Mouse)**, suporte a mouse interativo (hover, clique, duplo clique, arraste de janelas/ícones), boot configurável (RAM, núcleos de CPU, hostname, tema), sistema de arquivos virtual persistente (VFS FHS Linux) e userland Debian.

## Stack & Comandos
- **Runtime**: Node.js >= 22 (ESM) + TypeScript strict
- **Dependências de produção**: Zero dependências externas obrigatórias (motor VT100/SGR, VFS e kernel próprios em TypeScript puro)
- **Executar em dev**: `npm run dev`
- **Build**: `npm run build`
- **Typecheck**: `npm run typecheck`
- **Testes**: `npm test` (usa `node:test` nativo)

## Arquitetura de Módulos
- `src/boot/`: Tela BIOS/Setup (alocação de RAM, CPUs, tema, hostname) + sequência de boot `systemd`
- `src/kernel/`: PocketKernel (VFS persistente estilo FHS, gerenciador de processos, cota de RAM/CPU, permissões básicas, relógio/uptime)
- `src/shell/`: Interpretador POSIX/Debian (`bash`-like: pipes `|`, redirecionamento `>`, `>>`, variáveis, histórico, comandos Debian `ls`, `cd`, `cat`, `mkdir`, `touch`, `rm`, `cp`, `mv`, `grep`, `find`, `ps`, `top`, `free`, `uname`, `neofetch`, `apt`, `chmod`, `whoami`, `pwd`, `echo`, `clear`, `help`, `nano`/editor)
- `src/tui/`: Motor de terminal raw (VT100, alternate screen, SGR Mouse `?1003h` + `?1006h`, double-buffer 2D com diff rendering em 60fps, parser de eventos de teclado/mouse)
- `src/wm/`: Window Manager & Compositor (janelas arrastáveis, redimensionáveis, foco/Z-index, barra de tarefas, menu Iniciar, desktop com ícones clicáveis/arrastáveis, cursor de mouse renderizado)
- `src/themes/`: Paletas 24-bit TrueColor (*Debian Classic*, *Catppuccin Mocha*, *Dracula*, *Nord*, *Matrix CRT*)
- `src/apps/`: Aplicativos nativos em janelas (`Terminal`, `Files`, `Editor`, `SystemMonitor`, `Settings`, `About`)

## Branches & Idioma
- Idioma padrão: **Português do Brasil**
- Branch de integração: `dev` | Branch de produção: `main`
