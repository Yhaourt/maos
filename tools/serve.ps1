# serve.ps1: tiny static web server to preview the maOS UI on the PC.
# No install needed.
#
#   powershell -ExecutionPolicy Bypass -File tools/serve.ps1 -Port 8081 -Root ui
#
# Then open http://localhost:8081/. Without the Android shell there is no
# window.MaOS bridge: maOS falls back to the browser (battery, network).

param(
  [int]$Port = 8081,
  [string]$Root = (Join-Path $PSScriptRoot '..\ui'),
  [switch]$NoRobot                 # ignored (older launch configurations pass it)
)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath($Root)

$types = @{
  '.html'  = 'text/html; charset=utf-8'
  '.js'    = 'text/javascript; charset=utf-8'
  '.css'   = 'text/css; charset=utf-8'
  '.json'  = 'application/json; charset=utf-8'
  '.svg'   = 'image/svg+xml'
  '.png'   = 'image/png'
  '.woff2' = 'font/woff2'
  '.txt'   = 'text/plain; charset=utf-8'
}

function Send-Response($stream, [int]$code, [string]$status, [string]$type, [byte[]]$body) {
  $header = "HTTP/1.1 $code $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
}

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
Write-Host ""
Write-Host "  maOS preview: http://localhost:$Port/" -ForegroundColor Green
Write-Host "  Stop with Ctrl+C."
Write-Host ""

try {
  while ($true) {
    if (-not $listener.Pending()) { Start-Sleep -Milliseconds 30; continue }
    $client = $listener.AcceptTcpClient()
    try {
      $client.ReceiveTimeout = 3000
      $stream = $client.GetStream()
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $requestLine = $reader.ReadLine()
      while ($true) { $line = $reader.ReadLine(); if ([string]::IsNullOrEmpty($line)) { break } }
      if (-not $requestLine) { continue }

      $parts = $requestLine.Split(' ')
      $method = $parts[0]
      $path = [System.Uri]::UnescapeDataString(($parts[1] -split '\?', 2)[0])
      if ($path.EndsWith('/')) { $path += 'index.html' }
      $file = [System.IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))

      if ($method -ne 'GET' -and $method -ne 'HEAD') {
        Send-Response $stream 405 'Method Not Allowed' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Method not allowed'))
      } elseif (-not $file.StartsWith($root) -or $file -match '[\\/](keystore|\.git|root|console)[\\/]' -or -not (Test-Path $file -PathType Leaf)) {   # never the signing key, git, boot images or the console's config
        Send-Response $stream 404 'Not Found' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Not found'))
      } else {
        $ext = [System.IO.Path]::GetExtension($file).ToLower()
        $type = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
        $body = if ($method -eq 'HEAD') { [byte[]]@() } else { [System.IO.File]::ReadAllBytes($file) }
        Send-Response $stream 200 'OK' $type $body
      }
    } catch {
      Write-Host "  Request error: $($_.Exception.Message)" -ForegroundColor DarkYellow
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
