import fs from "node:fs";

export type LocaleId = "pt-BR" | "en-US";

export const LOCALE_LIST: { id: LocaleId; label: string }[] = [
  { id: "pt-BR", label: "Portugues (Brasil)" },
  { id: "en-US", label: "English (US)" },
];

export interface LocaleStrings {
  biosTitle: string;
  biosSubtitle: string;
  biosLang: string;
  biosRam: string;
  biosCpu: string;
  biosTheme: string;
  biosHost: string;
  biosUser: string;
  biosBootBtn: string;
  biosFooter: string;
  booting: string;
  menuSsh: string;
  menuSftp: string;
  menuFiles: string;
  menuTerminal: string;
  menuBrowser: string;
  menuStore: string;
  menuSysMon: string;
  menuSettings: string;
  menuReboot: string;
  menuShutdown: string;
  iconSsh: string;
  iconSftp: string;
  iconFiles: string;
  iconTerminal: string;
  iconBrowser: string;
  iconStore: string;
  iconSysMon: string;
  iconSettings: string;
  settingsTitle: string;
  settingsHw: string;
  settingsLang: string;
  settingsThemes: string;
  settingsRebootBtn: string;
  settingsResetBtn: string;
  settingsTip: string;
  toastReady: string;
}

const DICTIONARIES: Record<LocaleId, LocaleStrings> = {
  "pt-BR": {
    biosTitle: "POCKETOS UEFI / BIOS SETUP  v1.0  (Debian 12)",
    biosSubtitle: "Configure idioma, hardware virtual e tema com Mouse ou Teclado",
    biosLang: "Idioma / Language",
    biosRam: "Memoria RAM Alocada",
    biosCpu: "Nucleos de CPU (vCPU)",
    biosTheme: "Tema Visual (Ao Vivo)",
    biosHost: "Hostname do Sistema",
    biosUser: "Usuario Linux",
    biosBootBtn: "  >  INICIAR POCKETOS (BOOT)  ",
    biosFooter: "Mouse: clique em [-]/[+] ou BOOT  |  Teclado: ↑↓←→, Enter, Esc=Sair",
    booting: "Iniciando",
    menuSsh: "⇄ SSH Conector (Remoto)",
    menuSftp: "⇅ SFTP (Local ⇄ Remoto)",
    menuFiles: "▤ Arquivos (Files)",
    menuTerminal: ">_ Terminal (Ctrl+Alt+T)",
    menuBrowser: "◎ PocketBrave (Web)",
    menuStore: "⊞ PocketStore (APT)",
    menuSysMon: "▁▃ Monitor de Sistema",
    menuSettings: "❖ Configuracoes / Idioma",
    menuReboot: "↺ Reiniciar para BIOS",
    menuShutdown: "⊗ Desligar PocketOS",
    iconSsh: "SSH Remoto",
    iconSftp: "SFTP",
    iconFiles: "Arquivos",
    iconTerminal: "Terminal",
    iconBrowser: "PocketBrave",
    iconStore: "PocketStore",
    iconSysMon: "SysMon",
    iconSettings: "Config",
    settingsTitle: "Configuracoes do PocketOS",
    settingsHw: "Hardware Virtual Alocado:",
    settingsLang: "Idioma / Language:",
    settingsThemes: "Temas Disponiveis (TrueColor 24-bit):",
    settingsRebootBtn: "[Reiniciar BIOS]",
    settingsResetBtn: "[Resetar Disco VFS]",
    settingsTip: "Clique em um tema ou idioma para aplicar ao vivo",
    toastReady: "Atalhos: Ctrl+Alt+T ou Alt+T = Terminal | Duplo clique nos icones",
  },
  "en-US": {
    biosTitle: "POCKETOS UEFI / BIOS SETUP  v1.0  (Debian 12)",
    biosSubtitle: "Configure language, virtual hardware and theme with Mouse or Keyboard",
    biosLang: "Language / Idioma",
    biosRam: "Allocated RAM Memory",
    biosCpu: "CPU Cores (vCPU)",
    biosTheme: "Visual Theme (Live)",
    biosHost: "System Hostname",
    biosUser: "Linux Username",
    biosBootBtn: "  >  BOOT POCKETOS  ",
    biosFooter: "Mouse: click [-]/[+] or BOOT  |  Keys: ↑↓←→, Enter, Esc=Exit",
    booting: "Booting",
    menuSsh: "⇄ SSH Connector (Remote)",
    menuSftp: "⇅ SFTP (Local ⇄ Remote)",
    menuFiles: "▤ Files Manager",
    menuTerminal: ">_ Terminal (Ctrl+Alt+T)",
    menuBrowser: "◎ PocketBrave (Web)",
    menuStore: "⊞ PocketStore (APT)",
    menuSysMon: "▁▃ System Monitor",
    menuSettings: "❖ Settings / Language",
    menuReboot: "↺ Reboot to BIOS",
    menuShutdown: "⊗ Shutdown PocketOS",
    iconSsh: "SSH Remote",
    iconSftp: "SFTP",
    iconFiles: "Files",
    iconTerminal: "Terminal",
    iconBrowser: "PocketBrave",
    iconStore: "PocketStore",
    iconSysMon: "SysMon",
    iconSettings: "Settings",
    settingsTitle: "PocketOS Settings",
    settingsHw: "Allocated Virtual Hardware:",
    settingsLang: "Language / Idioma:",
    settingsThemes: "Available Themes (24-bit TrueColor):",
    settingsRebootBtn: "[Reboot to BIOS]",
    settingsResetBtn: "[Reset VFS Disk]",
    settingsTip: "Click any theme or language to apply live",
    toastReady: "Shortcuts: Ctrl+Alt+T or Alt+T = Terminal | Double-click desktop icons",
  },
};

export function detectInitialLocale(): LocaleId {
  const envLang = (process.env.POCKETOS_LANG || process.env.LANG || "").toLowerCase();
  if (envLang.startsWith("en")) return "en-US";
  if (envLang.startsWith("pt")) return "pt-BR";

  // When booted from PocketOS ISO, GRUB passes pocketos.lang=en-US or pt-BR via /proc/cmdline
  try {
    if (process.platform === "linux" && fs.existsSync("/proc/cmdline")) {
      const cmdline = fs.readFileSync("/proc/cmdline", "utf8");
      const m = cmdline.match(/pocketos\.lang=(pt-BR|en-US)/i);
      if (m?.[1]) return m[1].toLowerCase() === "en-us" ? "en-US" : "pt-BR";
    }
  } catch {
    // Ignore /proc/cmdline read errors
  }

  return "pt-BR";
}

export function t(locale: LocaleId | undefined): LocaleStrings {
  return DICTIONARIES[locale ?? "pt-BR"] ?? DICTIONARIES["pt-BR"];
}
