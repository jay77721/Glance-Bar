# Exercise the system clipboard in a disposable Windows desktop and inspect only the installed app's own window.
[CmdletBinding(DefaultParameterSetName='Observe')]
param(
    [Parameter(Mandatory, ParameterSetName='Seed')][switch]$Seed,
    [Parameter(Mandatory, ParameterSetName='Observe')][int]$ProductId,
    [Parameter(Mandatory, ParameterSetName='Observe')][string]$CandidateCommit,
    [Parameter(Mandatory, ParameterSetName='Observe')][string]$InstallerSha256
)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Use a disposable hosted Windows desktop for the clipboard fixture.'
}
Add-Type -AssemblyName System.Windows.Forms
$prefix = 'https://clipboard-fixture.invalid/'
if ($Seed) {
    [Windows.Forms.Clipboard]::SetText($prefix + [guid]::NewGuid().ToString())
    return
}

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class ClipboardSequence {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
}
'@
$timer = [Diagnostics.Stopwatch]::StartNew()
$observations = [Collections.Generic.List[object]]::new()
$report = [ordered]@{
    result = 'failed'; commit = $CandidateCommit; installerSha256 = $InstallerSha256
    windows = [Environment]::OSVersion.Version.ToString(); productPid = $ProductId
    observations = $observations
}

function Observe([string]$phase) {
    $entry = [ordered]@{ phase = $phase; elapsedMs = $timer.ElapsedMilliseconds }
    $observations.Add($entry)
    Write-Host ($entry | ConvertTo-Json -Compress)
}

function Read-Card {
    $app = Get-Process -Id $ProductId -ErrorAction Stop
    if ($app.MainWindowHandle -eq [IntPtr]::Zero) { return 'loading' }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
    if ($root.Current.ProcessId -ne $ProductId) { throw 'Unexpected window owner.' }
    $nodes = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $names = [Collections.Generic.List[string]]::new()
    $document = $false
    foreach ($node in $nodes) {
        $name = $node.Current.Name
        $help = $node.Current.HelpText
        $value = $node.GetCurrentPropertyValue([System.Windows.Automation.ValuePattern]::ValueProperty)
        foreach ($field in @($name, $help, $value)) {
            if ($field -is [string] -and $field.Contains('clipboard-fixture.invalid')) { throw 'The installed UI exposed private fixture text.' }
        }
        $names.Add($name)
        if ($node.Current.ControlType -eq [System.Windows.Automation.ControlType]::Document) { $document = $true }
    }
    if ($document -and ($names -contains 'Copied' -or $names -contains '已复制')) { return 'copied' }
    $text = $names -join ' '
    if ($document -and $text -match 'CPU' -and $text -match 'Memory|内存') { return 'resident' }
    return 'loading'
}

function Wait-Card([string]$expected, [int]$holdMs = 0, [switch]$RejectCopy) {
    $wait = [Diagnostics.Stopwatch]::StartNew()
    $since = $null
    do {
        try { $card = Read-Card }
        catch [System.Windows.Automation.ElementNotAvailableException] { $card = 'loading' }
        if ($RejectCopy -and $card -eq 'copied') { throw 'A silent clipboard operation displayed a copy notice.' }
        if ($card -eq $expected) {
            if ($null -eq $since) { $since = $wait.ElapsedMilliseconds }
            if ($wait.ElapsedMilliseconds - $since -ge $holdMs) { return }
        } elseif ($card -eq 'loading') {
            $since = $null
        } elseif ($null -ne $since) {
            throw "The $expected card disappeared during its observation interval."
        }
        Start-Sleep -Milliseconds 100
    } while ($wait.Elapsed.TotalSeconds -lt 20)
    throw "Timed out waiting for the $expected card."
}

function Write-TextCopy([string]$text) {
    $before = [ClipboardSequence]::GetClipboardSequenceNumber()
    [Windows.Forms.Clipboard]::SetText($text)
    $after = [ClipboardSequence]::GetClipboardSequenceNumber()
    if ($after -eq 0 -or $before -eq $after) { throw 'The Windows clipboard sequence did not advance.' }
}

try {
    if (![Windows.Forms.Clipboard]::GetText().StartsWith($prefix)) { throw 'The prelaunch fixture is absent.' }
    Wait-Card resident -holdMs 1800 -RejectCopy
    Observe 'existing text stayed silent from first populated UI'
    $privateText = $prefix + [guid]::NewGuid().ToString()
    Write-TextCopy $privateText
    Wait-Card copied -holdMs 2800
    Observe 'first copy showed a private notice'
    Write-TextCopy $privateText
    $repeatAt = $timer.ElapsedMilliseconds
    Wait-Card copied -holdMs 4400
    Wait-Card resident
    $report.renewalToResidentMs = $timer.ElapsedMilliseconds - $repeatAt
    if ($report.renewalToResidentMs -gt 7000) { throw 'The renewed notice exceeded its expiry tolerance.' }
    Observe 'second Windows sequence for the same text renewed the five-second notice'
    [Windows.Forms.Clipboard]::Clear()
    Wait-Card resident -holdMs 2000 -RejectCopy
    Observe 'clear stayed silent'
    $bitmap = [Drawing.Bitmap]::new(4, 4)
    try { [Windows.Forms.Clipboard]::SetImage($bitmap) } finally { $bitmap.Dispose() }
    Wait-Card resident -holdMs 2000 -RejectCopy
    Observe 'image copy stayed silent'
    $report.result = 'passed'
} finally {
    try { [Windows.Forms.Clipboard]::Clear() } finally {
        $report | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath output/windows-clipboard-desktop.json -Encoding utf8
    }
}
