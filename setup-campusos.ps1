$ErrorActionPreference = 'Stop'

Write-Host "CampusOS development setup" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Install Node.js 22 or newer." }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "npm is unavailable; repair the Node.js installation." }

$nodeMajor = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($nodeMajor -lt 22) { throw "Node.js 22 or newer is required. Detected $nodeMajor." }

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env. Configure DATABASE_URL and replace both signing-secret placeholders." -ForegroundColor Yellow
}

$envText = Get-Content ".env" -Raw
foreach ($key in @("DATABASE_URL", "JWT_SECRET", "RECEIPT_SIGNING_SECRET")) {
  if ($envText -notmatch "(?m)^\s*$key\s*=\s*.+\s*$") { throw "$key is missing from .env." }
}
if ($envText -match "replace-this") { throw "Replace the placeholder secrets with different random values of at least 32 characters." }

Write-Host "Installing dependencies..." -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed: $LASTEXITCODE" }

Write-Host "Applying PostgreSQL migration..." -ForegroundColor Cyan
npm run db:migrate
if ($LASTEXITCODE -ne 0) { throw "Migration failed. Check DATABASE_URL and database permissions." }

Write-Host "Seeding fictional demo data..." -ForegroundColor Cyan
npm run db:seed
if ($LASTEXITCODE -ne 0) { throw "Demo seed failed: $LASTEXITCODE" }

Write-Host "Setup complete. Start npm run dev:api and npm run dev:web in separate terminals." -ForegroundColor Green
Write-Host "Docker is not used by this setup." -ForegroundColor Green
