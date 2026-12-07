# Temporarily redirect only the Downloads known folder on a disposable hosted VM.
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {
    throw 'Requires a GitHub-hosted disposable Windows runner.'
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GlanceTestKnownFolder {
    private static Guid Downloads = new Guid("374DE290-123F-4565-9164-39C4925E467B");

    [DllImport("shell32.dll")]
    private static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHSetKnownFolderPath(ref Guid id, uint flags, IntPtr token, string path);

    public static string Read() {
        IntPtr path;
        // DONT_VERIFY can recover the original setting even if its directory is absent.
        int result = SHGetKnownFolderPath(ref Downloads, 0x4000, IntPtr.Zero, out path);
        try {
            Marshal.ThrowExceptionForHR(result);
            return Marshal.PtrToStringUni(path);
        } finally { Marshal.FreeCoTaskMem(path); }
    }
    public static void Set(string path) {
        // This sets the path only. No copy/move/redirect-content operation is requested.
        Marshal.ThrowExceptionForHR(SHSetKnownFolderPath(ref Downloads, 0, IntPtr.Zero, path));
    }
}
'@

$original = [GlanceTestKnownFolder]::Read()
if (![IO.Path]::IsPathFullyQualified($original)) { throw 'Unable to save the original Windows Downloads folder.' }
$dir = New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP ("glance-download-check-" + [guid]::NewGuid()))
$previousFixture = $env:GLANCE_REDIRECTED_DOWNLOAD_FIXTURE
$testName = 'monitoring::downloads::redirected::snapshot_and_poll_follow_the_redirected_folder'
try {
    [IO.File]::WriteAllText((Join-Path $dir.FullName 'first.part'), 'first')
    [GlanceTestKnownFolder]::Set($dir.FullName)
    if ([GlanceTestKnownFolder]::Read() -ne $dir.FullName) { throw 'The Shell did not report the redirected location.' }
    $env:GLANCE_REDIRECTED_DOWNLOAD_FIXTURE = $dir.FullName
    $output = cargo test --locked --manifest-path src-tauri/Cargo.toml --lib $testName -- --exact --ignored
    $code = $LASTEXITCODE
    $output | Write-Output
    if ($code -ne 0 -or !($output -match 'test result: ok\. 1 passed; 0 failed;')) {
        throw 'The redirected download snapshot and monitor check did not pass.'
    }
} finally {
    $env:GLANCE_REDIRECTED_DOWNLOAD_FIXTURE = $previousFixture
    [GlanceTestKnownFolder]::Set($original)
    if ([GlanceTestKnownFolder]::Read() -ne $original) { throw 'Windows Downloads restoration failed.' }
    foreach ($name in 'first.part', 'second.crdownload', 'first.txt', 'second.txt') {
        [IO.File]::Delete((Join-Path $dir.FullName $name))
    }
    # Delete only an empty directory. The hosted VM disposes of any unrelated entry.
    if ([IO.Directory]::GetFileSystemEntries($dir.FullName).Length -eq 0) {
        [IO.Directory]::Delete($dir.FullName)
    }
    Write-Host 'Verified restoration of the original Shell Downloads location.'
}
