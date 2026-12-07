# Exercise the real OS shortcut on the disposable x64 candidate desktop.
param([Parameter(Mandatory)][int]$ProductId)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class GlanceRecallInput {
    [StructLayout(LayoutKind.Sequential)]
    struct Keyboard { public ushort Key, Scan; public uint Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public Keyboard Keyboard;
        [FieldOffset(0)] public Mouse Mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint Type; public InputData Data; }

    [DllImport("user32.dll", SetLastError=true)]
    static extern uint SendInput(uint count, Input[] input, int size);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    public static void Press(ushort[] keys) {
        var input = new Input[keys.Length * 2];
        for (int i = 0; i < keys.Length; i++) {
            input[i].Type = input[input.Length - 1 - i].Type = 1; // INPUT_KEYBOARD
            input[i].Data.Keyboard.Key = keys[i];
            input[input.Length - 1 - i].Data.Keyboard.Key = keys[i];
            input[input.Length - 1 - i].Data.Keyboard.Flags = 2; // KEYEVENTF_KEYUP
        }
        if (SendInput((uint)input.Length, input, Marshal.SizeOf(typeof(Input))) != input.Length)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not send the complete desktop keyboard input");
    }
}
'@

$app = Get-Process -Id $ProductId
$window = $app.MainWindowHandle
if ($window -eq [IntPtr]::Zero -or $app.MainWindowTitle -cne 'Glance Bar') {
    throw 'The installed product has no visible Glance Bar window.'
}
function Assert-WindowOwner {
    [uint32]$owner = 0
    if (![GlanceRecallInput]::GetWindowThreadProcessId($window, [ref]$owner) -or $owner -ne $ProductId) {
        throw 'The original product HWND no longer belongs to the installed process.'
    }
}
function Wait-Visible([bool]$visible) {
    $deadline = [Diagnostics.Stopwatch]::StartNew()
    do {
        Assert-WindowOwner
        if ([GlanceRecallInput]::IsWindowVisible($window) -eq $visible) { return }
        Start-Sleep -Milliseconds 100
    } while ($deadline.Elapsed.TotalSeconds -lt 8)
    throw "The original Glance Bar window did not reach visibility $visible."
}
function Assert-Resident {
    # UIAutomationClient is provided by the Windows .NET Framework.
    & powershell.exe -NoProfile -NonInteractive -File "$PSScriptRoot/observe-windows-download-card.ps1" -ProductId $ProductId -Expected resident | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'The original product window did not render WebView2 Resident metrics.' }
}

Wait-Visible $true
Assert-Resident
if (!$app.CloseMainWindow()) { throw 'Windows did not deliver the close request to the installed application.' }
Wait-Visible $false
[GlanceRecallInput]::Press([ushort[]]@(0x77)) # F8, unrelated
Start-Sleep -Milliseconds 400
Assert-WindowOwner
if ([GlanceRecallInput]::IsWindowVisible($window)) { throw 'An unrelated key revealed the hidden window.' }
[GlanceRecallInput]::Press([ushort[]]@(0x12, 0x10, 0x20)) # Alt, Shift, Space
Wait-Visible $true
Assert-Resident
"Alt+Shift+Space recalled WebView2 Resident on the original installed PID $ProductId and HWND $window. F8 left the window hidden."
