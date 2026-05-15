$ErrorActionPreference = 'Stop'

Write-Host "Reading project files..." -ForegroundColor Cyan

$html = [System.IO.File]::ReadAllText("$PSScriptRoot\index.html", [System.Text.Encoding]::UTF8)
$css  = [System.IO.File]::ReadAllText("$PSScriptRoot\style.css",  [System.Text.Encoding]::UTF8)
$js   = [System.IO.File]::ReadAllText("$PSScriptRoot\app.js",     [System.Text.Encoding]::UTF8)

Write-Host "Building payload..." -ForegroundColor Cyan

$payload = [ordered]@{
    files = [ordered]@{
        "index.html" = [ordered]@{ content = $html }
        "style.css"  = [ordered]@{ content = $css  }
        "app.js"     = [ordered]@{ content = $js   }
    }
}

$json  = $payload | ConvertTo-Json -Depth 10 -Compress
$bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
$sizeKB = [Math]::Round($bytes.Length / 1KB, 1)

Write-Host "Uploading to CodeSandbox ($sizeKB KB)..." -ForegroundColor Cyan

$resp = Invoke-RestMethod `
    -Uri "https://codesandbox.io/api/v1/sandboxes/define?json=1" `
    -Method Post `
    -ContentType "application/json; charset=utf-8" `
    -Body $bytes

$id = $resp.sandbox_id

Write-Host ""
Write-Host "=== DEPLOYED SUCCESSFULLY ===" -ForegroundColor Green
Write-Host "Sandbox ID : $id"
Write-Host "Edit URL   : https://codesandbox.io/s/$id"
Write-Host "LIVE URL   : https://$id.csb.app/"
Write-Host ""
Write-Host "Share the LIVE URL - anyone can open and use EFRS!" -ForegroundColor Cyan
