# SenseVoice-Small Model Downloader for Sherpa-ONNX Android
# Run from project root: powershell -ExecutionPolicy Bypass -File scripts\download-sensevoice.ps1

$modelDir = 'android\app\src\main\assets\models\sherpa-onnx-sense-voice-small'
$url = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-small.tar.bz2'
$tempFile = 'sensevoice.tar.bz2'

Write-Host "Creating directory: $modelDir" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null

Write-Host "Downloading SenseVoice-Small model (~50 MB)..." -ForegroundColor Cyan
try {
    Invoke-WebRequest -Uri $url -OutFile $tempFile -UseBasicParsing
    Write-Host "Download complete. Extracting..." -ForegroundColor Green
    
    # Try tar (Windows 10+)
    try {
        tar -xjf $tempFile -C $modelDir --strip-components=1
    } catch {
        # Fallback to 7zip if available
        if (Get-Command 7z -ErrorAction SilentlyContinue) {
            7z x $tempFile -o$modelDir -y
            # Move files up one level if needed
            $extracted = Get-ChildItem $modelDir -Directory | Select-Object -First 1
            if ($extracted) {
                Get-ChildItem $extracted.FullName | Move-Item -Destination $modelDir -Force
                Remove-Item $extracted.FullName -Recurse -Force
            }
        } else {
            throw "Neither tar nor 7z available for extraction. Install 7-Zip or use Windows 10+ tar."
        }
    }
    
    Write-Host "Verifying files..." -ForegroundColor Green
    $files = @('model.onnx', 'tokens.txt', 'itn.fst')
    $allOk = $true
    foreach ($f in $files) {
        $path = Join-Path $modelDir $f
        if (Test-Path $path) {
            $size = (Get-Item $path).Length / 1MB
            Write-Host ("  OK {0} ({1:N2} MB)" -f $f, $size) -ForegroundColor Green
        } else {
            Write-Host ("  MISSING: {0}" -f $f) -ForegroundColor Red
            $allOk = $false
        }
    }
    
    Remove-Item $tempFile -Force -ErrorAction SilentlyContinue
    
    if ($allOk) {
        Write-Host "Model successfully installed!" -ForegroundColor Cyan
        Write-Host "Location: $modelDir" -ForegroundColor Gray
    } else {
        Write-Host "Some files missing!" -ForegroundColor Red
        exit 1
    }
} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    Write-Host "Manual download: $url" -ForegroundColor Yellow
    Write-Host "Extract and place in: $modelDir" -ForegroundColor Yellow
    exit 1
}