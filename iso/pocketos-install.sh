#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PocketOS 1.0 — Bilingual Disk Installer (Portugues Brasil / English US)
# Installs PocketOS (Debian 12 + Node 22 + Chromium + PocketOS) to a local disk
# Supports hybrid UEFI + Legacy BIOS via GPT + GRUB2.
# ==============================================================================

if [[ $EUID -ne 0 ]]; then
  echo "Execute como root / Please run as root: sudo pocketos-install"
  exit 1
fi

clear
echo "============================================================"
echo "          PocketOS 1.0 — Disk Installer / Instalador        "
echo "============================================================"
echo "  1) Portugues (Brasil)"
echo "  2) English (US)"
echo "------------------------------------------------------------"
read -rp "Escolha / Choose [1-2]: " LANG_CHOICE

if [[ "${LANG_CHOICE}" == "2" ]]; then
  LOCALE="en-US"
  MSG_DISKS="Available disks:"
  MSG_SELECT_DISK="Target disk (e.g. /dev/sda or /dev/nvme0n1): "
  MSG_WARN="WARNING: ALL DATA ON %s WILL BE PERMANENTLY ERASED!"
  MSG_CONFIRM="Type YES to confirm erasing the disk: "
  MSG_HOST="System hostname [pocketos]: "
  MSG_USER="Linux username [pocket]: "
  MSG_PASS="Password for user: "
  MSG_PART="Partitioning disk (GPT: BIOS Boot + EFI + ext4)..."
  MSG_COPY="Copying PocketOS system to disk..."
  MSG_GRUB="Installing GRUB2 bootloader (UEFI + BIOS)..."
  MSG_DONE="Installation complete! Remove the ISO/USB and reboot."
else
  LOCALE="pt-BR"
  MSG_DISKS="Discos disponiveis:"
  MSG_SELECT_DISK="Disco de destino (ex.: /dev/sda ou /dev/nvme0n1): "
  MSG_WARN="AVISO: TODOS OS DADOS EM %s SERAO APAGADOS PERMANENTEMENTE!"
  MSG_CONFIRM="Digite SIM para confirmar a formatacao do disco: "
  MSG_HOST="Hostname do sistema [pocketos]: "
  MSG_USER="Usuario Linux [pocket]: "
  MSG_PASS="Senha do usuario: "
  MSG_PART="Particionando disco (GPT: BIOS Boot + EFI + ext4)..."
  MSG_COPY="Copiando sistema PocketOS para o disco..."
  MSG_GRUB="Instalando bootloader GRUB2 (UEFI + BIOS)..."
  MSG_DONE="Instalacao concluida! Remova a ISO/USB e reinicie o PC."
fi

echo ""
echo "${MSG_DISKS}"
lsblk -d -o NAME,SIZE,MODEL,TRAN | grep -v "loop\|sr0"
echo ""
read -rp "${MSG_SELECT_DISK}" TARGET_DISK

if [[ ! -b "${TARGET_DISK}" ]]; then
  echo "Invalid block device: ${TARGET_DISK}"
  exit 1
fi

printf "\n${MSG_WARN}\n" "${TARGET_DISK}"
read -rp "${MSG_CONFIRM}" CONFIRM
if [[ "${CONFIRM}" != "SIM" && "${CONFIRM}" != "YES" ]]; then
  echo "Aborted / Cancelado."
  exit 0
fi

read -rp "${MSG_HOST}" NEW_HOST
NEW_HOST="${NEW_HOST:-pocketos}"

read -rp "${MSG_USER}" NEW_USER
NEW_USER="${NEW_USER:-pocket}"

read -rsp "${MSG_PASS}" NEW_PASS
echo ""

# Determine partition suffix (nvme0n1p1 vs sda1)
PART_PREFIX="${TARGET_DISK}"
if [[ "${TARGET_DISK}" =~ [0-9]$ ]]; then
  PART_PREFIX="${TARGET_DISK}p"
fi

echo "${MSG_PART}"
wipefs -af "${TARGET_DISK}"
sgdisk --zap-all "${TARGET_DISK}"
sgdisk -n 1:0:+2M -t 1:ef02 -c 1:"BIOS-Boot" "${TARGET_DISK}"
sgdisk -n 2:0:+256M -t 2:ef00 -c 2:"EFI-System" "${TARGET_DISK}"
sgdisk -n 3:0:0 -t 3:8300 -c 3:"PocketOS-Root" "${TARGET_DISK}"
partprobe "${TARGET_DISK}"
sleep 2

mkfs.fat -F32 "${PART_PREFIX}2"
mkfs.ext4 -F -L POCKETOS "${PART_PREFIX}3"

MOUNT_DIR="/mnt/pocketos-install"
mkdir -p "${MOUNT_DIR}"
mount "${PART_PREFIX}3" "${MOUNT_DIR}"
mkdir -p "${MOUNT_DIR}/boot/efi"
mount "${PART_PREFIX}2" "${MOUNT_DIR}/boot/efi"

echo "${MSG_COPY}"
rsync -aAX --info=progress2 \
  --exclude={"/dev/*","/proc/*","/sys/*","/tmp/*","/run/*","/mnt/*","/media/*","/lost+found","/lib/live/*"} \
  / "${MOUNT_DIR}/"

# Generate fstab
ROOT_UUID=$(blkid -s UUID -o value "${PART_PREFIX}3")
EFI_UUID=$(blkid -s UUID -o value "${PART_PREFIX}2")
cat > "${MOUNT_DIR}/etc/fstab" <<EOF
UUID=${ROOT_UUID} / ext4 errors=remount-ro 0 1
UUID=${EFI_UUID} /boot/efi vfat umask=0077 0 1
EOF

echo "${NEW_HOST}" > "${MOUNT_DIR}/etc/hostname"
echo "POCKETOS_LANG=${LOCALE}" > "${MOUNT_DIR}/etc/default/pocketos"

for fs in dev dev/pts proc sys run; do
  mount --bind "/${fs}" "${MOUNT_DIR}/${fs}"
done

echo "${MSG_GRUB}"
chroot "${MOUNT_DIR}" /bin/bash -c "
  set -e
  if ! id -u '${NEW_USER}' >/dev/null 2>&1; then
    useradd -m -s /bin/bash -G sudo,input,video '${NEW_USER}'
  else
    usermod -aG sudo,input,video '${NEW_USER}'
  fi
  echo '${NEW_USER}:${NEW_PASS}' | chpasswd
  echo '${NEW_USER} ALL=(ALL) NOPASSWD:ALL' > '/etc/sudoers.d/${NEW_USER}'

  # Configure tty1 autologin and launcher for the installed user
  mkdir -p /etc/systemd/system/getty@tty1.service.d
  printf '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin %s --noclear %%I \$TERM\n' '${NEW_USER}' > /etc/systemd/system/getty@tty1.service.d/override.conf
  if ! grep -q 'pocketos-launch' '/home/${NEW_USER}/.bash_profile' 2>/dev/null; then
    printf '\nif [[ \"\$(tty)\" == \"/dev/tty1\" ]]; then\n  exec /usr/local/bin/pocketos-launch\nfi\n' >> '/home/${NEW_USER}/.bash_profile'
  fi
  chown '${NEW_USER}:${NEW_USER}' '/home/${NEW_USER}/.bash_profile'

  # Remove live-boot hooks so installed disk boots directly as standard Debian
  rm -f /etc/initramfs-tools/conf.d/live* || true
  update-initramfs -u -k all
  grub-install --target=i386-pc --recheck '${TARGET_DISK}' || true
  grub-install --target=x86_64-efi --efi-directory=/boot/efi --bootloader-id=PocketOS --removable --recheck || true
  update-grub
"

for fs in run sys proc dev/pts dev; do
  umount -lf "${MOUNT_DIR}/${fs}" || true
done
umount -lf "${MOUNT_DIR}/boot/efi" || true
umount -lf "${MOUNT_DIR}" || true

echo ""
echo "============================================================"
echo " ${MSG_DONE}"
echo "============================================================"
