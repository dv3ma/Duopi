param([int]$ProcId, [string]$Out = "$env:TEMP\duopi-mini.png", [int]$W = 300, [int]$H = 300)
# Снимок окна заданного размера из процесса (мини-плеер 300x300)
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WE {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct R { public int L, T, Rt, B; }
  public static List<IntPtr> Find(uint want, int w, int h) {
    var res = new List<IntPtr>();
    EnumWindows((x, l) => {
      uint pid; GetWindowThreadProcessId(x, out pid);
      if (pid != want || !IsWindowVisible(x)) return true;
      R r; if (!GetWindowRect(x, out r)) return true;
      if (Math.Abs((r.Rt - r.L) - w) <= 8 && Math.Abs((r.B - r.T) - h) <= 40) res.Add(x);
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
"@
$p = Get-Process -Id $ProcId -ErrorAction Stop
$wins = [WE]::Find([uint32]$ProcId, $W, $H)
if (-not $wins) { Write-Output "NO_WINDOW ${W}x${H}"; exit 1 }
$h = $wins[0]
[WE]::ShowWindow($h, 9) | Out-Null
[WE]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 1200
$r = New-Object WE+R
[WE]::GetWindowRect($h, [ref]$r) | Out-Null
$w = $r.Rt - $r.L; $ht = $r.B - $r.T
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bmp = New-Object System.Drawing.Bitmap($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.L, $r.T, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "$Out ${w}x${ht}"
