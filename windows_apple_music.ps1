# Play an exact song from the installed Apple Music app's accessible search UI.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$request = ConvertFrom-Json -InputObject ([Console]::ReadLine())
$app = Get-Process -Name AppleMusic -ErrorAction SilentlyContinue | Where-Object MainWindowHandle | Select-Object -First 1
if (-not $app) { exit 1 }
$root = [Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
$descendants = [Windows.Automation.TreeScope]::Descendants
$invoke = [Windows.Automation.InvokePattern]::Pattern
$nameProperty = [Windows.Automation.AutomationElement]::NameProperty

function Find-Control($Parent, $Type) {
    $scope = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $Type)
    $Parent.FindAll($descendants, $scope) | Where-Object { -not $_.Current.IsOffscreen }
}

function Wait-Control([scriptblock] $Find, [int] $Milliseconds) {
    $expires = [Diagnostics.Stopwatch]::StartNew()
    do {
        $element = & $Find
        if ($element) { return $element }
        Start-Sleep -Milliseconds 120
    } while ($expires.ElapsedMilliseconds -lt $Milliseconds)
    return $null
}

function Search-Song([string] $Title, [string] $Artist) {
    $edit.SetFocus()
    $search.SetValue($Title)
    $label = '^' + [regex]::Escape($Title) + '\s+(?:\u6b4c\u66f2|Song|Track)\s*[\u00b7\u2022]\s*'
    $suggestion = Wait-Control {
        Find-Control $root ([Windows.Automation.ControlType]::ListItem) | Where-Object {
            $_.Current.Name -match $label -and (-not $Artist -or $_.Current.Name.Substring($Matches[0].Length) -ieq $Artist)
        } | Select-Object -First 1
    } 1250
    if ($suggestion) { $suggestion.GetCurrentPattern($invoke).Invoke() }
    return [bool] $suggestion
}

$editId = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty, 'TextBox')
$edit = $root.FindFirst($descendants, $editId)
if (-not $edit -or -not (New-Object -ComObject WScript.Shell).AppActivate($app.Id)) { exit 1 }
$search = $edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
$title = [string] $request.query
if (-not (Search-Song $title '')) {
    $parts = $title -split '\u7684', 2
    if ($parts.Count -ne 2 -or -not $parts[0] -or -not $parts[1]) { exit 1 }
    $title = $parts[1].Trim()
    if (-not (Search-Song $title $parts[0].Trim())) { exit 1 }
}

$trackName = '^(?:\u97f3\u8f68|Track)\s+\d+\s+' + [regex]::Escape($title) + '(?:\s|$)'
$exactText = [Windows.Automation.PropertyCondition]::new($nameProperty, $title, [Windows.Automation.PropertyConditionFlags]::IgnoreCase)
$track = Wait-Control {
    Find-Control $root ([Windows.Automation.ControlType]::ListItem) | Where-Object {
        $_.Current.Name -match $trackName -and $_.FindFirst($descendants, $exactText)
    } | Select-Object -First 1
} 1250
if (-not $track) { exit 1 }

$menuButton = Find-Control $track ([Windows.Automation.ControlType]::Button) | Where-Object {
    $_.Current.Name -match '^(?:More|\u66f4\u591a)(?:\s|$)'
} | Select-Object -First 1
if (-not $menuButton) { exit 1 }
$menuButton.GetCurrentPattern($invoke).Invoke()
$playName = '^(?:Play|\u64ad\u653e)\s*[\u201c\u2018"'']?' + [regex]::Escape($title) + '[\u201d\u2019"'']?$'
$play = Wait-Control {
    Find-Control $root ([Windows.Automation.ControlType]::MenuItem) | Where-Object {
        $_.Current.Name.Trim() -match $playName
    } | Select-Object -First 1
} 700
if (-not $play) { exit 1 }
$play.GetCurrentPattern($invoke).Invoke()
[Console]::WriteLine('played')
