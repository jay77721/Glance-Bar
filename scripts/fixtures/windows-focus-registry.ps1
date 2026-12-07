# The disposable Windows guest runs both the tester and Glance Bar under the same HKCU.
$FocusRegistryPath = 'Software\Microsoft\Windows\CurrentVersion\QuietHours'
$FocusValueName = 'NFPEnabled'

function Get-FocusRegistrySnapshot {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($FocusRegistryPath)
    try {
        $hasValue = $null -ne $key -and $key.GetValueNames() -contains $FocusValueName
        $kind = $null
        $value = $null
        if ($hasValue) {
            $kind = $key.GetValueKind($FocusValueName)
            $value = $key.GetValue($FocusValueName, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        }
        [pscustomobject]@{
            HadKey = $null -ne $key
            HadValue = $hasValue
            Kind = $kind
            Value = $value
        }
    } finally { if ($key) { $key.Dispose() } }
}

function Clear-FocusFixtureValue {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($FocusRegistryPath, $true)
    try { if ($key) { $key.DeleteValue($FocusValueName, $false) } }
    finally { if ($key) { $key.Dispose() } }
}

function Restore-FocusRegistrySnapshot($original) {
    if ($original.HadValue) {
        $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($FocusRegistryPath)
        try { $key.SetValue($FocusValueName, $original.Value, $original.Kind) } finally { $key.Dispose() }
    } else {
        Clear-FocusFixtureValue
        if (!$original.HadKey) {
            # A new value or subkey belongs to another process. Never delete it recursively.
            $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($FocusRegistryPath)
            if ($key) {
                try { $empty = !$key.SubKeyCount -and !$key.ValueCount } finally { $key.Dispose() }
                if ($empty) { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($FocusRegistryPath, $false) }
            }
        }
    }
    $actual = Get-FocusRegistrySnapshot
    $equalValue = [Collections.StructuralComparisons]::StructuralEqualityComparer.Equals($actual.Value, $original.Value)
    if ($actual.HadKey -ne $original.HadKey -or $actual.HadValue -ne $original.HadValue -or $actual.Kind -ne $original.Kind -or !$equalValue) {
        throw 'QuietHours key/value state differed from the initial snapshot after restoration.'
    }
}
