param([ValidateSet('Listen', 'Speak')][string]$Mode)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

if ($Mode -eq 'Listen') {
    $recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
        Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
    if (-not $recognizer) { throw 'Chinese Windows speech recognition is unavailable.' }

    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine $recognizer
    try {
        $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
        $engine.SetInputToDefaultAudioDevice()
        $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(8)
        $result = $engine.Recognize([TimeSpan]::FromSeconds(12))
        [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
        @{ text = if ($result) { $result.Text } else { '' } } | ConvertTo-Json -Compress
    } finally {
        $engine.Dispose()
    }
    return
}

$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$answer = $reader.ReadToEnd()
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$wave = [IO.MemoryStream]::new()
try {
    $voice = $speaker.GetInstalledVoices() | Where-Object {
        $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN'
    } | Select-Object -First 1
    if ($voice) { $speaker.SelectVoice($voice.VoiceInfo.Name) }
    $speaker.SetOutputToWaveStream($wave)
    $speaker.Speak($answer)
    $speaker.SetOutputToNull()
    $sound = $wave.ToArray()
    [Console]::OpenStandardOutput().Write($sound, 0, $sound.Length)
} finally {
    $speaker.Dispose()
    $wave.Dispose()
    $reader.Dispose()
}
