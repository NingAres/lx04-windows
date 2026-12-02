# Exchange one JSON object per line with the Windows host process.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
$mediaType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime]
$streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
    $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$sha = [Security.Cryptography.SHA256]::Create()
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsStream' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1

function Read-Operation($Operation, [type] $Type) {
    $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
    if (-not $task.Wait(1200)) { throw 'Media operation timed out.' }
    return $task.Result
}

function Find-AppleWindow {
    Get-Process -Name AppleMusic -ErrorAction SilentlyContinue |
        Where-Object MainWindowHandle | Select-Object -First 1
}

function Set-MediaPosition($Row, [double] $Seconds) {
    if ($Seconds -lt 0 -or $Seconds -gt $Row.Info.duration) { return $false }
    if ($Row.NativeSeek) {
        $ticks = [long]($Row.StartTicks + [Math]::Round($Seconds * [TimeSpan]::TicksPerSecond))
        return Read-Operation ($Row.Session.TryChangePlaybackPositionAsync($ticks)) ([bool])
    }
    if (-not $Row.AppleWindow) { return $false }
    # Apple Music for Windows exposes its scrubber through accessibility instead of SMTC.
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $root = [Windows.Automation.AutomationElement]::FromHandle($Row.AppleWindow.MainWindowHandle)
    $byId = [Windows.Automation.PropertyCondition]::new(
        [Windows.Automation.AutomationElement]::AutomationIdProperty, 'LCDScrubber')
    $slider = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $byId)
    $range = $null
    if (-not $slider -or -not $slider.Current.IsEnabled -or
        -not $slider.TryGetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern, [ref]$range)) { return $false }
    $value = $range.Current
    if ($value.IsReadOnly -or [Math]::Abs($value.Maximum - $value.Minimum - $Row.Info.duration) -gt 2) { return $false }
    $range.SetValue([Math]::Min($value.Maximum, $value.Minimum + $Seconds))
    return $true
}

function Read-Sessions {
    $current = $manager.GetCurrentSession()
    $counts = @{}
    foreach ($session in $manager.GetSessions()) {
        $source = $session.SourceAppUserModelId
        $counts[$source] = 1 + $counts[$source]
        $playback = $session.GetPlaybackInfo()
        $status = [string] $playback.PlaybackStatus
        if ($status -notin @('Playing', 'Paused', 'Stopped')) { continue }
        try { $media = Read-Operation ($session.TryGetMediaPropertiesAsync()) $mediaType }
        catch { continue }
        $timeline = $session.GetTimelineProperties()
        $position = ($timeline.Position - $timeline.StartTime).TotalSeconds
        if ($status -eq 'Playing' -and $timeline.LastUpdatedTime -gt [DateTimeOffset]::MinValue) {
            $position += [Math]::Max(0, ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds)
        }
        $duration = ($timeline.EndTime - $timeline.StartTime).TotalSeconds
        $controls = $playback.Controls
        $appleWindow = if ($duration -gt 0 -and -not $controls.IsPlaybackPositionEnabled -and
                          $source -like 'AppleInc.AppleMusicWin_*') { Find-AppleWindow }
        $row = @{
            id = $source + ':' + $counts[$source]; source = $source
            current = ($counts[$source] -eq 1 -and $source -ceq $current.SourceAppUserModelId)
            title = $media.Title; artist = $media.Artist; album = $media.AlbumTitle
            artwork = [bool] $media.Thumbnail; status = $status
            position = [Math]::Max(0, [Math]::Min($position, $duration)); duration = [Math]::Max(0, $duration)
            actions = @{
                play = $controls.IsPlayEnabled; pause = $controls.IsPauseEnabled
                previous = $controls.IsPreviousEnabled; next = $controls.IsNextEnabled
                seek = ($duration -gt 0 -and ($controls.IsPlaybackPositionEnabled -or $appleWindow))
            }
        }
        $details = ConvertTo-Json -Compress -InputObject @($source, $media.Title, $media.Artist, $media.AlbumTitle, $duration)
        $row.revision = [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($details)))
        [pscustomobject] @{ Info = $row; Session = $session; Thumbnail = $media.Thumbnail
            StartTicks = $timeline.StartTime.Ticks; NativeSeek = $controls.IsPlaybackPositionEnabled; AppleWindow = $appleWindow }
    }
}

function Read-Cover($Thumbnail) {
    if (-not $Thumbnail) { return $null }
    $random = Read-Operation ($Thumbnail.OpenReadAsync()) $streamType
    $stream = $asStream.Invoke($null, [object[]] @(,$random))
    $buffer = [IO.MemoryStream]::new()
    try {
        if ($stream.Length -lt 12 -or $stream.Length -gt 2000000) { return $null }
        $stream.CopyTo($buffer)
        $bytes = $buffer.ToArray()
        $type = if ($bytes[0] -eq 255 -and $bytes[1] -eq 216) { 'image/jpeg' }
                elseif ($bytes[0] -eq 137 -and [Text.Encoding]::ASCII.GetString($bytes, 1, 3) -eq 'PNG') { 'image/png' }
                elseif ([Text.Encoding]::ASCII.GetString($bytes, 8, 4) -eq 'WEBP') { 'image/webp' }
        if ($type) { return @{ type = $type; data = [Convert]::ToBase64String($bytes) } }
    } finally { $buffer.Dispose(); $stream.Dispose() }
}

$manager = Read-Operation ($managerType::RequestAsync()) $managerType
$appleIcon = $null

function Read-AppleIcon {
    $app = Get-AppxPackage -Name AppleInc.AppleMusicWin | Select-Object -First 1
    if (-not $app) { return $null }
    $path = Join-Path $app.InstallLocation 'Images\Square44x44Logo.targetsize-64_altform-unplated.png'
    if (Test-Path -LiteralPath $path) { return [Convert]::ToBase64String([IO.File]::ReadAllBytes($path)) }
}

while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $request = ConvertFrom-Json -InputObject $line
        if ($request.op -eq 'apple-icon') {
            if (-not $appleIcon) { $appleIcon = Read-AppleIcon }
            [Console]::WriteLine((ConvertTo-Json -Compress @{ icon = $appleIcon }))
            continue
        }
        $sessions = @(Read-Sessions)
        $row = if ($request.apple) { $sessions | Where-Object { $_.Info.source -like 'AppleInc.AppleMusicWin_*' } | Select-Object -First 1 }
               else { $sessions | Where-Object { $_.Info.id -ceq $request.id -and $_.Info.revision -ceq $request.revision } | Select-Object -First 1 }
        $result = @{ ok = $false }
        if ($request.op -eq 'status') {
            $result = @{ sessions = @($sessions | ForEach-Object { $_.Info }) }
        } elseif ($row) {
            $action = [string] $request.op
            if ($action -eq 'cover') {
                $result = @{ cover = Read-Cover $row.Thumbnail }
            } elseif (($action -eq 'identify' -and $row.Info.title) -or
                      ($action -eq 'play' -and $row.Info.status -eq 'Playing') -or
                      ($action -eq 'pause' -and $row.Info.status -eq 'Paused')) {
                $result = @{ ok = $true; session = $row.Info }
            } elseif ($action -eq 'seek' -and $row.Info.actions.seek) {
                $result = @{ ok = (Set-MediaPosition $row $request.position); session = $row.Info }
            } elseif ($row.Info.actions[$action]) {
                $operation = switch ($action) {
                    'play' { $row.Session.TryPlayAsync() }
                    'pause' { $row.Session.TryPauseAsync() }
                    'previous' { $row.Session.TrySkipPreviousAsync() }
                    'next' { $row.Session.TrySkipNextAsync() }
                }
                $result = @{ ok = (Read-Operation $operation ([bool])); session = $row.Info }
            }
        }
        [Console]::WriteLine((ConvertTo-Json -Depth 6 -Compress $result))
    } catch {
        [Console]::Error.WriteLine($_.Exception.Message)
        [Console]::WriteLine('{"error":true}')
    }
}
