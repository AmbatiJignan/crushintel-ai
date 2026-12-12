<#
.SYNOPSIS
Unified launcher for CRUSHINTEL Full-Stack Application:
  1. Authoritative FastAPI Backend (:8000)
  2. 3D CrashWorld Engine (:5174)
  3. Next.js Primary Frontend (:3000)
#>

$ErrorActionPreference = "Stop"

$BackendDir = "d:\crashsentil-ai\CRASHINTEL\BACKEND\CrashSentinal_updated (2)\CrashSentinal_updated\CrashSentinalAI\backend"
$WorldDir = "d:\crashsentil-ai\CRASHINTEL\3d-crashworld (2)\3d-crashworld"
$FrontendDir = "d:\crashsentil-ai\CrashSentinal_updated\CrashSentinal_updated\CrashSentinalAI\frontend"

Write-Host "Starting CRUSHINTEL Services (Production Fast Mode)..." -ForegroundColor Cyan

if (-not (Test-Path (Join-Path $WorldDir "dist\index.html"))) {
  Write-Host "Building 3D CrashWorld production bundle..." -ForegroundColor Yellow
  Push-Location $WorldDir; npm run build; Pop-Location
}
if (-not (Test-Path (Join-Path $FrontendDir ".next\BUILD_ID"))) {
  Write-Host "Building Next.js production bundle..." -ForegroundColor Yellow
  Push-Location $FrontendDir; npm run build; Pop-Location
}

$pBackend = Start-Process -FilePath "python" -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8000" -WorkingDirectory $BackendDir -PassThru
$pWorld = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run preview -- --host 127.0.0.1 --port 5174 --strictPort" -WorkingDirectory $WorldDir -PassThru
$pFrontend = Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run start -- --hostname 127.0.0.1 --port 3000" -WorkingDirectory $FrontendDir -PassThru

Write-Host ""
Write-Host "CRUSHINTEL Services Started:" -ForegroundColor Green
Write-Host "  Primary UI (Next.js)        : http://127.0.0.1:3000/"
Write-Host "  3D World (Vite + Three.js)  : http://127.0.0.1:5174/"
Write-Host "  Authoritative API (FastAPI) : http://127.0.0.1:8000/docs"
Write-Host ""
Write-Host "Press Enter to stop all services..." -ForegroundColor Yellow
[void](Read-Host)

foreach ($p in @($pFrontend, $pWorld, $pBackend)) {
  if ($p -and -not $p.HasExited) {
    Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  }
}
