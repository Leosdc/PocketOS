#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PocketOS 1.0 — Interactive TUI Disk Installer (PT-BR / EN-US)
# Uses whiptail (Newt) with PocketOS theme, disk picker, masked password,
# confirmation dialog, and live progress gauge (GPT UEFI + Legacy BIOS).
# ==============================================================================

if [[ $EUID -ne 0 ]]; then
  echo "Execute como root / Please run as root: sudo pocketos-install"
  exit 1
fi

export NEWT_COLORS='
root=white,black
window=white,black
border=red,black
shadow=black,black
title=brightred,black
button=white,red
actbutton=black,white
compactbutton=white,black
listbox=white,black
actlistbox=black,red
entry=white,blue
textbox=white,black
'

TITLE="PocketOS 1.0 — Installer / Instalador"

# 1. Language picker
LOCALE=$(whiptail --title "${TITLE}" --nocancel \
  --menu "Selecione o idioma / Select installation language:" 12 60 2 \
  "pt-BR" "Portugues (Brasil)" \
  "en-US" "English (US)" \
  3>&1 1>&2 2>&3)

if [[ "${LOCALE}" == "en-US" ]]; then
  T_DISK="Select Target Disk"
  M_DISK="Choose the disk where PocketOS 1.0 will be installed:"
  M_NODISK="No available disks found!"
  T_HOST="System Hostname"
  M_HOST="Enter the hostname for this computer:"
  T_USER="Create Linux User"
  M_USER="Enter your username:"
  T_PASS="User Password"
  M_PASS="Enter password for user:"
  T_CONFIRM="Confirm Installation"
  M_CONFIRM="WARNING: ALL DATA ON %s WILL BE ERASED!\n\nSummary:\n  Disk:     %s\n  Language: %s\n  Hostname: %s\n  User:     %s\n\nProceed with installation?"
  M_ABORT="Installation cancelled by user."
  T_PROG="Installing PocketOS 1.0"
  S_PART="Partitioning disk (GPT: BIOS Boot + EFI + ext4)..."
  S_FMT="Formatting EFI (FAT32) and Root (ext4)..."
  S_COPY="Copying PocketOS system to disk (this may take a moment)..."
  S_CFG="Configuring user, language and initramfs..."
  S_GRUB="Installing GRUB2 bootloader (UEFI + Legacy BIOS)..."
  S_DONE="Finalizing installation..."
  T_FINISH="Installation Complete!"
  M_FINISH="PocketOS 1.0 has been installed successfully!\n\nRemove the ISO/USB and reboot now?"
else
  T_DISK="Selecionar Disco de Destino"
  M_DISK="Escolha o disco onde o PocketOS 1.0 sera instalado:"
  M_NODISK="Nenhum disco disponivel foi encontrado!"
  T_HOST="Hostname do Sistema"
  M_HOST="Informe o nome (hostname) deste computador:"
  T_USER="Criar Usuario Linux"
  M_USER="Informe o nome do usuario:"
  T_PASS="Senha do Usuario"
  M_PASS="Digite a senha para o usuario:"
  T_CONFIRM="Confirmar Instalacao"
  M_CONFIRM="AVISO: TODOS OS DADOS EM %s SERAO APAGADOS!\n\nResumo:\n  Disco:    %s\n  Idioma:   %s\n  Hostname: %s\n  Usuario:  %s\n\nDeseja iniciar a instalacao?"
  M_ABORT="Instalacao cancelada pelo usuario."
  T_PROG="Instalando PocketOS 1.0"
  S_PART="Particionando disco (GPT: BIOS Boot + EFI + ext4)..."
  S_FMT="Formatando particoes EFI (FAT32) e Raiz (ext4)..."
  S_COPY="Copiando sistema PocketOS para o disco (aguarde)..."
  S_CFG="Configurando usuario, idioma e initramfs..."
  S_GRUB="Instalando bootloader GRUB2 (UEFI + Legacy BIOS)..."
  S_DONE="Finalizando instalacao..."
  T_FINISH="Instalacao Concluida!"
  M_FINISH="PocketOS 1.0 foi instalado com sucesso no disco!\n\nRemova a ISO/USB e deseja reiniciar agora?"
fi

# 2. Build interactive disk menu from lsblk
DISK_ITEMS=()
while read -r name size model; do
  [[ -z "${name}" ]] && continue
  DISK_ITEMS+=("/dev/${name}" "${size} ${model:-Disk}")
done < <(lsblk -dn -o NAME,SIZE,MODEL | grep -Ev '^(loop|sr|ram|zram)')

if [[ ${#DISK_ITEMS[@]} -eq 0 ]]; then
  whiptail --title "${TITLE}" --msgbox "${M_NODISK}" 8 52
  exit 1
fi

TARGET_DISK=$(whiptail --title "${T_DISK}" --menu "${M_DISK}" 15 64 6 "${DISK_ITEMS[@]}" 3>&1 1>&2 2>&3) || {
  echo "${M_ABORT}"
  exit 0
}

# 3. Hostname, Username & Password
NEW_HOST=$(whiptail --title "${T_HOST}" --inputbox "${M_HOST}" 10 56 "pocketos" 3>&1 1>&2 2>&3) || exit 0
NEW_HOST="${NEW_HOST:-pocketos}"

NEW_USER=$(whiptail --title "${T_USER}" --inputbox "${M_USER}" 10 56 "pocket" 3>&1 1>&2 2>&3) || exit 0
NEW_USER="${NEW_USER:-pocket}"

NEW_PASS=$(whiptail --title "${T_PASS}" --passwordbox "${M_PASS} (${NEW_USER})" 10 56 3>&1 1>&2 2>&3) || exit 0
NEW_PASS="${NEW_PASS:-pocket}"

# 4. Confirmation dialog (defaults to NO for safety)
CONFIRM_TEXT=$(printf "${M_CONFIRM}" "${TARGET_DISK}" "${TARGET_DISK}" "${LOCALE}" "${NEW_HOST}" "${NEW_USER}")
if ! whiptail --title "${T_CONFIRM}" --defaultno --yesno "${CONFIRM_TEXT}" 15 64; then
  echo "${M_ABORT}"
  exit 0
fi

PART_PREFIX="${TARGET_DISK}"
if [[ "${TARGET_DISK}" =~ [0-9]$ ]]; then
  PART_PREFIX="${TARGET_DISK}p"
fi

MOUNT_DIR="/mnt/pocketos-install"
LOG_FILE="/tmp/pocketos-install.log"
: > "${LOG_FILE}"

# 5. Execute installation with live TUI progress bar
{
  echo "XXX"
  echo "10"
  echo "${S_PART}"
  echo "XXX"
  wipefs -af "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1
  sgdisk --zap-all "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1
  sgdisk -n 1:0:+2M -t 1:ef02 -c 1:"BIOS-Boot" "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1
  sgdisk -n 2:0:+256M -t 2:ef00 -c 2:"EFI-System" "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1
  sgdisk -n 3:0:0 -t 3:8300 -c 3:"PocketOS-Root" "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1
  partprobe "${TARGET_DISK}" >>"${LOG_FILE}" 2>&1 || true
  sleep 2

  echo "XXX"
  echo "25"
  echo "${S_FMT}"
  echo "XXX"
  mkfs.fat -F32 "${PART_PREFIX}2" >>"${LOG_FILE}" 2>&1
  mkfs.ext4 -F -L POCKETOS "${PART_PREFIX}3" >>"${LOG_FILE}" 2>&1

  mkdir -p "${MOUNT_DIR}"
  mount "${PART_PREFIX}3" "${MOUNT_DIR}"
  mkdir -p "${MOUNT_DIR}/boot/efi"
  mount "${PART_PREFIX}2" "${MOUNT_DIR}/boot/efi"

  echo "XXX"
  echo "45"
  echo "${S_COPY}"
  echo "XXX"
  rsync -aAXx \
    --exclude={"/dev/*","/proc/*","/sys/*","/tmp/*","/run/*","/mnt/*","/media/*","/cdrom/*","/lost+found","/lib/live/*","/usr/lib/live/*"} \
    / "${MOUNT_DIR}/" >>"${LOG_FILE}" 2>&1

  echo "XXX"
  echo "75"
  echo "${S_CFG}"
  echo "XXX"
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

  echo "XXX"
  echo "88"
  echo "${S_GRUB}"
  echo "XXX"
  chroot "${MOUNT_DIR}" /bin/bash -c "
    set -e
    if ! id -u '${NEW_USER}' >/dev/null 2>&1; then
      useradd -m -s /bin/bash -G sudo,input,video '${NEW_USER}'
    else
      usermod -aG sudo,input,video '${NEW_USER}'
    fi
    echo '${NEW_USER}:${NEW_PASS}' | chpasswd
    echo '${NEW_USER} ALL=(ALL) NOPASSWD:ALL' > '/etc/sudoers.d/${NEW_USER}'

    mkdir -p /etc/systemd/system/getty@tty1.service.d
    printf '[Service]\nExecStart=\nExecStart=-/sbin/agetty --autologin %s --noclear %%I \$TERM\n' '${NEW_USER}' > /etc/systemd/system/getty@tty1.service.d/override.conf
    if ! grep -q 'pocketos-launch' '/home/${NEW_USER}/.bash_profile' 2>/dev/null; then
      printf '\nif [[ \"\$(tty)\" == \"/dev/tty1\" ]]; then\n  exec /usr/local/bin/pocketos-launch\nfi\n' >> '/home/${NEW_USER}/.bash_profile'
    fi
    chown '${NEW_USER}:${NEW_USER}' '/home/${NEW_USER}/.bash_profile'

    rm -f /etc/initramfs-tools/conf.d/live* || true
    update-initramfs -u -k all
    grub-install --target=i386-pc --recheck '${TARGET_DISK}' || true
    grub-install --target=x86_64-efi --efi-directory=/boot/efi --bootloader-id=PocketOS --removable --recheck || true
    update-grub
  " >>"${LOG_FILE}" 2>&1

  echo "XXX"
  echo "98"
  echo "${S_DONE}"
  echo "XXX"
  for fs in run sys proc dev/pts dev; do
    umount -lf "${MOUNT_DIR}/${fs}" || true
  done
  umount -lf "${MOUNT_DIR}/boot/efi" || true
  umount -lf "${MOUNT_DIR}" || true

  echo "100"
} | whiptail --title "${T_PROG}" --gauge "${S_PART}" 8 68 0

# 6. Reboot prompt
if whiptail --title "${T_FINISH}" --yesno "${M_FINISH}" 11 60; then
  reboot
fi
