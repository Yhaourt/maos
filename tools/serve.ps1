# serve.ps1: tiny web server for the Visior website, and bridge to the robot.
# No install needed.
#
# Usage:          powershell -ExecutionPolicy Bypass -File serve.ps1
# Options:        ... -File serve.ps1 -Port 8080 -RobotPort COM3
#
# - Serves the website on every network interface, so other devices on the
#   same Wi-Fi can open it with the address printed at startup. The first
#   time, Windows may ask whether to allow PowerShell through the firewall:
#   allow it on PRIVATE networks only.
# - Forwards commands to Visior over USB serial (see christmas-tree.ino):
#     GET /api/command?c=face%20joyful   ->  {"ok":true,"reply":"ok face joyful"}
#     GET /api/status                    ->  {"connected":true,"port":"COM3"}
#   While this server runs it keeps the COM port open: stop it (Ctrl+C)
#   before uploading a new sketch with arduino-cli.

param(
  [int]$Port = 8080,
  [string]$RobotPort = 'COM3',
  [string]$Root = $PSScriptRoot,   # folder to serve (default: the website folder)
  [switch]$NoRobot                 # serve files only, never open the COM port
)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath($Root)

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.ico'  = 'image/x-icon'
  '.mp3'  = 'audio/mpeg'
}

function Send-Response($stream, [int]$code, [string]$status, [string]$type, [byte[]]$body) {
  $header = "HTTP/1.1 $code $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
  $stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
}

function Send-Json($stream, $object) {
  $json = $object | ConvertTo-Json -Compress
  Send-Response $stream 200 'OK' 'application/json; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes($json))
}

# ------------------------------------------------------------- Robot link ----

$script:robot = $null
$script:robotError = ''

function Close-Robot {
  if ($script:robot) {
    try { $script:robot.Close() } catch { }
    $script:robot = $null
  }
}

# Open the serial port. The Mega restarts when the port opens, so wait for
# the "ready" line printed at the end of its setup().
function Open-Robot {
  if ($NoRobot) { $script:robotError = 'robot link disabled (-NoRobot)'; return $false }
  if ($script:robot -and $script:robot.IsOpen) { return $true }
  Close-Robot
  try {
    $sp = New-Object System.IO.Ports.SerialPort $RobotPort, 9600
    $sp.NewLine = "`n"
    $sp.ReadTimeout = 500
    $sp.DtrEnable = $true
    $sp.Open()
    $deadline = (Get-Date).AddSeconds(6)
    while ((Get-Date) -lt $deadline) {
      try { if ($sp.ReadLine().Trim() -eq 'ready') { break } } catch [System.TimeoutException] { }
    }
    $script:robot = $sp
    $script:robotError = ''
    return $true
  } catch {
    $script:robotError = $_.Exception.Message
    Close-Robot
    return $false
  }
}

# Send one command line and return the robot's "ok ..." / "err ..." reply.
function Send-RobotCommand([string]$command) {
  if (-not (Open-Robot)) { return @{ ok = $false; error = "Visior not reachable on ${RobotPort}: $script:robotError" } }
  try {
    $script:robot.DiscardInBuffer()
    $script:robot.WriteLine($command)
    $deadline = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $deadline) {
      try {
        $reply = $script:robot.ReadLine().Trim()
        if ($reply -like 'ok*') { return @{ ok = $true; reply = $reply } }
        if ($reply -like 'err*') { return @{ ok = $false; error = $reply } }
      } catch [System.TimeoutException] { }
    }
    return @{ ok = $false; error = 'No reply from Visior' }
  } catch {
    Close-Robot
    return @{ ok = $false; error = "Link lost: $($_.Exception.Message)" }
  }
}

function Get-QueryValue([string]$query, [string]$key) {
  foreach ($pair in ($query -split '&')) {
    $kv = $pair -split '=', 2
    if ($kv[0] -eq $key -and $kv.Count -eq 2) {
      return [System.Uri]::UnescapeDataString($kv[1].Replace('+', ' '))
    }
  }
  return ''
}

# ------------------------------------------------------------------ Start ----

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
$listener.Start()

Write-Host ""
Write-Host "  Visior website is running." -ForegroundColor Green
Write-Host "  On this PC:      http://localhost:$Port/"
Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
  ForEach-Object { Write-Host "  Other devices:  http://$($_.IPAddress):$Port/   ($($_.InterfaceAlias))" }
if (Open-Robot) {
  Write-Host "  Visior:          connected on $RobotPort" -ForegroundColor Green
} else {
  Write-Host "  Visior:          not connected on $RobotPort ($script:robotError). Will retry on each command." -ForegroundColor DarkYellow
}
Write-Host "  Stop with Ctrl+C (needed before uploading a new sketch)."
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
      $target = $parts[1] -split '\?', 2
      $path = [System.Uri]::UnescapeDataString($target[0])
      $query = if ($target.Count -gt 1) { $target[1] } else { '' }

      if ($path -eq '/api/status') {
        Send-Json $stream @{ connected = (Open-Robot); port = $RobotPort; error = $script:robotError }
      } elseif ($path -eq '/api/command') {
        # One printable line only, so a request can never smuggle extra commands.
        $command = (Get-QueryValue $query 'c') -replace '[^\x20-\x7E]', ''
        if ($command.Length -eq 0 -or $command.Length -gt 64) {
          Send-Json $stream @{ ok = $false; error = 'Command must be 1 to 64 printable characters' }
        } else {
          $result = Send-RobotCommand $command
          Send-Json $stream $result
          Write-Host ("  {0}  robot <- {1}   {2}" -f (Get-Date -Format 'HH:mm:ss'), $command, ($(if ($result.ok) { $result.reply } else { $result.error }))) -ForegroundColor Cyan
        }
      } else {
        if ($path.EndsWith('/')) { $path += 'index.html' }
        $file = [System.IO.Path]::GetFullPath((Join-Path $root $path.TrimStart('/')))
        if ($method -ne 'GET' -and $method -ne 'HEAD') {
          Send-Response $stream 405 'Method Not Allowed' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Method not allowed'))
        } elseif (-not $file.StartsWith($root) -or -not (Test-Path $file -PathType Leaf) -or $file -like '*.ps1') {
          Send-Response $stream 404 'Not Found' 'text/plain' ([System.Text.Encoding]::UTF8.GetBytes('Not found'))
        } else {
          $ext = [System.IO.Path]::GetExtension($file).ToLower()
          $type = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
          $body = if ($method -eq 'HEAD') { [byte[]]@() } else { [System.IO.File]::ReadAllBytes($file) }
          Send-Response $stream 200 'OK' $type $body
        }
        Write-Host ("  {0}  {1} {2}" -f (Get-Date -Format 'HH:mm:ss'), $method, $path) -ForegroundColor DarkGray
      }
    } catch {
      Write-Host "  Request error: $($_.Exception.Message)" -ForegroundColor DarkYellow
    } finally {
      $client.Close()
    }
  }
} finally {
  Close-Robot
  $listener.Stop()
}
