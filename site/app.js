(function () {
  const REPO = 'Leosdc/PocketOS';
  const API = 'https://api.github.com/repos/' + REPO;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function triggerAnim(node, className) {
    if (!node || reducedMotion) return;
    node.classList.remove(className);
    void node.offsetWidth;
    node.classList.add(className);
  }

  // 1. Scroll progress bar, cursor spotlight, Hero 3D tilt, Scroll-spy & reveals
  const progressBar = document.getElementById('scroll-progress');
  window.addEventListener('scroll', () => {
    const h = document.documentElement;
    const max = Math.max(1, h.scrollHeight - h.clientHeight);
    const pct = Math.min(100, (h.scrollTop / max) * 100);
    if (progressBar) progressBar.style.width = pct.toFixed(1) + '%';
  }, { passive: true });

  const cursorGlow = document.getElementById('cursor-glow');
  if (cursorGlow && !reducedMotion && window.matchMedia('(pointer: fine)').matches) {
    let rafPending = false;
    let lastX = 0;
    let lastY = 0;
    window.addEventListener('mousemove', (e) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(() => {
          cursorGlow.style.setProperty('--mx', lastX + 'px');
          cursorGlow.style.setProperty('--my', lastY + 'px');
          rafPending = false;
        });
      }
    }, { passive: true });
  }

  const heroWin = document.getElementById('hero-window');
  if (heroWin && !reducedMotion && window.matchMedia('(pointer: fine)').matches) {
    heroWin.addEventListener('mousemove', (e) => {
      const rect = heroWin.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      const rx = (-ny * 5).toFixed(2);
      const ry = (nx * 6).toFixed(2);
      heroWin.style.transform = 'perspective(900px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg) translateY(-2px)';
    });
    heroWin.addEventListener('mouseleave', () => {
      heroWin.style.transform = '';
    });
  }

  const navLinks = Array.from(document.querySelectorAll('.nav-link'));
  const spyObs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const id = entry.target.id;
      navLinks.forEach((link) => {
        link.classList.toggle('is-active', link.getAttribute('href') === '#' + id);
      });
    });
  }, { rootMargin: '-30% 0px -55% 0px' });

  ['sobre', 'prints', 'health', 'changelog', 'github', 'comunidade'].forEach((id) => {
    const sec = document.getElementById(id);
    if (sec) spyObs.observe(sec);
  });

  const revealObs = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        if (entry.target.id === 'changelog') {
          const box = document.getElementById('diff-box');
          if (box) box.classList.add('diff-visible');
        }
      }
    });
  }, { threshold: 0.12 });

  document.querySelectorAll('.reveal').forEach((s) => revealObs.observe(s));

  // 2. Theme cycle: Dark -> OLED (#000000) -> Light
  const themeModes = ['dark', 'oled', 'light'];
  let themeIdx = 0;
  const themeBtn = document.getElementById('theme-cycle-btn');
  const themeLabel = document.getElementById('theme-cycle-label');

  function applyTheme(mode) {
    const root = document.documentElement;
    root.classList.remove('dark', 'oled');
    if (mode === 'dark') {
      root.classList.add('dark');
      if (themeLabel) themeLabel.textContent = 'Dark';
    } else if (mode === 'oled') {
      root.classList.add('dark', 'oled');
      if (themeLabel) themeLabel.textContent = 'OLED #000';
    } else {
      if (themeLabel) themeLabel.textContent = 'Claro';
    }
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      themeIdx = (themeIdx + 1) % themeModes.length;
      applyTheme(themeModes[themeIdx]);
    });
  }

  // 3. Hero Terminal Interactive Chips with Typewriter & Line-by-Line Reveal
  const termOutputs = {
    neofetch: {
      cmd: 'neofetch',
      lines: [
        'OS       PocketOS 1.0 (Debian 12 Bookworm)',
        'WM       PocketWM (VT100 + SGR Mouse + 24-bit TrueColor)',
        'THEMES   8 paletas (3 temas OLED #000000)',
        'REMOTE   SSH PTY embutido + SFTP 2 paineis + Ctrl+C/X/V',
        'ISO      UEFI + Legacy BIOS + Instalador TUI whiptail',
      ],
    },
    sftp: {
      cmd: 'sftp ls /home/pocket',
      lines: [
        'drwxr-xr-x  4096  Desktop/',
        'drwxr-xr-x  4096  Documents/',
        'drwxr-xr-x  4096  Projects/',
        '-rw-r--r--   512  welcome.txt',
      ],
    },
    iso: {
      cmd: 'npm run build:iso',
      lines: [
        '[1/3] Compilando TypeScript do PocketOS... OK',
        '[2/3] Empacotando Debian 12 + Node 22 + Chromium + Xorg...',
        '[3/3] Gerada dist-iso/PocketOS-1.0-amd64.iso (UEFI + BIOS)',
      ],
    },
    store: {
      cmd: 'store',
      lines: [
        '[PocketStore APT] Modo: Debian APT Real / SSH / Standalone',
        '[OK] git          Sistema de controle de versao',
        '[OK] python3      Interpretador Python 3',
        '[  ] btop         Monitor moderno CPU/RAM/Disco',
      ],
    },
    boot: {
      cmd: 'systemctl status pocketos.target',
      lines: [
        '[  OK  ] Started PocketKernel Virtual Filesystem & VFS.',
        '[  OK  ] Started TrueColor 24-bit TUI Compositor (SGR ?1006h).',
        '[  OK  ] Started OpenSSH PTY Bridge & Dual-Pane SFTP.',
        '[  OK  ] Reached target PocketOS Graphical TUI Desktop (0.42s).',
      ],
    },
  };

  let termRunId = 0;

  function runTerminalDemo(key) {
    const data = termOutputs[key];
    if (!data) return;
    const runId = ++termRunId;
    const cmdEl = document.getElementById('term-cmd');
    const outEl = document.getElementById('term-out');
    if (!cmdEl || !outEl) return;

    if (reducedMotion) {
      cmdEl.textContent = data.cmd;
      outEl.textContent = data.lines.join('\n');
      return;
    }

    cmdEl.textContent = '';
    outEl.replaceChildren();
    let i = 0;

    function typeNext() {
      if (runId !== termRunId) return;
      if (i < data.cmd.length) {
        cmdEl.textContent += data.cmd[i++];
        setTimeout(typeNext, 26);
        return;
      }
      data.lines.forEach((line, idx) => {
        const span = el('span', 'term-line', line);
        span.style.animationDelay = (idx * 70) + 'ms';
        if (line.startsWith('[  OK  ]') || line.startsWith('[OK]')) {
          span.classList.add('text-light-secondary', 'dark:text-dark-secondary');
        }
        outEl.appendChild(span);
      });
    }
    typeNext();
  }

  document.querySelectorAll('.tcmd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-tcmd');
      if (!termOutputs[key]) return;
      runTerminalDemo(key);
      document.querySelectorAll('.tcmd-btn').forEach((b) => {
        b.className = 'tcmd-btn px-2.5 py-1 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-neutral-20 hover:border-dark-primary-container transition-all active:scale-95';
      });
      btn.className = 'tcmd-btn px-2.5 py-1 rounded bg-dark-primary-container text-white transition-transform active:scale-95';
    });
  });

  runTerminalDemo('neofetch');

  // 4. Modules Interactive Grid
  const appsInfo = {
    ssh: {
      title: 'SSH Remoto',
      desc: 'Conecta a qualquer servidor Linux via senha (mascarada) ou chave privada ~/.ssh, alimenta o Desktop com as pastas reais do servidor e abre PTY embutido para tmux/htop/vim dentro da janela.',
      cmd: '$ ssh usuario@servidor -p 22',
    },
    sftp: {
      title: 'SFTP (2 Painéis)',
      desc: 'Gerenciador visual estilo FileZilla/WinSCP com painel Local à esquerda e Servidor Remoto à direita. Suporta Upload, Download, navegação por duplo clique e sftp get/put/ls no terminal.',
      cmd: '$ sftp get /var/log/syslog ./Downloads',
    },
    files: {
      title: 'Arquivos (Files)',
      desc: 'Navegador de pastas com Ctrl+C (Copiar), Ctrl+X (Recortar), Ctrl+V (Colar), F2 (Renomear), criação e exclusão — funcionando tanto no VFS local quanto no servidor remoto via SFTP.',
      cmd: '$ files /home/pocket/Projects',
    },
    terminal: {
      title: 'Terminal + PTY Embutido',
      desc: 'Shell Debian com sudo, pipes, redirecionamento, scripts .sh e autocomplete Tab. Em modo SSH, executa com bash -lic e renderiza TUIs completas (tmux, htop, vim) dentro da janela com DECCKM e SGR Mouse.',
      cmd: '$ sudo apt update && neofetch',
    },
    brave: {
      title: 'PocketBrave',
      desc: 'Navegador web com Brave Shields bloqueando trackers/ads e motor Chromium Headless CDP renderizando páginas reais em TrueColor 24-bit half-block + Text Overlay estilo Browsh.',
      cmd: '$ brave https://www.debian.org',
    },
    store: {
      title: 'PocketStore (APT GUI)',
      desc: 'Loja visual de pacotes Debian com busca no apt-cache, apt-get update, instalação e remoção em 1 clique com validação estrita de nomes de pacotes.',
      cmd: '$ store',
    },
    sysmon: {
      title: 'SysMon',
      desc: 'Monitor de sistema em tempo real exibindo uso de RAM, barras por núcleo de CPU e tabela de processos (local ou remota via SSH) com encerramento de PID.',
      cmd: '$ sysmon',
    },
    config: {
      title: 'Configurações & Temas OLED',
      desc: 'Troca ao vivo entre 8 temas TrueColor 24-bit (incluindo 3 temas 100% preto #000000 para telas OLED), troca de idioma PT-BR / EN-US e reboot para BIOS.',
      cmd: '$ # Menu Iniciar -> Configuracoes',
    },
  };

  document.querySelectorAll('.app-tile').forEach((tile) => {
    tile.addEventListener('click', () => {
      const info = appsInfo[tile.getAttribute('data-app')];
      if (!info) return;
      document.getElementById('app-title').textContent = info.title;
      document.getElementById('app-desc').textContent = info.desc;
      document.getElementById('app-cmd').textContent = info.cmd;
      triggerAnim(document.getElementById('app-detail-card'), 'win-pop');
      document.querySelectorAll('.app-tile').forEach((t) => {
        t.classList.remove('border-dark-primary-container', 'bg-light-surface-container', 'dark:bg-dark-surface-container');
        t.classList.add('border-light-outline-variant', 'dark:border-neutral-20', 'bg-light-surface-container-low', 'dark:bg-dark-surface-container-low');
      });
      tile.classList.remove('border-light-outline-variant', 'dark:border-neutral-20', 'bg-light-surface-container-low', 'dark:bg-dark-surface-container-low');
      tile.classList.add('border-dark-primary-container', 'bg-light-surface-container', 'dark:bg-dark-surface-container');
    });
  });

  // 5. System Screenshots Gallery (Terminal-Authentic DOM Mockups)
  const shots = {
    desktop: {
      title: '[SSH] Terminal — /home/pocket',
      task: '[SSH] Terminal',
      render(stage) {
        const grid = el('div', 'grid grid-cols-1 md:grid-cols-12 gap-6 items-start');
        const left = el('div', 'md:col-span-4 grid grid-cols-2 gap-3 text-center');
        [
          ['[ ⇄ ]', 'SSH Remoto'], ['[▁▃▆]', 'SysMon'],
          ['[ ⇅ ]', 'SFTP'], ['[ ❖ ]', 'Config'],
          ['[ ▤ ]', 'Arquivos'], ['[ ▣ ]', 'Documents'],
          ['[ >_ ]', 'Terminal'], ['[ ▣ ]', 'Projects'],
        ].forEach(([g, lbl]) => {
          const ic = el('div', 'p-2 rounded bg-[#10131B] border border-[#2D3039]');
          ic.appendChild(el('div', 'font-bold text-[#E0E2ED]', g));
          ic.appendChild(el('div', 'text-[11px] text-[#A9ABB6]', lbl));
          left.appendChild(ic);
        });
        const win = el('div', 'md:col-span-8 rounded border border-[#E11D48] bg-[#10131B] overflow-hidden');
        const bar = el('div', 'px-3 py-1 bg-[#E11D48] text-white font-bold flex justify-between');
        bar.appendChild(el('span', '', '[SSH] Terminal - /home/pocket'));
        bar.appendChild(el('span', '', '[─][▢][×]'));
        const body = el('pre', 'p-4 text-[#E0E2ED] leading-relaxed overflow-x-auto',
          '[SSH/SFTP] Conectado em pocket@debian-host (Linux 6.8)\n' +
          '[SSH] pocket@debian-host:~$ ls -la\n' +
          'drwxr-xr-x  Desktop/   Documents/   Projects/\n' +
          '-rw-r--r--  welcome.txt\n' +
          '[SSH] pocket@debian-host:~$ █');
        win.append(bar, body);
        grid.append(left, win);
        stage.appendChild(grid);
      },
    },
    sftp: {
      title: 'SFTP (Local <-> pocket@debian-host)',
      task: 'SFTP Remoto',
      render(stage) {
        const bar = el('div', 'px-3 py-1.5 bg-[#181B24] rounded flex flex-wrap gap-3 text-[11px] font-bold');
        bar.append(
          el('span', 'text-[#E11D48]', '[Conectar]'),
          el('span', 'text-[#4AE176]', '[Upload >>]'),
          el('span', 'text-[#F59E0B]', '[<< Download]'),
          el('span', 'text-[#74D8BD]', '[Atualizar]'),
        );
        const panes = el('div', 'grid grid-cols-1 md:grid-cols-2 gap-4 flex-1');
        const p1 = el('div', 'p-3 rounded bg-[#10131B] border border-[#2D3039]');
        p1.appendChild(el('div', 'text-[#E11D48] font-bold mb-2', 'LOCAL: /home/pocket'));
        p1.appendChild(el('pre', 'leading-relaxed', '[D] Desktop\n[D] Documents\n[D] Projects\n    welcome.txt'));
        const p2 = el('div', 'p-3 rounded bg-[#10131B] border border-[#4AE176]');
        p2.appendChild(el('div', 'text-[#4AE176] font-bold mb-2', 'SFTP: /var/www/app'));
        p2.appendChild(el('pre', 'leading-relaxed', '[D] dist\n[D] config\n    docker-compose.yml\n    .env.example'));
        panes.append(p1, p2);
        stage.append(bar, panes);
      },
    },
    editor: {
      title: '[SSH] Editor - /home/pocket/Projects/deploy.sh [BASH]',
      task: '[SSH] Editor',
      render(stage) {
        const code = el('div', 'p-4 rounded bg-[#000000] border border-[#2D3039] flex flex-col gap-1 leading-relaxed');
        const rows = [
          ['   1 ', '#!/usr/bin/env bash', 'text-[#6B7280]'],
          ['   2 ', 'export ', 'text-[#E11D48] font-bold', 'APP_ENV', 'text-[#FBBF24] font-bold', '="production"', 'text-[#4AE176]'],
          ['   3 ', 'sudo ', 'text-[#E11D48] font-bold', 'apt-get install ', 'text-[#E0E2ED]', '--yes ', 'text-[#FBBF24] font-bold', '$PACKAGES', 'text-[#FBBF24] font-bold'],
          ['   4 ', 'echo ', 'text-[#E11D48] font-bold', '"Deploy concluido no PocketOS!"', 'text-[#4AE176]'],
        ];
        rows.forEach((r) => {
          const line = el('div', '');
          line.appendChild(el('span', 'text-[#6B7280]', r[0]));
          for (let i = 1; i < r.length; i += 2) {
            line.appendChild(el('span', r[i + 1], r[i]));
          }
          code.appendChild(line);
        });
        stage.appendChild(code);
        stage.appendChild(el('div', 'text-[#4AE176] text-[11px]', 'Ctrl+S Salvar via SFTP | Ctrl+C/X/V Linhas | Tema OLED #000000'));
      },
    },
    store: {
      title: 'PocketStore (Debian APT Real)',
      task: 'PocketStore',
      render(stage) {
        const bar = el('div', 'px-3 py-1.5 bg-[#181B24] rounded flex gap-3 font-bold');
        bar.append(
          el('span', 'text-[#74D8BD]', '[Update]'),
          el('span', 'text-[#4AE176]', '[Instalar]'),
          el('span', 'text-[#E11D48]', '[Remover]'),
        );
        const list = el('div', 'p-3 rounded bg-[#10131B] border border-[#2D3039] flex flex-col gap-1.5');
        [
          ['[OK]', 'git', 'Sistema distribuido de controle de versao', true],
          ['[OK]', 'python3', 'Interpretador Python 3', true],
          ['[  ]', 'btop', 'Monitor moderno de recursos CPU/RAM/Disco', false],
          ['[  ]', 'tmux', 'Multiplexador de terminal', false],
        ].forEach(([st, name, desc, ok]) => {
          const row = el('div', 'flex gap-3');
          row.appendChild(el('span', ok ? 'text-[#4AE176] font-bold' : 'text-[#6B7280]', st));
          row.appendChild(el('span', 'w-20 font-bold text-[#E0E2ED]', name));
          row.appendChild(el('span', 'text-[#A9ABB6]', desc));
          list.appendChild(row);
        });
        stage.append(bar, list);
      },
    },
  };

  function renderShot(key, animate) {
    const s = shots[key];
    if (!s) return;
    document.getElementById('shot-win-title').textContent = s.title;
    document.getElementById('shot-task-label').textContent = s.task;
    const stage = document.getElementById('shot-stage');
    stage.replaceChildren();
    s.render(stage);
    if (animate) {
      triggerAnim(stage, 'win-pop');
      triggerAnim(document.getElementById('shot-window'), 'scan-sweep');
    }
  }

  document.querySelectorAll('.shot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderShot(btn.getAttribute('data-shot'), true);
      document.querySelectorAll('.shot-btn').forEach((b) => {
        b.className = 'shot-btn px-3 py-1.5 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-neutral-20 font-label text-xs transition-all active:scale-95';
      });
      btn.className = 'shot-btn px-3 py-1.5 rounded bg-dark-primary-container text-white font-label text-xs transition-all active:scale-95';
    });
  });
  renderShot('desktop', false);

  // 6. Animated Changelog Diff Viewer
  const diffs = {
    v101: {
      header: 'diff --git a/iso/pocketos-install.sh b/iso/pocketos-install.sh (v1.0.0 → v1.0.1)',
      stats: '+5 -2',
      lines: [
        { type: 'hunk', text: '@@ -1,4 +1,7 @@ PocketOS 1.0.1 — Instalador TUI & Otimizacao ISO' },
        { type: 'del', text: '- Instalador de disco em modo texto linear (read -rp)' },
        { type: 'del', text: '- rsync -aAX copiava /usr/lib/live/mount (~5 GB no disco)' },
        { type: 'add', text: '+ Instalador TUI interativo com whiptail (setas, gauge e tema PocketOS)' },
        { type: 'add', text: '+ rsync -aAXx (--one-file-system) reduz instalacao para ~1.5 GB (3x mais rapido)' },
        { type: 'add', text: '+ Xorg + xterm fullscreen TrueColor 24-bit + driver /dev/input/mice' },
        { type: 'add', text: '+ PocketStore (APT GUI) + SFTP 2 paineis + 3 temas OLED #000000' },
        { type: 'add', text: '+ Portal GitHub Pages com Health Check e API ao vivo' },
      ],
    },
    v100: {
      header: 'diff --git a/CHANGELOG.md b/CHANGELOG.md (v0.1.0 → v1.0.0)',
      stats: '+6 -0',
      lines: [
        { type: 'hunk', text: '@@ -0,0 +1,6 @@ PocketOS 1.0.0 — Release Inicial Open-Source' },
        { type: 'add', text: '+ Compositor TUI TrueColor 24-bit double-buffered com SGR Mouse (?1003h/?1006h)' },
        { type: 'add', text: '+ BIOS interativa (RAM, vCPUs, idioma PT-BR/EN-US, tema ao vivo) + boot systemd' },
        { type: 'add', text: '+ SSH/SFTP Remote Desktop com PTY VT100 embutido (DECCKM + SGR Mouse para tmux)' },
        { type: 'add', text: '+ PocketBrave com Chromium Headless CDP + Hybrid Text Overlay + Brave Shields' },
        { type: 'add', text: '+ Editor com Syntax Highlighting + Ctrl+C/X/V em Arquivos e Editor' },
        { type: 'add', text: '+ Builder ISO Debian 12 hibrida (UEFI + Legacy BIOS) via Docker' },
      ],
    },
  };

  function renderDiff(key) {
    const d = diffs[key];
    if (!d) return;
    document.getElementById('diff-header').textContent = d.header;
    document.getElementById('diff-stats').textContent = d.stats;
    const container = document.getElementById('diff-lines');
    container.replaceChildren();
    d.lines.forEach((l, idx) => {
      const cls =
        l.type === 'add'
          ? 'diff-line px-2 py-0.5 rounded bg-[#4AE176]/10 text-[#4AE176]'
          : l.type === 'del'
            ? 'diff-line px-2 py-0.5 rounded bg-[#E11D48]/15 text-[#FFB4AB]'
            : 'diff-line px-2 py-0.5 text-[#74D8BD] font-bold';
      const row = el('div', cls, l.text);
      row.style.transitionDelay = (idx * 75) + 'ms';
      container.appendChild(row);
    });
    const box = document.getElementById('diff-box');
    if (box) {
      box.classList.remove('diff-visible');
      requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('diff-visible')));
    }
  }

  document.querySelectorAll('.diff-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      renderDiff(btn.getAttribute('data-diff'));
      document.querySelectorAll('.diff-tab-btn').forEach((b) => {
        b.className = 'diff-tab-btn px-3 py-1.5 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-neutral-20 font-label text-xs';
      });
      btn.className = 'diff-tab-btn px-3 py-1.5 rounded bg-dark-primary-container text-white font-label text-xs';
    });
  });
  renderDiff('v101');

  // 7. PRs / Issues Tabs
  const tabPrs = document.getElementById('tab-prs');
  const tabIssues = document.getElementById('tab-issues');
  const panelPrs = document.getElementById('gh-prs-panel');
  const panelIssues = document.getElementById('gh-issues-panel');

  function selectGhTab(which) {
    const isPr = which === 'prs';
    tabPrs.setAttribute('aria-selected', isPr ? 'true' : 'false');
    tabIssues.setAttribute('aria-selected', isPr ? 'false' : 'true');
    tabPrs.className = isPr
      ? 'gh-tab px-4 py-1.5 rounded bg-dark-primary-container text-white font-label text-xs font-bold'
      : 'gh-tab px-4 py-1.5 rounded text-light-on-surface-variant dark:text-neutral-70 font-label text-xs font-bold';
    tabIssues.className = !isPr
      ? 'gh-tab px-4 py-1.5 rounded bg-dark-primary-container text-white font-label text-xs font-bold'
      : 'gh-tab px-4 py-1.5 rounded text-light-on-surface-variant dark:text-neutral-70 font-label text-xs font-bold';
    if (isPr) {
      panelPrs.removeAttribute('hidden');
      panelIssues.setAttribute('hidden', '');
    } else {
      panelIssues.removeAttribute('hidden');
      panelPrs.setAttribute('hidden', '');
    }
  }
  tabPrs.addEventListener('click', () => selectGhTab('prs'));
  tabIssues.addEventListener('click', () => selectGhTab('issues'));

  // 8. Live GitHub REST API Sync (Safe DOM rendering with .textContent only)
  function renderItemCard(item, isPr, idx) {
    const a = el(
      'a',
      'stagger-item is-shown card-hover p-5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-neutral-20 hover:border-dark-primary-container flex flex-col gap-2',
    );
    a.style.transitionDelay = Math.min(idx * 55, 300) + 'ms';
    a.href = item.html_url || ('https://github.com/' + REPO);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';

    const top = el('div', 'flex items-center justify-between font-label text-xs');
    const stateLabel = item.merged_at ? 'MERGED' : item.state === 'open' ? 'ABERTO' : 'FECHADO';
    const badgeColor = item.merged_at
      ? 'text-dark-primary-container'
      : item.state === 'open'
        ? 'text-light-secondary dark:text-dark-secondary'
        : 'text-neutral-70';
    top.appendChild(el('span', badgeColor + ' font-bold', (isPr ? 'PR #' : 'ISSUE #') + item.number + ' · ' + stateLabel));
    top.appendChild(el('span', 'text-light-on-surface-variant dark:text-neutral-70', '@' + (item.user?.login || 'Leosdc')));

    const title = el('h3', 'font-title text-base font-bold', item.title);
    const meta = el('p', 'font-label text-xs text-light-on-surface-variant dark:text-neutral-70',
      'Atualizado em ' + new Date(item.updated_at).toLocaleDateString('pt-BR'));

    a.append(top, title, meta);
    return a;
  }

  async function syncGitHub() {
    const syncLabel = document.getElementById('health-sync-label');
    const syncIcon = document.getElementById('refresh-gh-icon');
    if (syncLabel) syncLabel.textContent = 'Sincronizando...';
    if (syncIcon) syncIcon.classList.add('is-spinning');

    try {
      const [repoRes, pullsRes, issuesRes, contribRes, userRes] = await Promise.all([
        fetch(API),
        fetch(API + '/pulls?state=all&per_page=8'),
        fetch(API + '/issues?state=all&per_page=10'),
        fetch(API + '/contributors?per_page=12'),
        fetch('https://api.github.com/users/Leosdc'),
      ]);

      if (repoRes.ok) {
        const repo = await repoRes.json();
        const starsEl = document.getElementById('hc-stars');
        const pushedEl = document.getElementById('hc-pushed');
        starsEl.textContent = '★ ' + repo.stargazers_count + ' · ⑂ ' + repo.forks_count;
        document.getElementById('hc-meta').textContent = (repo.license?.spdx_id || 'MIT') + ' • ' + (repo.language || 'TypeScript');
        pushedEl.textContent = new Date(repo.pushed_at).toLocaleDateString('pt-BR');
        document.getElementById('hc-branch').textContent = 'default: ' + repo.default_branch;
        triggerAnim(starsEl, 'metric-pop');
        triggerAnim(pushedEl, 'metric-pop');
      }

      if (pullsRes.ok) {
        const pulls = await pullsRes.json();
        const openPrs = pulls.filter((p) => p.state === 'open').length;
        const mergedPrs = pulls.filter((p) => Boolean(p.merged_at)).length;
        const prsEl = document.getElementById('hc-prs-count');
        prsEl.textContent = openPrs + ' abertos · ' + mergedPrs + ' merged';
        triggerAnim(prsEl, 'metric-pop');
        tabPrs.textContent = 'Pull Requests (' + pulls.length + ')';

        panelPrs.replaceChildren();
        if (pulls.length === 0) {
          panelPrs.appendChild(el('p', 'font-label text-xs text-neutral-70', 'Nenhum Pull Request encontrado ainda.'));
        } else {
          pulls.forEach((p, idx) => panelPrs.appendChild(renderItemCard(p, true, idx)));
        }
      }

      if (issuesRes.ok) {
        const rawIssues = await issuesRes.json();
        const onlyIssues = rawIssues.filter((i) => !i.pull_request);
        const openCount = onlyIssues.filter((i) => i.state === 'open').length;
        const issuesEl = document.getElementById('hc-issues-count');
        issuesEl.textContent = openCount + ' abertas';
        triggerAnim(issuesEl, 'metric-pop');
        document.getElementById('hc-issues-badge').textContent = openCount === 0 ? 'ZERO BUGS' : 'ATIVO';
        tabIssues.textContent = 'Issues (' + onlyIssues.length + ')';

        panelIssues.replaceChildren();
        if (onlyIssues.length === 0) {
          panelIssues.appendChild(
            el('div', 'p-5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-neutral-20 font-label text-xs text-light-secondary dark:text-dark-secondary',
              '[OK] Nenhuma issue aberta no momento — repositório saudável!'),
          );
        } else {
          onlyIssues.forEach((i, idx) => panelIssues.appendChild(renderItemCard(i, false, idx)));
        }
      }

      if (contribRes.ok) {
        const contribs = await contribRes.json();
        document.getElementById('contrib-count').textContent = contribs.length + ' colaborador(es)';
        const grid = document.getElementById('contributors-grid');
        grid.replaceChildren();
        contribs.forEach((c) => {
          const card = el('a', 'card-hover p-3 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-neutral-20 hover:border-dark-primary-container flex items-center gap-3');
          card.href = c.html_url;
          card.target = '_blank';
          card.rel = 'noopener noreferrer';
          const img = el('img', 'w-9 h-9 rounded border border-neutral-20');
          img.src = c.avatar_url;
          img.alt = c.login;
          const info = el('div', '');
          info.appendChild(el('div', 'font-label text-xs font-bold', '@' + c.login));
          info.appendChild(el('div', 'font-label text-[11px] text-light-secondary dark:text-dark-secondary', c.contributions + ' commits'));
          card.append(img, info);
          grid.appendChild(card);
        });
      }

      if (userRes.ok) {
        const u = await userRes.json();
        if (u.name) document.getElementById('creator-name').textContent = u.name;
        if (u.bio) document.getElementById('creator-bio').textContent = u.bio;
        if (u.avatar_url) document.getElementById('creator-avatar').src = u.avatar_url;
      }

      const now = new Date();
      if (syncLabel) {
        syncLabel.textContent = 'Sync ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      }
    } catch {
      if (syncLabel) syncLabel.textContent = 'Modo Offline';
    } finally {
      if (syncIcon) syncIcon.classList.remove('is-spinning');
    }
  }

  document.getElementById('refresh-gh-btn')?.addEventListener('click', syncGitHub);
  void syncGitHub();
})();
