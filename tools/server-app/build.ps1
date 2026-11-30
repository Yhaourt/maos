# build.ps1: builds the PC app "maOS Serveur" (dist/maOS-Serveur.exe).
#
#   powershell -ExecutionPolicy Bypass -File tools/server-app/build.ps1
#
# Nothing to install: the C# compiler that comes with Windows (.NET Framework
# 4.8) is enough. The server's files (server/maos-server.py, install.sh) are
# put inside the app, which installs and updates the server with them.

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path (Split-Path $here -Parent) -Parent
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "C# compiler not found: $csc (.NET Framework 4.8)" }

$out = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $out | Out-Null
$exe = Join-Path $out 'maOS-Serveur.exe'

& $csc /nologo /target:winexe /optimize+ "/out:$exe" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  /r:System.Net.Http.dll /r:System.Web.Extensions.dll `
  "/resource:$root\server\maos-server.py,maos-server.py" `
  "/resource:$root\server\install.sh,install.sh" `
  "$here\MaosServer.cs"
if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
Write-Host "Built $exe"
