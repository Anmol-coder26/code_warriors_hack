# Start Sandbox (8001), Backend (8000), and Frontend (5173) on Windows PowerShell
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$py = Join-Path $repoRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
    throw "Virtual environment not found at $py. Run 'python -m venv .venv' and install backend/requirements.txt first."
}

$env:PYTHONPATH = $repoRoot

Write-Host "Starting FAULTLINE Sandbox on http://127.0.0.1:8001 ..." -ForegroundColor Cyan
$sandboxProc = Start-Process -FilePath $py -ArgumentList "-m", "uvicorn", "sandbox.app:app", "--host", "127.0.0.1", "--port", "8001" -PassThru

Write-Host "Starting FAULTLINE Backend API on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$backendProc = Start-Process -FilePath $py -ArgumentList "-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", "8000" -PassThru

Write-Host "Starting FAULTLINE Frontend on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
Push-Location (Join-Path $repoRoot "frontend")
try {
    npm run dev
} finally {
    Pop-Location
    if ($backendProc -and -not $backendProc.HasExited) { Stop-Process -Id $backendProc.Id -Force }
    if ($sandboxProc -and -not $sandboxProc.HasExited) { Stop-Process -Id $sandboxProc.Id -Force }
}
