# Run on the disposable Windows candidate runner after downloading the published NSIS artifact.
param(
    [string]$CandidateCommit = $env:GITHUB_SHA,
    [string]$InstallerSha256,
    [string]$InstallerName,
    [ValidateSet('chrome', 'msedge', 'firefox')][string]$DownloadBrowser,
    [ValidateSet('after-launch', 'at-launch')][string]$DownloadTiming = 'after-launch',
    [switch]$ClipboardValidation,
    [string]$MediaObserver,
    [switch]$FocusValidation,
    [switch]$KeyboardRecall,
    [ValidateRange(0, 360)][int]$SoakMinutes = 0
)
$ErrorActionPreference = 'Stop'
if ($DownloadTiming -eq 'at-launch' -and !$DownloadBrowser) { throw 'Startup validation requires a browser.' }
$artifact = 'output/downloaded-candidate'
$report = 'output/windows-installer-smoke.txt'
$work = Join-Path $env:RUNNER_TEMP ("glance-smoke-" + [guid]::NewGuid())
$installDir = Join-Path $work 'installed'
# src-tauri/Cargo.toml sets default-run = "app". The NSIS process check uses this name.
$product = Join-Path $installDir 'app.exe'

function Record([string]$message) {
    $line = "$(Get-Date -AsUTC -Format 'yyyy-MM-ddTHH:mm:ssZ') $message"
    Write-Host $line
    Add-Content -LiteralPath $report -Value $line
    Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value "- $line"
}

function Wait-Nsis([string]$stage, $proc, [int]$seconds) {
    if (!$proc.WaitForExit($seconds * 1000)) {
        throw "$stage timed out after $seconds seconds."
    }
    Record "$stage exited with code $($proc.ExitCode)."
    if ($proc.ExitCode -ne 0) { throw "$stage failed." }
}

function Assert-NoOtherApp([int]$ownedId) {
    # The pinned NSIS template checks active processes by executable name. Never let
    # it operate on an unrelated app.exe, even on this single-use hosted runner.
    $other = @(Get-Process -Name 'app' -ErrorAction SilentlyContinue | Where-Object Id -ne $ownedId)
    if ($other.Count) { throw 'Another app.exe exists on the runner. NSIS was not invoked.' }
}

try {
    New-Item -ItemType Directory -Path $work | Out-Null
    $installers = @(Get-ChildItem -LiteralPath $artifact -Filter '*.exe' -File)
    if ($installers.Count -ne 1) { throw 'Expected exactly one published installer.' }
    $installer = $installers[0]
    if ($InstallerName -and $installer.Name -cne $InstallerName) { throw 'Installer filename differs from the freeze record.' }
    $digest = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash
    if ($InstallerSha256 -and $digest -cne $InstallerSha256) { throw 'Installer differs from the frozen SHA-256.' }
    $manifest = Get-Content -LiteralPath (Join-Path $artifact 'candidate.txt')
    foreach ($expected in "Commit: $CandidateCommit", "Installer: $($installer.Name)", "SHA256: $digest") {
        if ($manifest -cnotcontains $expected) { throw "Artifact manifest mismatch for $expected" }
    }
    Record "Verified $($installer.Name) at commit $CandidateCommit, SHA-256 $digest."

    foreach ($scope in 'HKCU:', 'HKLM:') {
        foreach ($root in 'Software', 'Software\WOW6432Node') {
            if (Test-Path "$scope\$root\Microsoft\Windows\CurrentVersion\Uninstall\Glance Bar") {
                throw 'A Glance Bar installation already exists on this runner.'
            }
        }
    }
    Assert-NoOtherApp 0
    # NSIS consumes the unquoted remainder of its command line as the destination.
    $install = Start-Process -FilePath $installer.FullName -ArgumentList "/S /D=$installDir" -PassThru
    Wait-Nsis 'Silent install' $install 180
    if (!(Test-Path -LiteralPath $product -PathType Leaf)) { throw 'Installed app.exe is missing.' }
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (!(Test-Path -LiteralPath $uninstaller -PathType Leaf)) { throw 'Installed uninstaller is missing.' }
    Record 'Found the installed app.exe and uninstall.exe in the isolated directory.'

    # As NSIS normally does, run its uninstaller from outside the directory it removes.
    # _?= sets INSTDIR and skips a second background copy, so the exit code is observable.
    $uninstallCopy = Join-Path $work 'uninstall.exe'
    Copy-Item -LiteralPath $uninstaller -Destination $uninstallCopy
    $app = $null
    $staged = $null
    $focusOriginal = $null
    $focusRestoreError = $null
    try {
        if ($FocusValidation) {
            if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
                throw 'Focus registry fixtures require a disposable hosted Windows runner.'
            }
            . "$PSScriptRoot/fixtures/windows-focus-registry.ps1"
            $focusOriginal = Get-FocusRegistrySnapshot
            Record "QuietHours before fixture: key existed=$($focusOriginal.HadKey), NFPEnabled existed=$($focusOriginal.HadValue), original kind=$($focusOriginal.Kind)."
            Clear-FocusFixtureValue
            if ((Get-FocusRegistrySnapshot).HadValue) { throw 'Could not prepare the unavailable Focus source before launch.' }
        }
        if ($DownloadTiming -eq 'at-launch') {
            $ready = Join-Path $work 'transfers-ready'
            $argsForNode = @('scripts/windows-browser-downloads.mjs', '--await-product', $DownloadBrowser, $CandidateCommit, $digest, [IO.Path]::GetFileName($work))
            $staged = Start-Process -FilePath (Get-Command node).Source -ArgumentList $argsForNode -PassThru -NoNewWindow -WorkingDirectory (Get-Location).Path
            $deadline = [Diagnostics.Stopwatch]::StartNew()
            while (!(Test-Path -LiteralPath $ready)) {
                if ($staged.HasExited -or $deadline.Elapsed.TotalSeconds -gt 90) { throw 'Browser did not prepare two transfers before launch.' }
                Start-Sleep -Milliseconds 100
            }
            Assert-NoOtherApp 0
            Record 'Confirmed two held browser transfers and no product process immediately before launch.'
        }
        if ($ClipboardValidation) {
            & powershell.exe -STA -NoProfile -NonInteractive -File "$PSScriptRoot/observe-windows-clipboard.ps1" -Seed
            if ($LASTEXITCODE -ne 0) { throw 'Could not seed the disposable clipboard before launch.' }
        }
        $app = Start-Process -FilePath $product -WorkingDirectory $installDir -PassThru
        if ($ClipboardValidation) {
            & powershell.exe -STA -NoProfile -NonInteractive -File "$PSScriptRoot/observe-windows-clipboard.ps1" -ProductId $app.Id -CandidateCommit $CandidateCommit -InstallerSha256 $digest
            if ($LASTEXITCODE -ne 0) { throw 'Installed clipboard validation failed.' }
            Record 'Verified startup silence, private copy notice, same-text renewal, expiry, and silent clear and image copy.'
        }
        if ($staged) {
            $pendingPid = Join-Path $work 'product-pid.tmp'
            [IO.File]::WriteAllText($pendingPid, $app.Id.ToString())
            [IO.File]::Move($pendingPid, (Join-Path $work 'product-pid'))
        }
        $sawWindow = $false
        foreach ($second in 1..10) {
            if ($app.WaitForExit(1000)) { throw "Product exited during launch with code $($app.ExitCode)." }
            $app.Refresh()
            if ($app.MainWindowHandle -ne [IntPtr]::Zero -and $app.MainWindowTitle -ceq 'Glance Bar') {
                $sawWindow = $true
            }
        }
        Record "Installed app.exe (PID $($app.Id)) stayed running for ten seconds. Observed a Glance Bar main window: $sawWindow."
        if ($KeyboardRecall) {
            $result = & "$PSScriptRoot/observe-windows-keyboard-recall.ps1" -ProductId $app.Id
            Record $result
        }
        if ($FocusValidation) {
            if (!$sawWindow) { throw 'An installed WebView2 window is required to observe Focus.' }
            & powershell.exe -NoProfile -NonInteractive -File "$PSScriptRoot/observe-windows-focus-card.ps1" -ProductId $app.Id -CandidateCommit $CandidateCommit -InstallerSha256 $digest
            if ($LASTEXITCODE -ne 0) { throw 'Installed Windows Focus validation failed.' }
            Record 'Observed unavailable source and Resident, active Focus, Stop writing DWORD zero, timed completion and return to Resident.'
        }
        if ($MediaObserver) {
            if (!$sawWindow) { throw 'An installed product window is required to observe media.' }
            node scripts/windows-media-players.mjs $app.Id $MediaObserver $CandidateCommit $digest | Tee-Object -FilePath output/windows-media-transcript.txt
            if ($LASTEXITCODE -ne 0) { throw 'Two-player Windows media validation failed.' }
            $media = Get-Content -Raw -LiteralPath output/windows-media-players.json | ConvertFrom-Json
            Record "Installed Windows media validation result: $($media.result)."
        }
        if ($DownloadBrowser) {
            if (!$sawWindow) { throw 'An installed product window is required to observe downloads.' }
            if ($staged) {
                if (!$staged.WaitForExit(90000) -or $staged.ExitCode -ne 0) { throw "$DownloadBrowser startup download-card validation failed." }
            } else {
                node scripts/windows-browser-downloads.mjs $app.Id $DownloadBrowser $CandidateCommit $digest
                if ($LASTEXITCODE -ne 0) { throw "$DownloadBrowser download-card validation failed." }
            }
            Record "Observed two $DownloadBrowser downloads, unconfirmed end and return to Resident in the installed product."
        }
        if ($SoakMinutes -gt 0) {
            & "$PSScriptRoot/observe-windows-soak.ps1" -Product $app -Minutes $SoakMinutes -CandidateCommit $CandidateCommit -InstallerSha256 $digest
            Record "Completed the $SoakMinutes-minute installed desktop soak with initial and midpoint download recovery."
        }
    } catch {
        # Keep the launch failure visible if uninstall also fails in the finally block.
        Record "Launch check failed: $($_.Exception.Message)"
        throw
    } finally {
        if ($null -ne $focusOriginal) {
            try {
                Restore-FocusRegistrySnapshot $focusOriginal
                Record 'Restored the original QuietHours key, NFPEnabled presence, kind and value before uninstall.'
            } catch {
                $focusRestoreError = $_
                Record "Focus fixture restoration failed: $($_.Exception.Message)"
            }
        }
        if ($staged -and !$staged.HasExited) {
            $staged.Kill($true)
            $staged.WaitForExit()
        }
        $ownedId = if ($app -and !$app.HasExited) { $app.Id } else { 0 }
        Assert-NoOtherApp $ownedId
        $runningAtUninstall = $app -and !$app.HasExited
        $uninstall = Start-Process -FilePath $uninstallCopy -ArgumentList "/S _?=$installDir" -PassThru
        Record "Invoked the silent uninstaller. Installed process running: $runningAtUninstall."
        Wait-Nsis 'Silent uninstall' $uninstall 90
        if ($app -and !$app.WaitForExit(10000)) { throw 'Installed product process survived uninstall.' }
        if (Test-Path -LiteralPath $product) { throw 'Installed product executable survived uninstall.' }
        Assert-NoOtherApp 0
        Record 'Verified removal of the installed executable and absence of the product process.'
    }
    if ($focusRestoreError) { throw $focusRestoreError }
    if (!$runningAtUninstall) { throw 'Product exited before silent uninstall began.' }
} catch {
    Record "FAIL: $($_.Exception.Message)"
    throw
}
