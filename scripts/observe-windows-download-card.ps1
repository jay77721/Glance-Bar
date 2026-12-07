# Read only the UIA subtree rooted at the already verified installed product's HWND.
param(
    [Parameter(Mandatory)][int]$ProductId,
    [Parameter(Mandatory)][ValidateSet('resident','active','initial-active','single-active','ended')][string]$Expected,
    [switch]$RejectCompletion
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$uia = [System.Windows.Automation.AutomationElement]
$tree = [System.Windows.Automation.TreeScope]::Descendants
$all = [System.Windows.Automation.Condition]::TrueCondition
$clock = [Diagnostics.Stopwatch]::StartNew()
$previous = ''
do {
    $app = Get-Process -Id $ProductId -ErrorAction Stop
    if ($app.MainWindowHandle -ne [IntPtr]::Zero) {
        try {
            $root = $uia::FromHandle($app.MainWindowHandle)
            if ($root.Current.ProcessId -ne $ProductId) { throw 'Unexpected product window owner.' }
            $nodes = $root.FindAll($tree, $all)
            $names = [Collections.Generic.List[string]]::new()
            foreach ($node in $nodes) {
                $names.Add($node.Current.Name)
            }
            $text = $names -join "`n"
            $state = [ordered]@{
                nodes = $nodes.Count
                resident = ($text -match 'CPU' -and $text -match 'Memory|内存')
                single = $names -contains 'Downloading'
                notFound = ($text -match 'Page not found|页面不存在|未找到页面')
                two = $names -contains '2 downloads'
                ended = $names -contains 'Download ended'
                completed = ($names -contains 'Download complete' -or $names -contains 'Saved to Downloads')
                indeterminate = ($names -contains 'Download progress unavailable' -or $names -contains '下载进度不可用')
                # Window chrome may expose unrelated buttons. Match only transport actions.
                controls = @($names | Where-Object { $_ -in @('Pause download','Resume download','Cancel download','暂停下载','恢复下载','继续下载','取消下载') }).Count
            }
            $line = $state | ConvertTo-Json -Compress
            if ($line -ne $previous) { Write-Host "$Expected observation $line"; $previous = $line }
            if ($RejectCompletion -and ($state.completed -or $state.controls)) {
                throw 'The installed product claimed completion or exposed download controls during the cancellation scenario.'
            }
            if ($Expected -eq 'single-active' -and $state.single -and !$state.two -and $state.indeterminate -and !$state.controls) { exit 0 }
            if ($Expected -eq 'resident' -and $state.resident -and !$state.single -and !$state.two -and !$state.ended) { exit 0 }
            if ($Expected -eq 'initial-active' -and ($state.resident -or $state.single -or $state.ended -or $state.notFound)) {
                throw 'The first observed card did not show the two held transfers.'
            }
            if ($Expected -in @('active','initial-active') -and $state.two -and $state.indeterminate -and !$state.controls) { exit 0 }
            if ($Expected -eq 'ended' -and $state.ended -and !$state.two -and !$state.controls) { exit 0 }
        } catch [System.Windows.Automation.ElementNotAvailableException] {
            # A changing card can replace the object during a read.
        }
    }
    Start-Sleep -Milliseconds 200
} while ($clock.Elapsed.TotalSeconds -lt 25)
throw "Installed product did not show expected state $Expected."
