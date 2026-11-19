param(
  [string]$Base = 'http://127.0.0.1:4748',
  [string]$Root = 'D:\HHAIStudio-qa\build-043',
  [string]$Install = "$env:LOCALAPPDATA\Programs\HHAIStudio-043"
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$key = (Get-Content "$env:USERPROFILE\.hhai-studio\run.json" -Raw | ConvertFrom-Json).key
if (-not $key) { throw 'run.json 里没有 key' }
$H = @{ 'x-studio-key' = $key }
$proj = Join-Path $Root 'proj\t5-verify'
$ev = Join-Path $Root 'evidence'
$ff = Join-Path $Install 'resources\runtime\ffmpeg\ffmpeg.exe'
$out = [System.Collections.Generic.List[string]]::new()
$fail = 0
function Note($s) { $out.Add($s); Write-Host $s }

function Post($path, $body, $timeoutSec = 180) {
  $json = $body | ConvertTo-Json -Depth 8 -Compress
  return Invoke-RestMethod -Uri "$Base$path" -Method Post -Headers $H -ContentType 'application/json' -Body $json -TimeoutSec $timeoutSec
}
function TryPost($path, $body, $timeoutSec = 180) {
  try { $r = Post $path $body $timeoutSec; return @{ ok = $true; data = $r; status = 200 } }
  catch {
    $code = 0; $data = $null; $raw = $_.Exception.Message
    $resp = $_.Exception.Response
    if ($resp) {
      $code = [int]$resp.StatusCode
      $bodyText = $_.ErrorDetails.Message
      if (-not $bodyText) { try { $bodyText = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd() } catch { } }
      if ($bodyText) { $raw = $bodyText; try { $data = $bodyText | ConvertFrom-Json } catch { $data = $null } }
    }
    return @{ ok = $false; data = $data; status = $code; raw = $raw }
  }
}
function ProjFile($rel) { return (Join-Path $proj $rel.Replace('/', '\')) }
function Check($name, $ok, $detail) {
  if ($ok) { Note "[PASS] $name —— $detail" } else { Note "[FAIL] $name —— $detail"; $script:fail++ }
}

# 1) project
New-Item -ItemType Directory -Force -Path $proj, "$proj\assets\audio", "$proj\assets\image", "$proj\assets\video", $ev | Out-Null
$mk = TryPost '/api/projects' @{ name = 't5-verify-043'; path = $proj }
if ($mk.ok -or $mk.status -eq 409) { Check 'P0 建/复用项目' $true "path=$proj status=$($mk.status)" }
else { Check 'P0 建/复用项目' $false ($mk | ConvertTo-Json -Depth 4 -Compress); }

# 2) media
Copy-Item 'D:\HHAIStudio-qa\build-042\evidence\H1-voice.wav' "$proj\assets\audio\t5-sample.wav" -Force
& $ff -y -v error -f lavfi -i 'color=c=white:s=512x512:d=1' -vf 'drawbox=x=160:y=160:w=192:h=192:color=red@1:t=fill' -frames:v 1 "$proj\assets\image\t5-circle.png"
& $ff -y -v error -f lavfi -i 'testsrc=size=640x360:rate=30:duration=2' -pix_fmt yuv420p "$proj\assets\video\t5.mp4"
Check 'P1 素材就位' ((Test-Path "$proj\assets\image\t5-circle.png") -and (Test-Path "$proj\assets\video\t5.mp4")) 'circle.png + t5.mp4'

# 3) H1 clone
$h1 = TryPost '/api/voices' @{ folder = $proj; name = 't5-voice-043'; reference = 'assets/audio/t5-sample.wav'; model = 'moss_tts_nano' } 240
$vid = $null
if ($h1.ok) { $vid = $h1.data.voice.id }
Check 'H1 克隆音色' ($h1.ok -and $vid) ("id=$vid msg=" + $(if (-not $h1.ok) { $h1.raw } else { '' }))

# 4) A1 tts
$a1 = $null
if ($vid) { $a1 = TryPost '/api/local-models/generate' @{ folder = $proj; verb = 'tts'; text = '这是零四三版本的配音验收。'; voice = $vid; voiceId = $vid; model = 'moss_tts_nano' } 300 }
$ok1 = $a1.ok -and $a1.data.path
if ($ok1) { Copy-Item (ProjFile $a1.data.path) "$ev\A1-tts.wav" -Force }
Check 'A1 tts 生成' $ok1 ("path=" + $(if ($a1.data) { $a1.data.path } else { $a1.raw }))

# 5) A2 sfx
$sfxModel = 'scan:' + [uri]::EscapeDataString('F:\HHMXK\YX\StableAudio-GGUF\stable-audio-3-small-sfx-q8_0.gguf')
$a2 = TryPost '/api/local-models/generate' @{ folder = $proj; verb = 'sfx'; prompt = 'heavy metal door slam'; seconds = 5; model = $sfxModel } 300
$ok2 = $a2.ok -and $a2.data.path
if ($ok2) { Copy-Item (ProjFile $a2.data.path) "$ev\A2-sfx.wav" -Force }
Check 'A2 sfx 生成' $ok2 ("path=" + $(if ($a2.data) { $a2.data.path } else { $a2.raw }))

# 6) A3 music ace_step
$ace = 'scan:' + [uri]::EscapeDataString('F:\HHMXK\YY\ACE-Step1.5-GGUF\turbo\ace-step-1.5-turbo-q8_0.gguf')
$a3 = TryPost '/api/local-models/generate' @{ folder = $proj; verb = 'music'; prompt = 'warm piano, soft strings, calm'; seconds = 6; model = $ace } 300
$ok3 = $a3.ok -and $a3.data.path
if ($ok3) { Copy-Item (ProjFile $a3.data.path) "$ev\A3-music.wav" -Force }
Check 'A3 music ace_step' $ok3 ("path=" + $(if ($a3.data) { $a3.data.path } else { $a3.raw }))

# 6b) yue2 without style → 400 bad-request (F1)
$yue = 'scan:' + [uri]::EscapeDataString('F:\HHMXK\YY\Yue2-3B-GGUF\yue2-3b-q8_0.gguf')
$a3b = TryPost '/api/local-models/generate' @{ folder = $proj; verb = 'music'; prompt = '一段温柔的歌'; seconds = 6; model = $yue } 120
$ok3b = (-not $a3b.ok) -and $a3b.status -eq 400 -and $a3b.data.code -eq 'bad-request' -and $a3b.data.action
Check 'A3b yue2 缺 style 前置 400' $ok3b ("status=$($a3b.status) action=" + $(if ($a3b.data) { $a3b.data.action } else { $a3b.raw }))

# 7) A4 get cutout
$a4 = TryPost '/api/get' @{ folder = $proj; verb = 'cutout'; args = @{ src = 'assets/image/t5-circle.png'; out = 't5-circle-cut' } } 300
$ok4 = $a4.ok -and $a4.data.ok -and (Test-Path (Join-Path $proj 'assets\image\t5-circle-cut.png'))
if ($ok4) { Copy-Item (Join-Path $proj 'assets\image\t5-circle-cut.png') "$ev\A4-cutout.png" -Force }
Check 'A4 图片抠图' $ok4 ("ok=" + $(if ($a4.data) { $a4.data.ok } else { $a4.raw }))

# 8) R4 video cutout
$r4 = TryPost '/api/cutout' @{ folder = $proj; src = 'assets/video/t5.mp4'; at = 1 } 300
$okR4 = $r4.ok -and $r4.data.src
if ($okR4) { Copy-Item (ProjFile $r4.data.src) "$ev\R4-video-cutout.png" -Force }
Check 'R4 视频当前帧抠图' $okR4 ("src=" + $(if ($r4.data) { $r4.data.src } else { $r4.raw }))

# 9) H3 failure injection (missing weights)
$h3 = TryPost '/api/local-models/generate' @{ folder = $proj; verb = 'tts'; text = '失败注入'; voice = $vid; voiceId = $vid; weights = 'F:\不存在\missing-tts.gguf' } 120
$okH3 = (-not $h3.ok) -and $h3.status -ge 400
Check 'H3 缺权重失败可读' $okH3 ("status=$($h3.status) msg=" + $(if ($h3.data) { $h3.data.error } else { $h3.raw }))

Note ''
Note "SUMMARY PASS=$(@($out | Where-Object { $_ -match '^\[PASS\]' }).Count) FAIL=$fail"
$out | Set-Content (Join-Path $Root 'record\t5-043-api.txt') -Encoding utf8
if ($fail -gt 0) { exit 1 } else { exit 0 }
