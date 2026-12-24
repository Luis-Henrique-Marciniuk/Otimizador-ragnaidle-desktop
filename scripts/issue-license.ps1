param(
    [Parameter(Mandatory = $true)]
    [string]$SaveUuidHash,
    [int]$Days = 365,
    [string]$Tier = 'standard',
    [string]$DeviceHash = '',
    [string]$Profile = '',
    [string]$OutPath = '',
    [string]$KeyPath = (Join-Path $env:USERPROFILE '.ragnaidle-desktop\issuer-keys\private-key.xml'),
    [string]$LicenseId = ''
)

$ErrorActionPreference = 'Stop'

$cleanSaveHash = $SaveUuidHash.Trim().ToLowerInvariant()
if ($cleanSaveHash -notmatch '^[0-9a-f]{64}$') {
    throw "SaveUuidHash invalido: '$SaveUuidHash' (esperado SHA-256 hex com 64 caracteres, obtido pelo botao 'Copiar ID para ativacao')."
}

$cleanDeviceHash = $DeviceHash.Trim().ToLowerInvariant()
if (-not [string]::IsNullOrEmpty($cleanDeviceHash) -and $cleanDeviceHash -notmatch '^[0-9a-f]{64}$') {
    throw "DeviceHash invalido: '$DeviceHash' (esperado SHA-256 hex com 64 caracteres ou vazio)."
}

if ($Days -lt 1) {
    throw "Days precisa ser >= 1."
}

$cleanTier = $Tier.Trim()
if ([string]::IsNullOrEmpty($cleanTier)) {
    $cleanTier = 'standard'
}

if (-not (Test-Path -LiteralPath $KeyPath)) {
    throw "Chave privada nao encontrada em '$KeyPath'. Execute primeiro: .\scripts\keygen-license.ps1"
}

if ([string]::IsNullOrWhiteSpace($LicenseId)) {
    $randBytes = New-Object byte[] 4
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($randBytes) } finally { $rng.Dispose() }
    $suffix = ([System.BitConverter]::ToString($randBytes) -replace '-', '').ToUpperInvariant()
    $LicenseId = "LIC-$([DateTime]::UtcNow.ToString('yyyyMMdd'))-$suffix"
} else {
    $LicenseId = $LicenseId.Trim()
}

$nowUtc = [DateTime]::UtcNow
$issuedAt = $nowUtc.ToString('yyyy-MM-ddTHH:mm:ssZ')
$expiresAt = $nowUtc.AddDays($Days).ToString('yyyy-MM-ddTHH:mm:ssZ')

# Canonical payload — must match LicenseValidator.BuildCanonicalPayload in src/LicenseValidator.cs
$canonicalPayload = (@(
    'RAGNAIDLE-LIC-V1',
    $LicenseId,
    $issuedAt,
    $expiresAt,
    $cleanSaveHash,
    $cleanDeviceHash,
    $cleanTier
) -join '|')

Add-Type -AssemblyName System.Security
$privXml = [System.IO.File]::ReadAllText($KeyPath, [System.Text.Encoding]::UTF8)
$payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($canonicalPayload)
$shaOid = [System.Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256')

$rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
try {
    $rsa.PersistKeyInCsp = $false
    $rsa.FromXmlString($privXml)
    $sigBytes = $rsa.SignData($payloadBytes, $shaOid)
    $sigB64 = [Convert]::ToBase64String($sigBytes)
} finally {
    $rsa.Dispose()
}

# Self-verify against EmbeddedPublicKeyXml in src/LicenseValidator.cs
$repoRoot = Split-Path -Parent $PSScriptRoot
$validatorPath = Join-Path $repoRoot 'src\LicenseValidator.cs'
if (Test-Path -LiteralPath $validatorPath) {
    $csText = [System.IO.File]::ReadAllText($validatorPath, [System.Text.Encoding]::UTF8)
    $m = [regex]::Match($csText, 'private\s+const\s+string\s+EmbeddedPublicKeyXml\s*=\s*"([^"]*)";')
    if ($m.Success) {
        $embeddedPub = $m.Groups[1].Value.Replace('\"', '"')
        $rsaVer = New-Object System.Security.Cryptography.RSACryptoServiceProvider
        try {
            $rsaVer.PersistKeyInCsp = $false
            $rsaVer.FromXmlString($embeddedPub)
            $ok = $rsaVer.VerifyData($payloadBytes, $shaOid, $sigBytes)
            if (-not $ok) {
                throw "FALHA DE AUTO-VERIFICACAO: a assinatura NAO confere com EmbeddedPublicKeyXml em src\LicenseValidator.cs! Rode keygen-license.ps1 ou verifique o -KeyPath."
            }
        } finally {
            $rsaVer.Dispose()
        }
    }
}

$licenseObj = [ordered]@{
    schemaVersion = 1
    licenseId = $LicenseId
    issuedAt = $issuedAt
    expiresAt = $expiresAt
    saveUuidHash = $cleanSaveHash
    deviceHash = $cleanDeviceHash
    tier = $cleanTier
    alg = 'RS256'
    signature = $sigB64
}
$licenseJson = ($licenseObj | ConvertTo-Json -Depth 4) + "`n"

if (-not [string]::IsNullOrWhiteSpace($Profile)) {
    $safeProfile = ($Profile.Trim() -replace '[^a-zA-Z0-9_-]', '-').Trim('-', '_')
    if ($safeProfile.Length -gt 32) { $safeProfile = $safeProfile.Substring(0, 32) }
    if ([string]::IsNullOrEmpty($safeProfile)) { $safeProfile = 'default' }
    $targetPath = Join-Path $env:USERPROFILE ".ragnaidle-desktop\profiles\$safeProfile\license.json"
} elseif (-not [string]::IsNullOrWhiteSpace($OutPath)) {
    $targetPath = [System.IO.Path]::GetFullPath($OutPath)
} else {
    $shortHash = $cleanSaveHash.Substring(0, 8)
    $targetPath = Join-Path $env:USERPROFILE ".ragnaidle-desktop\issued-licenses\license-$shortHash.json"
}

$targetDir = Split-Path -Parent $targetPath
if (-not (Test-Path -LiteralPath $targetDir)) {
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($targetPath, $licenseJson, $utf8NoBom)

Write-Host "==> Licenca offline assinada e auto-verificada com sucesso!"
Write-Host "    LicenseId:    $LicenseId"
Write-Host "    SaveUuidHash: $cleanSaveHash"
Write-Host "    DeviceHash:   $(if ($cleanDeviceHash) { $cleanDeviceHash } else { '(qualquer PC)' })"
Write-Host "    Tier:         $cleanTier"
Write-Host "    Expira em:    $expiresAt ($Days dias)"
Write-Host "    Salva em:     $targetPath"
Write-Host ""
Write-Host "    Para ativar no amigo: envie este arquivo para ser salvo como:"
Write-Host "    %USERPROFILE%\.ragnaidle-desktop\profiles\<conta>\license.json"
