param([ValidatePattern('^[A-Za-z0-9_-]+$')][string]$Username = 'smartplant')

$ErrorActionPreference = 'Stop'

$runtime = Join-Path $PSScriptRoot 'runtime'
$broker = Join-Path $runtime 'mosquitto\mosquitto.exe'
if (-not (Test-Path -LiteralPath $broker -PathType Leaf)) {
    throw 'Install Mosquitto in runtime\mosquitto as described in README.md.'
}

$passwordFile = Join-Path $runtime 'passwd'
if (-not (Test-Path -LiteralPath $passwordFile -PathType Leaf)) {
    $passwordTool = Join-Path $runtime 'mosquitto\mosquitto_passwd.exe'
    if (-not (Test-Path -LiteralPath $passwordTool -PathType Leaf)) {
        throw 'mosquitto_passwd.exe is missing from runtime\mosquitto.'
    }

    $pending = "$passwordFile.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        Write-Host "Set a password for $Username."
        & $passwordTool -c $pending $Username
        if ($LASTEXITCODE -ne 0) {
            throw 'Could not create the MQTT password file.'
        }
        [IO.File]::Move($pending, $passwordFile)
    } finally {
        [IO.File]::Delete($pending)
    }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    & $broker -c 'mosquitto.conf'
    if ($LASTEXITCODE -ne 0) {
        throw "Mosquitto stopped with exit code $LASTEXITCODE."
    }
} finally {
    Pop-Location
}
