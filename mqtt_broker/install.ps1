param([switch]$AllowLan)

$ErrorActionPreference = 'Stop'

if ($AllowLan) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run PowerShell as Administrator to use -AllowLan.'
    }
}

$runtime = Join-Path $PSScriptRoot 'runtime'
$installDir = Join-Path $runtime 'mosquitto'
$executables = 'mosquitto.exe', 'mosquitto_passwd.exe', 'mosquitto_pub.exe', 'mosquitto_sub.exe'

function Test-MosquittoFiles {
    foreach ($file in $executables) {
        if (-not (Test-Path -LiteralPath (Join-Path $installDir $file) -PathType Leaf)) {
            return $false
        }
    }
    return $true
}

if (-not (Test-MosquittoFiles)) {
    $null = New-Item -ItemType Directory -Path $runtime -Force
    $installer = Join-Path $runtime "mosquitto-setup-$([guid]::NewGuid().ToString('N')).exe"
    $url = 'https://mosquitto.org/files/binary/win64/mosquitto-2.1.4-install-windows-x64.exe'

    try {
        Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing
        Write-Host 'Keep the installation folder and clear the Service checkbox in setup.'
        $setup = Start-Process -FilePath $installer -ArgumentList "/D=$installDir" -Wait -PassThru
        if ($setup.ExitCode -ne 0 -or -not (Test-MosquittoFiles)) {
            throw "Setup did not complete in $installDir."
        }
    } finally {
        [IO.File]::Delete($installer)
    }
}

if ($AllowLan) {
    $ruleName = 'SmartPlant-Mosquitto-LAN'
    $rule = @{
        Name = $ruleName
        Direction = 'Inbound'
        Action = 'Allow'
        Enabled = 'True'
        Profile = 'Private'
        RemoteAddress = 'LocalSubnet4'
        Program = Join-Path $installDir 'mosquitto.exe'
        Protocol = 'TCP'
        LocalPort = 1883
    }
    if (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue) {
        Set-NetFirewallRule @rule | Out-Null
    } else {
        New-NetFirewallRule @rule -DisplayName 'SmartPlant Mosquitto LAN' | Out-Null
    }
    Write-Output 'Windows Firewall allows Mosquitto on TCP 1883 from the local Private network.'
}

Write-Output "Mosquitto is ready in $installDir"
