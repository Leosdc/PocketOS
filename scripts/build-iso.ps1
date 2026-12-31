#Requires -Version 5.1
<#
.SYNOPSIS
    Compila o PocketOS e gera a imagem bootavel hibrida (UEFI + Legacy BIOS)
    dist-iso\PocketOS-1.0-amd64.iso usando Docker (Debian 12 + Node 22 + Chromium).
#>
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Push-Location $RootDir

try {
    Write-Host "[1/3] Compilando TypeScript do PocketOS..." -ForegroundColor Cyan
    npm run build

    Write-Host "[2/3] Verificando Docker Desktop..." -ForegroundColor Cyan
    docker info | Out-Null

    Write-Host "[3/3] Construindo PocketOS-1.0-amd64.iso (UEFI + BIOS, PT-BR & EN-US)..." -ForegroundColor Cyan
    docker build -t pocketos-iso-builder -f iso/Dockerfile .
    docker run --rm --privileged -v "${RootDir}:/workspace" pocketos-iso-builder

    $IsoFile = Join-Path $RootDir "dist-iso\PocketOS-1.0-amd64.iso"
    if (Test-Path $IsoFile) {
        $SizeMB = [Math]::Round((Get-Item $IsoFile).Length / 1MB, 1)
        Write-Host ""
        Write-Host "SUCESSO! ISO gerada em: $IsoFile ($SizeMB MB)" -ForegroundColor Green
        Write-Host "Grave em um pendrive com Rufus/Ventoy ou teste no VirtualBox/VMware/QEMU!" -ForegroundColor Yellow
    }
} finally {
    Pop-Location
}
