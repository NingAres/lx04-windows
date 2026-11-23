$ErrorActionPreference = 'Stop'

function Get-OptionalCim {
    param([string]$ClassName, [string]$Filter, [string]$Namespace = 'root/cimv2')
    try {
        $query = @{ClassName = $ClassName; Namespace = $Namespace; ErrorAction = 'Stop'}
        if ($Filter) { $query.Filter = $Filter }
        Get-CimInstance @query
    } catch {
        # Optional providers can be absent or inaccessible in a normal Windows session.
    }
}

$reading = @{
    clock_mhz = $null; clock_estimated = $false; power_w = $null; temp_c = $null
    temp_source = $null; acpi_zones = @()
}

function Get-AidaPackageTemperature {
    $mapping = $null
    $stream = $null
    try {
        $mapping = [IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting(
            'AIDA64_SensorValues', [IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
        $stream = $mapping.CreateViewStream(0, 0, [IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
        $buffer = New-Object byte[] ([int][math]::Min($stream.Length, 131072))
        $count = $stream.Read($buffer, 0, $buffer.Length)
        $raw = [Text.Encoding]::Default.GetString($buffer, 0, $count).Split([char]0)[0]
        foreach ($sensor in [regex]::Matches($raw, '<temp>(.*?)</temp>', 'Singleline,IgnoreCase')) {
            if ($sensor.Value -match '<(?:label)>\s*CPU Package\s*</label>|<id>TCPUPKG</id>') {
                if ($sensor.Value -match '<value>\s*(-?[0-9]+(?:[.,][0-9]+)?)\s*</value>') {
                    return [double]::Parse($Matches[1].Replace(',', '.'), [Globalization.CultureInfo]::InvariantCulture)
                }
            }
        }
    } catch [System.Management.Automation.MethodInvocationException] {
    } finally {
        if ($stream) { $stream.Dispose() }
        if ($mapping) { $mapping.Dispose() }
    }
    if (Get-Process aida64 -ErrorAction SilentlyContinue) {
        $exported = Get-ItemProperty 'HKCU:/Software/FinalWire/AIDA64/SensorValues' -ErrorAction SilentlyContinue
        if ($null -ne $exported.TCPUPKG) {
            $value = 0.0
            if ([double]::TryParse([string]$exported.TCPUPKG, [ref]$value)) { return $value }
        }
    }
}

$aidaTemperature = Get-AidaPackageTemperature
if ($null -ne $aidaTemperature -and $aidaTemperature -gt -30 -and $aidaTemperature -lt 150) {
    $reading.temp_c = [math]::Round($aidaTemperature, 1)
    $reading.temp_source = 'AIDA64 CPU Package'
}
$performance = Get-OptionalCim 'Win32_PerfFormattedData_Counters_ProcessorInformation' "Name='_Total'" |
    Select-Object -First 1
if ($null -ne $performance.PercentProcessorUtility) {
    $reading.cpu_percent = [math]::Min(100, $performance.PercentProcessorUtility)
} elseif ($null -ne $performance.PercentProcessorTime) {
    $reading.cpu_percent = [math]::Min(100, $performance.PercentProcessorTime)
}
if ($performance.ProcessorFrequency -gt 0 -and $performance.PercentProcessorPerformance -gt 0) {
    # Windows reports a nominal frequency and the mean actual/reference performance ratio.
    $reading.clock_mhz = [math]::Round($performance.ProcessorFrequency *
        $performance.PercentProcessorPerformance / 100)
    $reading.clock_estimated = $true
}

$memory = Get-OptionalCim 'Win32_PerfFormattedData_PerfOS_Memory' | Select-Object -First 1
if ($null -ne $memory.AvailableBytes) {
    $reading.memory_available = $memory.AvailableBytes
}

$systemDrive = [regex]::Escape($env:SystemDrive)
$physicalDisks = @(Get-OptionalCim 'Win32_PerfFormattedData_PerfDisk_PhysicalDisk' |
    Where-Object { $_.Name -match '^\d+(?:\s|$)' })
$systemDisk = $physicalDisks |
    Where-Object { $_.Name -match "(^|\s)$systemDrive(\s|$)" } | Select-Object -First 1
if ($null -ne $systemDisk.PercentIdleTime) {
    $reading.disk_activity = @{
        name = $systemDisk.Name
        active_percent = 100 - [math]::Min(100, $systemDisk.PercentIdleTime)
        read_bytes_per_sec = $systemDisk.DiskReadBytesPersec
        write_bytes_per_sec = $systemDisk.DiskWriteBytesPersec
    }
}

$diskVolumes = @{}
$volumeDisks = @{}
foreach ($link in Get-OptionalCim 'Win32_LogicalDiskToPartition') {
    $letter = $link.Dependent.DeviceID
    if ($link.Antecedent.DeviceID -match '^Disk #(\d+),' -and $letter) {
        $number = $Matches[1]
        $diskVolumes[$number] += @($letter)
        $volumeDisks[$letter] += @($number)
    }
}
$volumeInfo = @{}
foreach ($volume in Get-OptionalCim 'Win32_LogicalDisk' -Filter 'DriveType=3') {
    $volumeInfo[$volume.DeviceID] = $volume
}
$diskModels = @{}
foreach ($device in Get-OptionalCim 'Win32_DiskDrive') {
    if ($null -ne $device.Index -and $device.Model) {
        $diskModels[[string]$device.Index] = $device.Model.Trim()
    }
}
$reading.disks = @(
    foreach ($disk in $physicalDisks) {
        $number = ($disk.Name -split '\s+', 2)[0]
        $letters = @($diskVolumes[$number] | Sort-Object -Unique)
        if (-not $letters.Count -and $disk.Name -match '^[0-9]+\s+(.+)$') {
            $letters = @($Matches[1] -split '\s+' | Where-Object { $_ -match '^[A-Z]:$' })
        }
        $volumes = @($letters | ForEach-Object {
            if (@($volumeDisks[$_] | Select-Object -Unique).Count -le 1 -and
                $null -ne $volumeInfo[$_].FreeSpace) { $volumeInfo[$_] }
        })
        @{
            number = [int]$number
            model = $diskModels[$number]
            letters = $letters
            active_percent = $(if ($null -ne $disk.PercentIdleTime) {
                100 - [math]::Min(100, $disk.PercentIdleTime)
            })
            read_bytes_per_sec = $disk.DiskReadBytesPersec
            write_bytes_per_sec = $disk.DiskWriteBytesPersec
            free_bytes = $(if ($volumes.Count) { ($volumes.FreeSpace | Measure-Object -Sum).Sum })
            total_bytes = $(if ($volumes.Count) { ($volumes.Size | Measure-Object -Sum).Sum })
        }
    }
) | Sort-Object { $_.number }
$reading.disks = @($reading.disks)

$interfaces = @(Get-OptionalCim 'Win32_PerfFormattedData_Tcpip_NetworkInterface' |
    Where-Object { $_.Name -ne '_Total' -and $null -ne $_.BytesReceivedPersec -and
        $null -ne $_.BytesSentPersec } | ForEach-Object {
        @{ name = $_.Name; rx = $_.BytesReceivedPersec; tx = $_.BytesSentPersec }
    })
if ($interfaces.Count) {
    $reading.network = @{
        rx = ($interfaces.rx | Measure-Object -Sum).Sum
        tx = ($interfaces.tx | Measure-Object -Sum).Sum
        interfaces = $interfaces
    }
}

# Per-process counters share a physical engine. Task Manager uses the busiest engine.
$engines = @{}
foreach ($engine in Get-OptionalCim 'Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine') {
    if ($engine.Name -match '^pid_\d+_(luid_.+?_phys_\d+)_eng_(\d+)_') {
        $adapter = $Matches[1]
        $index = $Matches[2]
        if (-not $engines.ContainsKey($adapter)) { $engines[$adapter] = @{} }
        $engines[$adapter][$index] += [double]$engine.UtilizationPercentage
    }
}
$adapters = @(Get-OptionalCim 'Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory' |
    Where-Object { $_.Name -ne '_Total' })
$dedicated = @($adapters | Where-Object DedicatedUsage -gt 0)
if ($dedicated.Count -eq 1) {
    $adapter = $dedicated[0].Name
} elseif ($adapters.Count -eq 1) {
    $adapter = $adapters[0].Name
} elseif (-not $adapters.Count -and $engines.Count -eq 1) {
    $adapter = @($engines.Keys)[0]
} else {
    $adapter = $null
}
if ($adapter) {
    $reading.gpu = @{}
    if ($engines.ContainsKey($adapter)) {
        $busy = ($engines[$adapter].Values | Measure-Object -Maximum).Maximum
        $reading.gpu.percent = [math]::Min(100, $busy)
    } elseif ($engines.Count) {
        $reading.gpu.percent = 0
    }
    $adapterMemory = $adapters | Where-Object Name -eq $adapter | Select-Object -First 1
    if ($null -ne $adapterMemory.DedicatedUsage) {
        $reading.gpu.vram_used_mib = $adapterMemory.DedicatedUsage / 1MB
    }
}

$packages = @(Get-OptionalCim 'Win32_PerfFormattedData_PowerMeterCounter_EnergyMeter' |
    Where-Object { $_.Name -match '^RAPL_Package\d+_PKG$' -and $null -ne $_.Power })
if ($packages.Count) {
    $reading.power_w = [math]::Round(($packages | Measure-Object -Property Power -Sum).Sum / 1000, 1)
}

foreach ($sensorNamespace in 'root/LibreHardwareMonitor', 'root/OpenHardwareMonitor') {
    $sensors = @(Get-OptionalCim 'Sensor' -Namespace $sensorNamespace)
    $temperatures = @($sensors | Where-Object {
        $_.SensorType -eq 'Temperature' -and $null -ne $_.Value -and
        $_.Value -gt -30 -and $_.Value -lt 150
    })
    $temperature = $temperatures | Where-Object { $_.Name -eq 'CPU Package' } | Select-Object -First 1
    if (-not $temperature) {
        $temperature = $temperatures | Where-Object { $_.Name -match '^CPU \(Tctl/Tdie\)$|^CPU Die \(average\)$' } |
            Select-Object -First 1
    }
    if ($temperature) {
        if ($null -eq $reading.temp_c) {
            $reading.temp_c = [math]::Round($temperature.Value, 1)
            $reading.temp_source = $temperature.Name
        }
        if ($null -eq $reading.power_w) {
            $package = $sensors | Where-Object {
                $_.SensorType -eq 'Power' -and $_.Name -eq 'CPU Package' -and $null -ne $_.Value -and $_.Value -ge 0
            } | Select-Object -First 1
            if ($package) { $reading.power_w = [math]::Round($package.Value, 1) }
        }
        break
    }
}

$reading.acpi_zones = @(Get-OptionalCim 'Win32_PerfFormattedData_Counters_ThermalZoneInformation' |
    Where-Object { $_.HighPrecisionTemperature -ge 2300 -and $_.HighPrecisionTemperature -le 4230 } |
    ForEach-Object {
        @{ name = ($_.Name -split '\.')[-1]; temp_c = [math]::Round($_.HighPrecisionTemperature / 10 - 273.15, 1) }
    })
$reading | ConvertTo-Json -Depth 4 -Compress
