@echo off
REM Face recognition ke liye model files download karta hai (sirf ek baar chalana hai)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $d='frontend\public\models'; New-Item -ItemType Directory -Force $d | Out-Null; $b='https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master/weights/'; foreach($f in 'tiny_face_detector_model-weights_manifest.json','tiny_face_detector_model-shard1','face_landmark_68_model-weights_manifest.json','face_landmark_68_model-shard1','face_recognition_model-weights_manifest.json','face_recognition_model-shard1','face_recognition_model-shard2'){ $p=Join-Path $d $f; if(-not (Test-Path $p)){ Write-Host ('Downloading '+$f); Invoke-WebRequest ($b+$f) -OutFile $p } else { Write-Host ('Already there: '+$f) } }; Write-Host ''; Write-Host 'Done. Files:'; Get-ChildItem $d | Select-Object Name, Length"
echo.
pause
