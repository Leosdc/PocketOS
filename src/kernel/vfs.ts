import fs from "node:fs";
import path from "node:path";
import { VfsNode } from "./types.js";

export function normalizeVfsPath(targetPath: string, cwd = "/"): string {
  const combined = targetPath.startsWith("/") ? targetPath : `${cwd}/${targetPath}`;
  const parts = combined.split("/");
  const stack: string[] = [];

  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return `/${stack.join("/")}`;
}

export function splitParentAndName(absPath: string): { parent: string; name: string } {
  const norm = normalizeVfsPath(absPath);
  if (norm === "/") return { parent: "/", name: "" };
  const idx = norm.lastIndexOf("/");
  const parent = idx <= 0 ? "/" : norm.slice(0, idx);
  const name = norm.slice(idx + 1);
  return { parent, name };
}

function createDirNode(name: string, owner = "root"): VfsNode {
  const now = Date.now();
  return {
    name,
    type: "dir",
    mode: "drwxr-xr-x",
    owner,
    createdAt: now,
    updatedAt: now,
    children: {},
  };
}

function createFileNode(name: string, content: string, owner = "root"): VfsNode {
  const now = Date.now();
  return {
    name,
    type: "file",
    mode: "-rw-r--r--",
    owner,
    createdAt: now,
    updatedAt: now,
    content,
  };
}

export class VirtualFileSystem {
  private root: VfsNode;
  private readonly diskPath: string | null;

  constructor(username: string, hostname: string, diskPath: string | null = null) {
    this.diskPath = diskPath;
    this.root = createDirNode("/", "root");
    if (diskPath && this.loadFromDisk(diskPath)) {
      this.ensureUserHome(username, hostname);
    } else {
      this.seedDefaultTree(username, hostname);
      this.persist();
    }
  }

  public reset(username: string, hostname: string): void {
    this.root = createDirNode("/", "root");
    this.seedDefaultTree(username, hostname);
    this.persist();
  }

  private seedDefaultTree(username: string, hostname: string): void {
    const dirs = [
      "/bin",
      "/etc",
      "/home",
      `/home/${username}`,
      `/home/${username}/Desktop`,
      `/home/${username}/Documents`,
      `/home/${username}/Projects`,
      `/home/${username}/Downloads`,
      "/proc",
      "/tmp",
      "/usr",
      "/usr/bin",
      "/var",
      "/var/log",
    ];
    for (const d of dirs) {
      const owner = d.startsWith(`/home/${username}`) ? username : "root";
      this.mkdir(d, true, owner, false);
    }

    this.writeFile(
      "/etc/os-release",
      [
        'PRETTY_NAME="PocketOS 12 (Debian Bookworm Mini)"',
        'NAME="PocketOS GNU/Linux"',
        'VERSION_ID="12"',
        'VERSION="12 (pocket-bookworm)"',
        "ID=debian",
        "HOME_URL=https://pocketos.local",
      ].join("\n"),
      "root",
      false,
    );
    this.writeFile("/etc/hostname", `${hostname}\n`, "root", false);
    this.writeFile(
      "/etc/motd",
      "Bem-vindo ao PocketOS 12 (Debian Mini Standalone)!\nDigite 'help' para comandos ou 'neofetch' para ver o sistema.\n",
      "root",
      false,
    );
    this.writeFile(
      "/var/log/syslog",
      "[boot] PocketKernel 6.8.0-pocket inicializado com sucesso.\n[vfs] Disco virtual montado em /.\n",
      "root",
      false,
    );

    this.writeFile(
      `/home/${username}/Desktop/welcome.txt`,
      [
        "============================================",
        "       Bem-vindo ao PocketOS (Debian)       ",
        "============================================",
        "",
        "Dicas rapidas:",
        "- Arraste janelas pela barra de titulo com o mouse.",
        "- Clique duas vezes em pastas no Desktop ou em Files.",
        "- Atalho Debian: Ctrl+Alt+T (ou Alt+T / F2) abre o Terminal.",
        "- No Terminal, experimente: neofetch, ls, free, ps, apt list.",
        "- Edite qualquer arquivo com 'nano <arquivo>' ou duplo clique!",
      ].join("\n"),
      username,
      false,
    );

    this.writeFile(
      `/home/${username}/Documents/notes.md`,
      "# Minhas Notas no PocketOS\n\n- Sistema rodando 100% no terminal!\n- Mouse interativo + janelas + shell Debian.\n",
      username,
      false,
    );

    this.writeFile(
      `/home/${username}/Projects/hello.sh`,
      "#!/bin/bash\necho \"Ola do PocketOS!\"\nuname -a\n",
      username,
      false,
    );
  }

  private ensureUserHome(username: string, hostname: string): void {
    const home = `/home/${username}`;
    if (!this.exists(home)) {
      this.mkdir(`${home}/Desktop`, true, username, false);
      this.mkdir(`${home}/Documents`, true, username, false);
      this.mkdir(`${home}/Projects`, true, username, false);
      this.mkdir(`${home}/Downloads`, true, username, false);
    }
    this.writeFile("/etc/hostname", `${hostname}\n`, "root", false);
  }

  public getNode(targetPath: string, cwd = "/"): VfsNode | null {
    const abs = normalizeVfsPath(targetPath, cwd);
    if (abs === "/") return this.root;
    const parts = abs.slice(1).split("/");
    let curr: VfsNode = this.root;
    for (const part of parts) {
      if (curr.type !== "dir" || !curr.children || !curr.children[part]) {
        return null;
      }
      curr = curr.children[part]!;
    }
    return curr;
  }

  public exists(targetPath: string, cwd = "/"): boolean {
    return this.getNode(targetPath, cwd) !== null;
  }

  public listDir(targetPath: string, cwd = "/"): VfsNode[] {
    const node = this.getNode(targetPath, cwd);
    if (!node) throw new Error(`Diretorio nao encontrado: ${targetPath}`);
    if (node.type !== "dir" || !node.children) {
      throw new Error(`Nao e um diretorio: ${targetPath}`);
    }
    return Object.values(node.children).sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  public mkdir(targetPath: string, recursive = false, owner = "pocket", save = true): void {
    const abs = normalizeVfsPath(targetPath);
    if (abs === "/") return;
    const parts = abs.slice(1).split("/");
    let curr = this.root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const isLast = i === parts.length - 1;
      if (curr.type !== "dir" || !curr.children) {
        throw new Error(`Caminho invalido: ${abs}`);
      }
      const existing = curr.children[part];
      if (!existing) {
        if (!isLast && !recursive) {
          throw new Error(`Diretorio pai nao existe: ${abs}`);
        }
        const dir = createDirNode(part, owner);
        curr.children[part] = dir;
        curr.updatedAt = Date.now();
        curr = dir;
      } else {
        if (existing.type !== "dir") {
          throw new Error(`Arquivo ja existe com esse nome: ${part}`);
        }
        if (isLast && !recursive) {
          throw new Error(`Diretorio ja existe: ${abs}`);
        }
        curr = existing;
      }
    }
    if (save) this.persist();
  }

  public readFile(targetPath: string, cwd = "/"): string {
    const node = this.getNode(targetPath, cwd);
    if (!node) throw new Error(`Arquivo nao encontrado: ${targetPath}`);
    if (node.type !== "file") throw new Error(`E um diretorio: ${targetPath}`);
    return node.content ?? "";
  }

  public writeFile(targetPath: string, content: string, owner = "pocket", save = true): void {
    const abs = normalizeVfsPath(targetPath);
    const { parent, name } = splitParentAndName(abs);
    if (!name) throw new Error("Nome de arquivo invalido.");
    const parentNode = this.getNode(parent);
    if (!parentNode || parentNode.type !== "dir" || !parentNode.children) {
      throw new Error(`Diretorio pai nao encontrado: ${parent}`);
    }
    const existing = parentNode.children[name];
    if (existing && existing.type === "dir") {
      throw new Error(`Nao e possivel sobrescrever diretorio: ${abs}`);
    }
    if (existing) {
      existing.content = content;
      existing.updatedAt = Date.now();
    } else {
      parentNode.children[name] = createFileNode(name, content, owner);
    }
    parentNode.updatedAt = Date.now();
    if (save) this.persist();
  }

  public appendFile(targetPath: string, content: string, owner = "pocket"): void {
    const existing = this.exists(targetPath) ? this.readFile(targetPath) : "";
    this.writeFile(targetPath, existing + content, owner, true);
  }

  public remove(targetPath: string, recursive = false): void {
    const abs = normalizeVfsPath(targetPath);
    if (abs === "/") throw new Error("Operacao bloqueada: nao e possivel remover /.");
    const { parent, name } = splitParentAndName(abs);
    const parentNode = this.getNode(parent);
    if (!parentNode || parentNode.type !== "dir" || !parentNode.children || !parentNode.children[name]) {
      throw new Error(`Arquivo ou diretorio nao encontrado: ${targetPath}`);
    }
    const target = parentNode.children[name]!;
    if (target.type === "dir" && !recursive && target.children && Object.keys(target.children).length > 0) {
      throw new Error(`Diretorio nao esta vazio (use -r): ${targetPath}`);
    }
    delete parentNode.children[name];
    parentNode.updatedAt = Date.now();
    this.persist();
  }

  public copy(srcPath: string, destPath: string, owner = "pocket"): void {
    const srcNode = this.getNode(srcPath);
    if (!srcNode) throw new Error(`Origem nao encontrada: ${srcPath}`);
    const destNode = this.getNode(destPath);
    const finalDest = destNode && destNode.type === "dir"
      ? normalizeVfsPath(`${destPath}/${srcNode.name}`)
      : normalizeVfsPath(destPath);

    const { parent, name } = splitParentAndName(finalDest);
    const parentNode = this.getNode(parent);
    if (!parentNode || parentNode.type !== "dir" || !parentNode.children) {
      throw new Error(`Destino invalido: ${destPath}`);
    }
    const cloned = structuredClone(srcNode);
    cloned.name = name;
    cloned.owner = owner;
    cloned.updatedAt = Date.now();
    parentNode.children[name] = cloned;
    this.persist();
  }

  public move(srcPath: string, destPath: string, owner = "pocket"): void {
    this.copy(srcPath, destPath, owner);
    this.remove(srcPath, true);
  }

  public find(startPath: string, query: string): string[] {
    const abs = normalizeVfsPath(startPath);
    const startNode = this.getNode(abs);
    if (!startNode) return [];
    const results: string[] = [];
    const lower = query.toLowerCase();

    const walk = (node: VfsNode, currentPath: string): void => {
      if (node.name.toLowerCase().includes(lower)) {
        results.push(currentPath);
      }
      if (node.type === "dir" && node.children) {
        for (const child of Object.values(node.children)) {
          const childPath = currentPath === "/" ? `/${child.name}` : `${currentPath}/${child.name}`;
          walk(child, childPath);
        }
      }
    };

    walk(startNode, abs);
    return results;
  }

  public persist(): void {
    if (!this.diskPath) return;
    try {
      fs.mkdirSync(path.dirname(this.diskPath), { recursive: true });
      fs.writeFileSync(this.diskPath, JSON.stringify(this.root, null, 2), "utf8");
    } catch {
      // Fail-safe: keep operating in memory if host disk write is unavailable
    }
  }

  private loadFromDisk(diskPath: string): boolean {
    try {
      if (!fs.existsSync(diskPath)) return false;
      const raw = fs.readFileSync(diskPath, "utf8");
      const parsed = JSON.parse(raw) as VfsNode;
      if (parsed && parsed.type === "dir" && parsed.children) {
        this.root = parsed;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}
