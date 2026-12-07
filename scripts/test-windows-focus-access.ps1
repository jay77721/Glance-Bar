# Exercise the production reader and Stop operation against disposable keys.
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'This test requires Windows.' }
$id = [Guid]::NewGuid().ToString('N')
$root = "HKCU:\Software\GlanceBarFocusTest-$id"
$previousId = $env:GLANCE_FOCUS_TEST_ID
$aclKey = $null
$denyApplied = $false
New-Item -Path $root -ErrorAction Stop | Out-Null
try {
    foreach ($name in 'Writable', 'ReadOnly', 'MissingValue', 'MalformedValue') {
        New-Item -Path (Join-Path $root $name) | Out-Null
    }
    foreach ($name in 'Writable', 'ReadOnly') {
        New-ItemProperty -Path (Join-Path $root $name) -Name NFPEnabled -PropertyType DWord -Value 1 | Out-Null
    }
    $malformed = Join-Path $root MalformedValue
    New-ItemProperty -Path $malformed -Name NFPEnabled -PropertyType DWord -Value 2 | Out-Null

    # Hold only ACL rights across the test so restoring the rule never needs SetValue.
    $rights = [System.Security.AccessControl.RegistryRights]::ReadPermissions -bor
        [System.Security.AccessControl.RegistryRights]::ChangePermissions
    $aclKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(
        "Software\GlanceBarFocusTest-$id\ReadOnly",
        [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, $rights)
    if ($null -eq $aclKey) { throw 'Cannot prepare the read-only Focus fixture.' }
    $acl = $aclKey.GetAccessControl([System.Security.AccessControl.AccessControlSections]::Access)
    $denySetValue = [System.Security.AccessControl.RegistryAccessRule]::new(
        [System.Security.Principal.WindowsIdentity]::GetCurrent().User,
        [System.Security.AccessControl.RegistryRights]::SetValue,
        [System.Security.AccessControl.AccessControlType]::Deny)
    $acl.AddAccessRule($denySetValue)
    $aclKey.SetAccessControl($acl)
    $denyApplied = $true
    Write-Host 'Installed a deny-SetValue rule on the disposable read-only Focus key.'

    $env:GLANCE_FOCUS_TEST_ID = $id
    $test = 'commands::focus::windows::tests::observes_access_and_stops_only_an_existing_writable_setting'
    $log = cargo test --locked --manifest-path src-tauri/Cargo.toml --lib $test -- --exact --ignored
    $exitCode = $LASTEXITCODE
    $log | Write-Output
    if ($exitCode -ne 0 -or !($log -match 'test result: ok\. 1 passed; 0 failed;')) {
        throw 'The Windows Focus access test did not pass.'
    }
    if (Test-Path -LiteralPath (Join-Path $root MissingKey)) { throw 'Stop created a missing key.' }
    if ((Get-Item -LiteralPath (Join-Path $root MissingValue)).GetValueNames() -contains 'NFPEnabled') {
        throw 'Stop created a missing value.'
    }
    if ((Get-ItemPropertyValue -LiteralPath $malformed -Name NFPEnabled) -ne 2) {
        throw 'Stop changed a malformed setting.'
    }
    Write-Host 'Verified writable, read-only, absent and malformed Windows Focus settings.'
} finally {
    $env:GLANCE_FOCUS_TEST_ID = $previousId
    try {
        if ($denyApplied) {
            $acl.RemoveAccessRuleSpecific($denySetValue)
            $aclKey.SetAccessControl($acl)
        }
    } finally {
        if ($null -ne $aclKey) { $aclKey.Dispose() }
        Remove-Item -LiteralPath $root -Recurse -Force
    }
}
