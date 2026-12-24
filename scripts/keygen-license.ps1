param(
    [string]$KeyDir = (Join-Path $env:USERPROFILE '.ragnaidle-desktop\issuer-keys'),
    [switch]$Force,
    [switch]$NoUpdateSource
)

$ErrorActionPreference = 'Stop'

$repoRoot = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\') + '\'
$resolvedKeyDir = [System.IO.Path]::GetFullPath($KeyDir)
$resolvedKeyDirCheck = $resolvedKeyDir.TrimEnd('\') + '\'

if ($resolvedKeyDirCheck.StartsWith($repoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "SEGURANCA: Nao salve a chave privada dentro do repositorio Git ($repoRoot). Escolha uma pasta externa (padrao: $env:USERPROFILE\.ragnaidle-desktop\issuer-keys)."
}

$privPath = Join-Path $resolvedKeyDir 'private-key.xml'
$pubPath = Join-Path $resolvedKeyDir 'public-key.xml'

if ((Test-Path -LiteralPath $privPath) -and -not $Force) {
    throw "Chave privada ja existe em '$privPath'. Use -Force se realmente quiser substituir (isso invalidara licencas antigas!)."
}

if (-not (Test-Path -LiteralPath $resolvedKeyDir)) {
    New-Item -ItemType Directory -Path $resolvedKeyDir -Force | Out-Null
}

Add-Type -AssemblyName System.Security
$rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider(2048)
try {
    $rsa.PersistKeyInCsp = $false
    $privXml = $rsa.ToXmlString($true)
    $pubXml = $rsa.ToXmlString($false)
} finally {
    $rsa.Dispose()
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($privPath, $privXml, $utf8NoBom)
[System.IO.File]::WriteAllText($pubPath, $pubXml, $utf8NoBom)

Write-Host "==> Par RSA-2048 gerado com sucesso (fora do repositorio):"
Write-Host "    Chave PRIVADA (SECRETA - nunca compartilhe/commite!): $privPath"
Write-Host "    Chave PUBLICA: $pubPath"

if (-not $NoUpdateSource) {
    $validatorPath = Join-Path $repoRoot 'src\LicenseValidator.cs'
    if (-not (Test-Path -LiteralPath $validatorPath)) {
        throw "Arquivo nao encontrado: $validatorPath"
    }
    $csText = [System.IO.File]::ReadAllText($validatorPath, [System.Text.Encoding]::UTF8)
    $pattern = '(?s)(private\s+const\s+string\s+EmbeddedPublicKeyXml\s*=\s*")[^"]*(";)'
    if ($csText -notmatch $pattern) {
        throw "Campo EmbeddedPublicKeyXml nao encontrado em $validatorPath"
    }
    $escapedPub = $pubXml.Replace('"', '\"')
    $updatedCs = [regex]::Replace($csText, $pattern, "`${1}$escapedPub`${2}", 1)
    [System.IO.File]::WriteAllText($validatorPath, $updatedCs, $utf8NoBom)
    Write-Host "==> Chave PUBLICA embutida em src\LicenseValidator.cs."
    Write-Host "    Execute .\build.ps1 para recompilar dist\RagnaIdleOptimizer.exe com esta chave."
}
