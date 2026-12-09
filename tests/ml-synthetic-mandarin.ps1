param([string]$Destination)
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voice=$synth.GetInstalledVoices()|Where-Object { $_.VoiceInfo.Culture.Name -eq 'zh-CN' }|Select-Object -First 1
  if (!$voice) { throw 'No Mandarin voice is installed.' }
  $synth.SelectVoice($voice.VoiceInfo.Name)
  $format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
  $synth.SetOutputToWaveFile($Destination,$format)
  $synth.Speak('今天天气很好。我们正在测试语音识别。')
}finally{$synth.Dispose()}
