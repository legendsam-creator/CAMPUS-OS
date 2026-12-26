$ErrorActionPreference = 'Stop'
if (-not (Test-Path ".env")) { throw "Run .\setup-campusos.ps1 first so .env and the database are configured." }
if (-not (Test-Path "node_modules")) { throw "Dependencies are missing. Run .\setup-campusos.ps1 first." }

$root = (Get-Location).Path
Start-Process powershell -ArgumentList @('-NoExit', '-Command', "Set-Location '$root'; npm run dev:api")
Start-Sleep -Seconds 2
Start-Process powershell -ArgumentList @('-NoExit', '-Command', "Set-Location '$root'; npm run dev:web")
Start-Sleep -Seconds 3
Start-Process "http://localhost:5173"
Write-Host "CampusOS development servers started in separate PowerShell windows." -ForegroundColor Green
