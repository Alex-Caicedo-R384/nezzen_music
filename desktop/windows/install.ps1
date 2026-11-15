# Instalación por usuario desde Windows PowerShell 5.1 o PowerShell 7.
# No requiere administrador. No cambia políticas de ejecución ni instala herramientas globales.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime = Join-Path $env:LOCALAPPDATA 'NezzenMusicRuntime'
$data = Join-Path $env:LOCALAPPDATA 'NezzenMusicV2'
$python = Join-Path $runtime 'Scripts\python.exe'
$pythonw = Join-Path $runtime 'Scripts\pythonw.exe'

$basePython = Get-Command python.exe -ErrorAction SilentlyContinue
if (-not $basePython -and -not (Get-Command py -ErrorAction SilentlyContinue)) { throw 'Instala Python 3.13 para Windows.' }
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Instala Node.js 22.12+ para compilar React.' }
New-Item -ItemType Directory -Force -Path $data | Out-Null
$installLock = [System.IO.File]::Open((Join-Path $data 'instance.lock'), 'OpenOrCreate', 'ReadWrite', 'ReadWrite')
try { $installLock.Lock(0,1) } catch { $installLock.Dispose(); throw 'Cierra Nezzen desde la bandeja antes de instalar o actualizar.' }
try {
& (Join-Path $PSScriptRoot 'protect-data.ps1') -DataPath $data
if (-not (Test-Path $python)) {
    if ($basePython) {
        & $basePython.Source -c 'import sys; assert sys.version_info[:2] == (3, 13), "Se requiere Python 3.13"'
        if ($LASTEXITCODE -ne 0) { throw 'Se requiere Python 3.13.' }
        & $basePython.Source -m venv $runtime
    } else {
        & py -3.13 -m venv $runtime
    }
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el entorno Python 3.13.' }
}
& $python -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Falló la instalación de dependencias.' }
Push-Location (Join-Path $repo 'frontend')
try {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'Falló npm ci.' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Falló la compilación de React.' }
} finally { Pop-Location }

$config = Join-Path $data 'settings.env'
if (-not (Test-Path $config)) {
    @'
# Configuración privada; conserva el mismo cliente OAuth usado en Docker.
# NEZZEN_GOOGLE_CLIENT_ID=
# NEZZEN_GOOGLE_CLIENT_SECRET=
# NEZZEN_GOOGLE_CLIENT_TYPE=web
# NEZZEN_GOOGLE_ACCESS_MODE=full
# NEZZEN_GOOGLE_PICKER_API_KEY=
# NEZZEN_GOOGLE_PROJECT_NUMBER=
# Metadatos y portadas automáticos (false = solo a petición).
NEZZEN_ENRICH_AUTO=true
'@ | Set-Content -LiteralPath $config -Encoding UTF8
}
$icon = Join-Path $runtime 'nezzen.ico'
Push-Location (Join-Path $repo 'backend')
try {
    & $python -c 'import sys; from app.local.desktop import tray_image; tray_image().save(sys.argv[1])' $icon
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar el icono.' }
} finally { Pop-Location }
$shell = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('Desktop')
$link = $shell.CreateShortcut((Join-Path $desktop 'Nezzen Music.lnk'))
$link.TargetPath = $pythonw
$link.Arguments = '"' + (Join-Path $PSScriptRoot 'launch.pyw') + '"'
$link.WorkingDirectory = $repo
$link.IconLocation = $icon
$link.Description = 'Nezzen Music - servidor local y bandeja'
$link.Save()
Write-Host 'Instalado. Configura OAuth en %LOCALAPPDATA%\NezzenMusicV2\settings.env y abre Nezzen Music desde el escritorio.'
} finally {
    $installLock.Unlock(0,1)
    $installLock.Dispose()
}
