$ErrorActionPreference = "Continue"
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " CareLink Live Sync Active: Watching GitHub for Arena AI  " -ForegroundColor Cyan
Write-Host " Keep this window open while working in Arena AI.        " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

while ($true) {
    git fetch origin main --quiet
    $localHash  = (git rev-parse HEAD).Trim()
    $remoteHash = (git rev-parse origin/main).Trim()

    if ($localHash -ne $remoteHash) {
        $timestamp = Get-Date -Format "HH:mm:ss"
        Write-Host "`n[$timestamp] New Arena AI update detected! Syncing..." -ForegroundColor Yellow

        # 1. Pull latest code from Arena AI
        git pull origin main

        # 2. Reinstall packages if Arena AI added any new npm dependencies
        npm install

        # 3. Rebuild CareLink v6 bundle into public/
        npm run build

        # 4. Sync updated web bundle & plugins into Android Studio
        npx cap sync android

        Write-Host "[$timestamp] Android Studio is now up to date!" -ForegroundColor Green
        [console]::beep(800, 250)
    }

    Start-Sleep -Seconds 15
}
