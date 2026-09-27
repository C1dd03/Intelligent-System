# Start the ML service directly on this machine (no container).
#
#   powershell -ExecutionPolicy Bypass -File complaint-routing-system\ml\start.ps1
#
# Uses the service's own environment (ml\.venv, see README.md), puts the
# repository's src/ and complaint-routing-system/ on PYTHONPATH, loads ml\.env
# if present, and runs uvicorn. Start-up verifies the artifact hashes against
# model\MODEL_MANIFEST.json and refuses to serve on a mismatch.

$ErrorActionPreference = "Stop"
$mlRoot = Split-Path -Parent $MyInvocation.MyCommand.Path          # complaint-routing-system\ml
$systemRoot = Split-Path -Parent $mlRoot                            # complaint-routing-system
$repoRoot = Split-Path -Parent $systemRoot                          # repository root

$envFile = Join-Path $mlRoot ".env"
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $name, $value = $line.Split("=", 2)
            [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), "Process")
        }
    }
}

$python = Join-Path $mlRoot ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Write-Error "ML service environment not found at $python. Create it as described in ml\README.md."
}

$bindHost = if ($env:ML_SERVICE_HOST) { $env:ML_SERVICE_HOST } else { "127.0.0.1" }
$port = if ($env:ML_SERVICE_PORT) { $env:ML_SERVICE_PORT } else { "8000" }

$env:PYTHONPATH = "$systemRoot;$(Join-Path $repoRoot 'src')"
$env:PYTHONDONTWRITEBYTECODE = "1"

Set-Location $repoRoot
& $python -m uvicorn ml.app.main:app --host $bindHost --port $port
