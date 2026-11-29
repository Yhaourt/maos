# release.ps1: publish a new version of the maOS UI. Every console downloads it
# by itself (at startup, every 6 hours, or from Paramètres > Système > Vérifier).
#
#   powershell -ExecutionPolicy Bypass -File release.ps1 -Version 0.2.0 -Notes "Nouveau thème"
#
# What it does:
#   1. writes the version into ui/version.js and version.json
#   2. zips ui/ into build/maos-ui-<version>.zip
#   3. commits, tags "v<version>" and pushes to GitHub
#   4. creates the GitHub Release with the zip attached (needs the GitHub CLI,
#      logged in once with: gh auth login)
#
# Only the UI (ui/) is updated this way. Changes to the Android shell
# (android/) still need: build.ps1 -Install

param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Notes = ''
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$repoRoot = $root
$ui = "$root\ui"

function Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Run($exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe $($arguments[0]) failed (exit $LASTEXITCODE)" }
}

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 1.2.3 (got '$Version')" }
if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw 'GitHub CLI (gh) not found. Install it, then run: gh auth login' }
& gh auth status *> $null
if ($LASTEXITCODE -ne 0) { throw 'GitHub CLI is not logged in. Run: gh auth login' }

$current = (Get-Content "$ui\version.json" -Raw | ConvertFrom-Json).version
if ([version]$Version -le [version]$current) { throw "Version $Version must be greater than the current $current" }
$tag = "v$Version"

Push-Location $repoRoot
try {
  if (git status --porcelain -- android) { throw 'android/ has uncommitted changes: commit them first (they are not part of a UI release).' }

  Step "Setting version $current -> $Version"
  Set-Content -Path "$ui\version.js" -Encoding utf8 -Value @(
    '// Version of the maOS UI. Written by release.ps1, do not edit by hand.',
    "window.MAOS_VERSION = '$Version';")
  Set-Content -Path "$ui\version.json" -Encoding ascii -Value "{`"version`": `"$Version`"}"

  Step 'Packaging the UI'
  New-Item -ItemType Directory -Force "$root\build" | Out-Null
  $zip = "$root\build\maos-ui-$Version.zip"
  if (Test-Path $zip) { Remove-Item $zip }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::Open($zip, 'Create')
  $uiRoot = (Resolve-Path $ui).Path
  Get-ChildItem -Recurse -File $uiRoot | ForEach-Object {
    $entry = $_.FullName.Substring($uiRoot.Length + 1).Replace('\', '/')   # forward slashes for Android
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry) | Out-Null
  }
  $archive.Dispose()

  Step "Committing and tagging $tag"
  Run git @('add', 'ui')
  Run git @('commit', '-m', "maOS $Version", '-m', $(if ($Notes) { $Notes } else { 'maOS UI release.' }))
  Run git @('tag', '-a', $tag, '-m', "maOS $Version")
  Run git @('push')
  Run git @('push', 'origin', $tag)

  Step 'Creating the GitHub Release'
  $releaseNotes = if ($Notes) { $Notes } else { "maOS $Version" }
  Run gh @('release', 'create', $tag, $zip, '--title', "maOS $Version", '--notes', $releaseNotes)
  & "$root\tools\prune-releases.ps1"                  # only the newest releases stay

  Write-Host "maOS $Version is published. Consoles will install it automatically." -ForegroundColor Green
} finally {
  Pop-Location
}
