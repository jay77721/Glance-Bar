# Measure one installed candidate on a disposable Windows desktop.
param(
    [Parameter(Mandatory)][Diagnostics.Process]$Product,
    [Parameter(Mandatory)][ValidateRange(1, 360)][int]$Minutes,
    [Parameter(Mandatory)][string]$CandidateCommit,
    [Parameter(Mandatory)][string]$InstallerSha256
)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]::StartNew()
$windowHandle = $Product.MainWindowHandle
if ($windowHandle -eq [IntPtr]::Zero) { throw 'The installed product has no window.' }
$samples = 'output/windows-soak-samples.jsonl'
[IO.File]::WriteAllText((Join-Path $PWD $samples), '')
[ordered]@{
    candidateCommit = $CandidateCommit
    installerSha256 = $InstallerSha256
    windowsVersion = [Environment]::OSVersion.VersionString
    logicalProcessors = [Environment]::ProcessorCount
    requestedMinutes = $Minutes
    productId = $Product.Id
    startedUtc = [DateTime]::UtcNow.ToString('o')
} | ConvertTo-Json | Set-Content output/windows-soak-session.json

function Write-Sample([string]$phase) {
    $Product.Refresh()
    if ($Product.HasExited -or $Product.MainWindowHandle -ne $windowHandle) {
        throw 'The installed process exited or its original window was replaced.'
    }
    powershell.exe -NoProfile -NonInteractive -STA -File scripts/observe-windows-download-card.ps1 -ProductId $Product.Id -Expected resident
    if ($LASTEXITCODE -ne 0) { throw "The installed card did not return Resident at $phase." }

    # Group only WebView2 descendants of this instance. Shared pages can appear
    # in more than one working set. Private bytes are recorded separately.
    $webviews = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -Property ProcessId,ParentProcessId)
    $owned = [Collections.Generic.HashSet[int]]::new()
    [void]$owned.Add($Product.Id)
    do {
        $countBefore = $owned.Count
        foreach ($process in $webviews) {
            if ($owned.Contains([int]$process.ParentProcessId)) { [void]$owned.Add([int]$process.ProcessId) }
        }
    } while ($owned.Count -gt $countBefore)
    [void]$owned.Remove($Product.Id)
    $children = @(foreach ($childId in $owned) { Get-Process -Id $childId -ErrorAction SilentlyContinue })
    if (!$children.Count) { throw 'No live WebView2 child was observed for the installed product.' }
    $Product.Refresh()
    $record = [ordered]@{
        phase = $phase
        utc = [DateTime]::UtcNow.ToString('o')
        elapsedSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 2)
        productCpuSeconds = [Math]::Round($Product.TotalProcessorTime.TotalSeconds, 3)
        productWorkingSetBytes = $Product.WorkingSet64
        productPrivateBytes = $Product.PrivateMemorySize64
        webViewProcesses = $children.Count
        webViewWorkingSetBytesSum = ($children | Measure-Object WorkingSet64 -Sum).Sum
        webViewPrivateBytesSum = ($children | Measure-Object PrivateMemorySize64 -Sum).Sum
    }
    $line = $record | ConvertTo-Json -Compress
    Add-Content -LiteralPath $samples -Value $line
    Write-Host $line
}

function Test-Downloads([string]$phase) {
    node scripts/windows-browser-downloads.mjs $Product.Id chrome $CandidateCommit $InstallerSha256
    if ($LASTEXITCODE -ne 0) { throw "The $phase Chrome transfer or recovery check failed." }
    Copy-Item -LiteralPath 'output/windows-browser-chrome.json' -Destination "output/windows-soak-$phase-downloads.json"
}

Write-Sample 'start'
Test-Downloads 'initial'
$checkpoints = [Collections.Generic.SortedSet[double]]::new()
for ($minute = 5; $minute -lt $Minutes; $minute += 5) { [void]$checkpoints.Add($minute) }
$midpoint = $Minutes / 2.0
[void]$checkpoints.Add($midpoint)
[void]$checkpoints.Add($Minutes)
foreach ($minute in $checkpoints) {
    while ($clock.Elapsed.TotalMinutes -lt $minute) {
        $remainingMs = ($minute - $clock.Elapsed.TotalMinutes) * 60000
        Start-Sleep -Milliseconds ([int][Math]::Max(1, [Math]::Min(60000, $remainingMs)))
    }
    if ($minute -eq $midpoint) {
        Write-Sample 'midpoint'
        Test-Downloads 'midpoint'
        Write-Sample 'after-downloads'
    } elseif ($minute -eq $Minutes) {
        Write-Sample 'end'
    } else {
        Write-Sample 'interval'
    }
}
