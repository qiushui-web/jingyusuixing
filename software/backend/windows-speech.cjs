const { spawn } = require('node:child_process')

const program = Buffer.from(String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$speech = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$bytes = [IO.MemoryStream]::new()
try {
  $voice = $speech.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1
  if (!$voice) { exit 2 }
  $speech.SelectVoice($voice.VoiceInfo.Name)
  $speech.Rate = $request.rate
  $speech.Volume = $request.volume
  $speech.SetOutputToWaveStream($bytes)
  $speech.Speak([string]$request.text)
  $speech.SetOutputToNull()
  [Console]::Write([Convert]::ToBase64String($bytes.ToArray()))
} finally {
  $speech.Dispose()
  $bytes.Dispose()
}
`, 'utf16le').toString('base64')

function synthesize(payload) {
  if (process.platform !== 'win32') return Promise.reject(new Error('WINDOWS_VOICE_UNAVAILABLE'))
  const request = {
    text: String(payload.text || '').slice(0, 1500),
    rate: Math.max(-8, Math.min(8, Math.round(((Number(payload.speed) || 1) - 1) * 5))),
    volume: Math.max(0, Math.min(100, Math.round((Number(payload.volume ?? 1) || 0) * 100)))
  }
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', program], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, timeout: 12000
    })
    const base64 = []
    child.stdout.setEncoding('ascii')
    child.stdout.on('data', chunk => base64.push(chunk))
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', (code) => {
      const audioBase64 = base64.join('')
      if (code !== 0 || !audioBase64.startsWith('UklGR')) {
        reject(new Error('WINDOWS_VOICE_UNAVAILABLE'))
        return
      }
      resolve({ audioBase64, ext: 'wav', provider: 'windows-system-voice', delivery: 'base64' })
    })
    child.stdin.end(JSON.stringify(request), 'utf8')
  })
}

module.exports = { synthesize }
