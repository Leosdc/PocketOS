#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PocketOS 1.0 — Debian 12 Bootable Hybrid ISO Builder (UEFI + Legacy BIOS)
# Produces: dist-iso/PocketOS-1.0-amd64.iso
# ==============================================================================

WORK_DIR="/tmp/pocketos-iso-build"
CHROOT_DIR="${WORK_DIR}/chroot"
IMAGE_DIR="${WORK_DIR}/image"
OUT_DIR="/workspace/dist-iso"
ISO_NAME="PocketOS-1.0-amd64.iso"

mkdir -p "${CHROOT_DIR}" "${IMAGE_DIR}/live" "${IMAGE_DIR}/boot/grub" "${OUT_DIR}"

echo "[1/6] Bootstrapping Debian 12 (Bookworm) minimal rootfs..."
debootstrap --arch=amd64 --variant=minbase bookworm "${CHROOT_DIR}" http://deb.debian.org/debian

echo "[2/6] Configuring packages (Kernel, systemd, NetworkManager, SSH, Chromium, Node 22)..."
mount --bind /dev "${CHROOT_DIR}/dev"
mount --bind /dev/pts "${CHROOT_DIR}/dev/pts"
mount -t proc proc "${CHROOT_DIR}/proc"
mount -t sysfs sysfs "${CHROOT_DIR}/sys"

cleanup_mounts() {
  umount -lf "${CHROOT_DIR}/sys" 2>/dev/null || true
  umount -lf "${CHROOT_DIR}/proc" 2>/dev/null || true
  umount -lf "${CHROOT_DIR}/dev/pts" 2>/dev/null || true
  umount -lf "${CHROOT_DIR}/dev" 2>/dev/null || true
}
trap cleanup_mounts EXIT

cat > "${CHROOT_DIR}/etc/apt/sources.list" <<EOF
deb http://deb.debian.org/debian bookworm main contrib non-free-firmware
deb http://security.debian.org/debian-security bookworm-security main contrib non-free-firmware
EOF

chroot "${CHROOT_DIR}" /bin/bash -c "
  set -e
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends \
    linux-image-amd64 \
    live-boot \
    systemd-sysv \
    network-manager \
    wpasupplicant \
    openssh-client \
    openssh-server \
    sudo \
    ca-certificates \
    curl \
    gnupg \
    chromium \
    xserver-xorg-core \
    xserver-xorg-input-libinput \
    xserver-xorg-video-fbdev \
    xserver-xorg-video-vesa \
    xinit \
    xterm \
    fonts-dejavu-core \
    whiptail \
    kbd \
    locales \
    gdisk \
    dosfstools \
    e2fsprogs \
    rsync \
    grub-pc-bin \
    grub-efi-amd64-bin \
    grub2-common \
    parted \
    nano \
    htop

  # Install Node.js 22 LTS from NodeSource
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y --no-install-recommends nodejs

  # Configure PT-BR & EN-US locales
  sed -i 's/# en_US.UTF-8 UTF-8/en_US.UTF-8 UTF-8/' /etc/locale.gen
  sed -i 's/# pt_BR.UTF-8 UTF-8/pt_BR.UTF-8 UTF-8/' /etc/locale.gen
  locale-gen

  # Default live user (with input group for direct /dev/input/mice fallback)
  useradd -m -s /bin/bash -G sudo,input,video pocket
  echo 'pocket:pocket' | chpasswd
  echo 'pocket ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/pocket
  echo 'pocketos' > /etc/hostname

  apt-get clean
  rm -rf /var/lib/apt/lists/*
"

echo "[3/6] Embedding PocketOS application and bilingual disk installer..."
mkdir -p "${CHROOT_DIR}/opt/pocketos"
cp -r /workspace/dist /workspace/package.json /workspace/package-lock.json /workspace/node_modules "${CHROOT_DIR}/opt/pocketos/"
tr -d '\r' < /workspace/iso/pocketos-install.sh > "${CHROOT_DIR}/usr/local/bin/pocketos-install"
chmod +x "${CHROOT_DIR}/usr/local/bin/pocketos-install"

# X11 fullscreen kiosk session for TrueColor 24-bit + SGR Mouse support
cat > "${CHROOT_DIR}/usr/local/bin/pocketos-xsession" <<'EOF'
#!/usr/bin/env bash
export TERM=xterm-256color
export COLORTERM=truecolor
export POCKETOS_NATIVE=1
if [[ -f /etc/default/pocketos ]]; then
  source /etc/default/pocketos
fi
exec xterm -fullscreen -maximized -fa 'DejaVu Sans Mono' -fs 11 \
  -bg '#000000' -fg '#e5e9f0' +sb -bc -xrm 'XTerm*vt100.metaSendsEscape: true' \
  -e /usr/bin/node /opt/pocketos/dist/index.js
EOF
chmod +x "${CHROOT_DIR}/usr/local/bin/pocketos-xsession"

# Launcher wrapper reading kernel cmdline or /etc/default/pocketos
cat > "${CHROOT_DIR}/usr/local/bin/pocketos-launch" <<'EOF'
#!/usr/bin/env bash
export COLORTERM=truecolor
export POCKETOS_NATIVE=1
if [[ -f /etc/default/pocketos ]]; then
  source /etc/default/pocketos
fi
if grep -q "pocketos.install=1" /proc/cmdline; then
  exec sudo /usr/local/bin/pocketos-install
fi
cd /opt/pocketos
# Prefer Xorg + fullscreen xterm (full TrueColor 24-bit + native SGR Mouse)
if command -v startx >/dev/null 2>&1; then
  startx /usr/local/bin/pocketos-xsession -- -nocursor -nolisten tcp && exit 0
fi
# Fallback to bare Linux tty with direct /dev/input/mice driver
exec /usr/bin/node /opt/pocketos/dist/index.js
EOF
chmod +x "${CHROOT_DIR}/usr/local/bin/pocketos-launch"

# Auto-launch PocketOS on tty1
mkdir -p "${CHROOT_DIR}/etc/systemd/system/getty@tty1.service.d"
cat > "${CHROOT_DIR}/etc/systemd/system/getty@tty1.service.d/override.conf" <<EOF
[Service]
ExecStart=
ExecStart=-/sbin/agetty --autologin pocket --noclear %I \$TERM
EOF

cat >> "${CHROOT_DIR}/home/pocket/.bash_profile" <<'EOF'
if [[ "$(tty)" == "/dev/tty1" ]]; then
  exec /usr/local/bin/pocketos-launch
fi
EOF
chown -R 1000:1000 "${CHROOT_DIR}/home/pocket"

echo "[4/6] Packing SquashFS filesystem (including /boot for disk installer)..."
cleanup_mounts
mksquashfs "${CHROOT_DIR}" "${IMAGE_DIR}/live/filesystem.squashfs" -comp xz

cp "${CHROOT_DIR}"/boot/vmlinuz-* "${IMAGE_DIR}/live/vmlinuz"
cp "${CHROOT_DIR}"/boot/initrd.img-* "${IMAGE_DIR}/live/initrd"

echo "[5/6] Generating bilingual GRUB2 boot menu (PT-BR / EN-US / Disk Installer)..."
cat > "${IMAGE_DIR}/boot/grub/grub.cfg" <<'EOF'
set default=0
set timeout=10

menuentry "PocketOS 1.0 Live (Portugues - Brasil)" {
    linux /live/vmlinuz boot=live components quiet splash pocketos.lang=pt-BR
    initrd /live/initrd
}

menuentry "PocketOS 1.0 Live (English - US)" {
    linux /live/vmlinuz boot=live components quiet splash pocketos.lang=en-US
    initrd /live/initrd
}

menuentry "Instalar PocketOS no Disco / Install PocketOS to Disk" {
    linux /live/vmlinuz boot=live components pocketos.install=1
    initrd /live/initrd
}
EOF

echo "[6/6] Building hybrid UEFI + Legacy BIOS ISO (${ISO_NAME})..."
grub-mkrescue -o "${OUT_DIR}/${ISO_NAME}" "${IMAGE_DIR}" -- -volid "POCKETOS_1_0"

echo "============================================================"
echo " ISO GERADA COM SUCESSO / ISO BUILT SUCCESSFULLY:"
echo " ${OUT_DIR}/${ISO_NAME}"
echo "============================================================"
