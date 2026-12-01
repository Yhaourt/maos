# perf.ps1: measure a game while it is played on the console (plugged in).
#
#   powershell -ExecutionPolicy Bypass -File tools/perf.ps1              # 60 s, a line every 5 s
#   powershell -ExecutionPolicy Bypass -File tools/perf.ps1 -Seconds 300 -Every 10
#
# Each line: images per second of the game and frames dropped (Android's
# SurfaceFlinger timestats), the game's two busiest threads (% of one core:
# emulation, rendering), both clusters' clock (MHz), the hottest CPU and the
# GPU temperature (°C), memory really available (MB), the game profile
# (shell 0.4.55+: on while a game is open), and sound cuts: underruns of the
# game's sound track, the game falling behind (the screen still shows 60 images
# a second when the emulation is late; the sound tells). Read only.
# A summary at the end. Compare before / after a change on the same scene.

param([int]$Seconds = 60, [int]$Every = 5)

$ErrorActionPreference = 'Continue'      # adb writes progress on stderr
if ((& adb get-state 2>$null) -ne 'device') { throw 'No console plugged in.' }

function Sh([string]$cmd) { $ErrorActionPreference = 'Continue'; (& adb shell $cmd 2>$null) -join "`n" }

$gamePid = (Sh 'pidof com.maos.launcher:game').Trim()
if (-not $gamePid) { throw 'No game running: start one, then run this.' }

$probe = @'
dumpsys SurfaceFlinger --timestats -dump -maxlayers 20 | grep -A30 "GameActivity.*BLAST" | grep -E "averageFPS|droppedFrames|totalFrames" | tr '\n' ' '
echo
dumpsys SurfaceFlinger --timestats -clear >/dev/null
top -H -b -n 1 -p PID | grep -E "GLThread|maos" | sort -k9 -rn | head -2 | awk '{print $9}' | tr '\n' ' '
echo
echo "$(cat /sys/devices/system/cpu/cpufreq/policy0/scaling_cur_freq) $(cat /sys/devices/system/cpu/cpufreq/policy4/scaling_cur_freq)"
for z in /sys/class/thermal/thermal_zone*; do t=$(cat $z/type); case $t in cpu-1-*-usr|cpuss-*-usr) echo "cpu $(cat $z/temp)";; gpu-usr) echo "gpu $(cat $z/temp)";; esac; done | sort -k2 -n | awk '{m[$1]=$2} END {print m["cpu"]/1000, m["gpu"]/1000}'
grep MemAvailable /proc/meminfo | awk '{print int($2/1024)}'
[ -f /data/local/tmp/maos-game-profile.on ] && echo on || echo off
dumpsys media.audio_flinger | awk -v p="PID/" 'index($0, p) && / yes / {print $(NF-5); exit}'
'@ -replace 'PID', $gamePid
# Sent as a file: through "adb shell" its quotes and pipes would be lost.
$tmp = Join-Path $env:TEMP 'maos-perf.sh'
[IO.File]::WriteAllText($tmp, $probe.Replace("`r`n", "`n"))
& adb push $tmp /data/local/tmp/maos-perf.sh 2>$null | Out-Null
$probe = 'sh /data/local/tmp/maos-perf.sh'

Sh 'dumpsys SurfaceFlinger --timestats -enable -clear' | Out-Null
Write-Host ("{0,5} {1,6} {2,7} {3,10} {4,13} {5,11} {6,9} {7,7} {8,7}" -f 's', 'fps', 'dropped', 'sound cuts', 'threads %', 'MHz L/B', 'cpu/gpu', 'mem MB', 'profile')
$rows = @()
$lastCuts = -1
try {
  for ($t = $Every; $t -le $Seconds; $t += $Every) {
    Start-Sleep -Seconds $Every
    $out = (Sh $probe) -split "`n"
    $fps = if ($out[0] -match 'averageFPS = ([\d.]+)') { [double]$matches[1] } else { 0 }
    $drop = if ($out[0] -match 'droppedFrames = (\d+)') { [int]$matches[1] } else { 0 }
    $threads = ($out[1].Trim() -split '\s+') -join '/'
    $mhz = ($out[2].Trim() -split '\s+' | ForEach-Object { [int]([int]$_ / 1000) }) -join '/'
    $temp = ($out[3].Trim() -split '\s+') -join '/'
    $mem = $out[4].Trim()
    $prof = $out[5].Trim()
    # Underruns of the game's sound track (cumulative): new ones since the last line.
    $total = if ($out.Count -gt 6 -and $out[6].Trim() -match '^d+$') { [int]$out[6].Trim() } else { $lastCuts }
    $cuts = if ($lastCuts -ge 0 -and $total -ge $lastCuts) { $total - $lastCuts } else { 0 }
    $lastCuts = $total
    $rows += [pscustomobject]@{ fps = $fps; drop = $drop; cuts = $cuts }
    Write-Host ("{0,5} {1,6:N1} {2,7} {3,10} {4,13} {5,11} {6,9} {7,7} {8,7}" -f $t, $fps, $drop, $cuts, $threads, $mhz, $temp, $mem, $prof)
  }
} finally {
  Sh 'dumpsys SurfaceFlinger --timestats -disable' | Out-Null
}
if ($rows.Count) {
  $low = ($rows | Measure-Object fps -Minimum).Minimum
  $avg = ($rows | Measure-Object fps -Average).Average
  $dropped = ($rows | Measure-Object drop -Sum).Sum
  $allCuts = ($rows | Measure-Object cuts -Sum).Sum
  Write-Host ("Average {0:N1} fps, lowest {1:N1}, {2} frames dropped, {3} sound cuts in {4} s." -f $avg, $low, $dropped, $allCuts, $Seconds)
}
