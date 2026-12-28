param(
    [string]$GameRoot = 'E:\Counter-Strike Source',
    [string[]]$Maps = @('de_dust2', 'de_inferno'),
    [string]$Blender = '.tools\blender-4.5.3-windows-x64\blender.exe',
    [switch]$SkipPlayers
)

$ErrorActionPreference = 'Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    foreach ($folder in @('cstrike', 'hl2')) {
        if (-not (Test-Path -LiteralPath (Join-Path $GameRoot $folder) -PathType Container)) {
            throw "Missing $folder in game root: $GameRoot"
        }
    }
    foreach ($map in $Maps) {
        if ($map -notmatch '^[\w-]+$' -or -not (Test-Path -LiteralPath (Join-Path $GameRoot "cstrike\maps\$map.bsp") -PathType Leaf)) {
            throw "Missing or invalid map: $map"
        }
    }
    if (-not $SkipPlayers) {
        if (-not (Test-Path -LiteralPath $Blender -PathType Leaf)) {
            throw 'Blender 4.5 is missing. Follow README setup or pass -Blender <exe>; use -SkipPlayers for maps only.'
        }
        if (-not (Test-Path -LiteralPath '.tools\plumber\__init__.py') -or
            -not (Get-ChildItem -Path '.tools\SourceIO-*\library' -Directory -ErrorAction SilentlyContinue)) {
            throw 'Plumber or SourceIO is missing from .tools. Follow README setup before exporting players.'
        }
    }
    foreach ($map in $Maps) {
        & node --max-old-space-size=6144 tools/map.mjs $GameRoot $map
        if ($LASTEXITCODE -ne 0) { throw "Map export failed: $map" }
    }
    if (-not $SkipPlayers) {
        & $Blender --background --factory-startup --python-exit-code 1 --python tools/players.py -- $GameRoot
        if ($LASTEXITCODE -ne 0) { throw 'Player/equipment export failed.' }
    }
    Write-Host 'Assets prepared in assets/. Restart the viewer to load rebuilt files.'
}
finally {
    Pop-Location
}
