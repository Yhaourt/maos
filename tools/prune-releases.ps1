# prune-releases.ps1: keep only the newest GitHub releases of maOS.
#
# Consoles only ever need the newest interface (vX.Y.Z) and the newest Android
# shell (shell-vX.Y.Z), and they read the whole list of releases at every
# check: a short list keeps that small. Older releases are deleted, their git
# tags stay (any version can be rebuilt from its tag).
#
# Run by release.ps1 and build.ps1 -Publish after publishing; by hand:
#   powershell -ExecutionPolicy Bypass -File tools/prune-releases.ps1 [-Keep 5]

param([int]$Keep = 5)

$ErrorActionPreference = 'Stop'
$repo = 'maattisc/maos'

$tags = & gh api --paginate "repos/$repo/releases?per_page=100" --jq '.[].tag_name'
if ($LASTEXITCODE -ne 0) { throw 'Could not list the releases (gh auth status?)' }

foreach ($prefix in 'shell-v', 'v') {
  $mine = $tags | Where-Object { $_ -match "^$([regex]::Escape($prefix))\d+\.\d+\.\d+$" } |
    Sort-Object { [version]($_.Substring($prefix.Length)) } -Descending
  $old = @($mine | Select-Object -Skip $Keep)
  foreach ($tag in $old) {
    & gh release delete $tag --repo $repo --yes | Out-Null      # the tag itself stays
    if ($LASTEXITCODE -ne 0) { Write-Warning "Could not delete release $tag" }
  }
  if ($old.Count) { Write-Host "Releases ${prefix}*: kept $Keep, deleted $($old.Count)" }
}
