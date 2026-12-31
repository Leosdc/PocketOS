import { LocaleId } from "../i18n/i18n.js";
import { ThemeId } from "../themes/themes.js";

export interface BootConfig {
  ramMB: number;
  cpuCores: number;
  hostname: string;
  username: string;
  themeId: ThemeId;
  locale?: LocaleId;
}

export type VfsNodeType = "file" | "dir";

export interface VfsNode {
  name: string;
  type: VfsNodeType;
  mode: string;
  owner: string;
  createdAt: number;
  updatedAt: number;
  content?: string;
  children?: Record<string, VfsNode>;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  command: string;
  user: string;
  ramMB: number;
  cpuPct: number;
  state: "R" | "S" | "Z";
  startedAt: number;
  protected?: boolean;
}

export interface AptPackage {
  name: string;
  version: string;
  sizeKB: number;
  description: string;
  installed: boolean;
}

export interface KernelStats {
  ramTotalMB: number;
  ramUsedMB: number;
  ramFreeMB: number;
  cpuCores: number;
  coreLoads: number[];
  avgCpuPct: number;
  uptimeSeconds: number;
  processCount: number;
}
