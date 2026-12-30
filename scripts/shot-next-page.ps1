param([int]$ProcId, [string]$Out = "$env:TEMP\duopi-page2.png")
# Поднимает окно на передний план (ALT-трюк против foreground-lock),
# ждёт, пока оно станет активным, и шлёт Enter (кнопка «Далее» по умолчанию).
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class FG {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, IntPtr e);
}
"@
$p = Get-Process -Id $ProcId -ErrorAction Stop
$h = $p.MainWindowHandle
[FG]::keybd_event(0x12, 0, 0, [IntPtr]::Zero)          # ALT down
[FG]::SetForegroundWindow($h) | Out-Null
[FG]::keybd_event(0x12, 0, 2, [IntPtr]::Zero)          # ALT up
Start-Sleep -Milliseconds 900
$active = ([FG]::GetForegroundWindow() -eq $h)
Write-Output "foreground=$active"
if ($active) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  Start-Sleep -Milliseconds 1500
}
& "$PSScriptRoot\shot-printwindow.ps1" -ProcId $ProcId -Out $Out
