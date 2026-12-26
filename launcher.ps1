# Fatewright launcher (one window, like Discord): starts the app if it isn't running, then brings the
# Fatewright window that's already open to the front (restoring it if minimized). Only if there is no
# Fatewright window does it open a new one.
param([string]$Node = "node")
$ErrorActionPreference = "SilentlyContinue"
Set-Location -LiteralPath $PSScriptRoot

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class FwWin {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  public static IntPtr Find(string prefix) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      var t = sb.ToString();
      if (t == prefix || t.StartsWith(prefix + " ") || t.StartsWith(prefix + ":")) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
  public static void Refresh() { keybd_event(0x74, 0, 0, 0); keybd_event(0x74, 0, 2, 0); } // F5
  public static void Bring(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9); else ShowWindow(h, 5); // restore / show
    // Windows only lets the program the user is using pass the focus on: borrow its input queue for a moment
    IntPtr fg = GetForegroundWindow();
    uint fgThread = GetWindowThreadProcessId(fg, IntPtr.Zero), me = GetCurrentThreadId();
    keybd_event(0x12, 0, 0, 0); keybd_event(0x12, 0, 2, 0); // a tap of Alt also unlocks the focus
    AttachThreadInput(me, fgThread, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    AttachThreadInput(me, fgThread, false);
    // last resort: put it on top for a moment, then back to normal
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0003); SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0003);
  }
}
"@

function Test-App { try { Invoke-WebRequest -UseBasicParsing "http://localhost:7420/api/hello" -TimeoutSec 1 | Out-Null; return $true } catch { return $false } }

if (-not (Test-App)) {
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`"$Node`" server.js" -WorkingDirectory $PSScriptRoot -WindowStyle Minimized
  for ($i = 0; $i -lt 40 -and -not (Test-App); $i++) { Start-Sleep -Milliseconds 250 }
}

$w = [FwWin]::Find("Fatewright")
if ($w -ne [IntPtr]::Zero) {
  [FwWin]::Bring($w)
  # a window left on the "can't reach the PC" page (the app was restarted): reload it so it opens the app
  if ([FwWin]::Title($w) -like "Fatewright:*") { Start-Sleep -Milliseconds 300; [FwWin]::Refresh() }
  exit 0
}

$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($edge) { Start-Process -FilePath $edge -ArgumentList "--app=http://localhost:7420", "--window-size=1500,920" }
else { Start-Process "http://localhost:7420" }
