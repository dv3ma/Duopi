param([int]$ProcId)
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class WL {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr h, [MarshalAs(UnmanagedType.LPWStr)] System.Text.StringBuilder s, int n);
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct R { public int L, T, Rt, B; }
  public static List<string> Find(uint want) {
    var res = new List<string>();
    EnumWindows((x, l) => {
      uint pid; GetWindowThreadProcessId(x, out pid);
      if (pid != want) return true;
      R r; GetWindowRect(x, out r);
      var sb = new System.Text.StringBuilder(256);
      GetWindowTextW(x, sb, 256);
      res.Add("hwnd=0x" + x.ToInt64().ToString("X") + " vis=" + (IsWindowVisible(x) ? 1 : 0) + " " + (r.Rt - r.L) + "x" + (r.B - r.T) + " title='" + sb + "'");
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
'@
[WL]::Find([uint32]$ProcId) | ForEach-Object { $_ }
