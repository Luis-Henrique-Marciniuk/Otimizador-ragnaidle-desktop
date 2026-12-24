param(
    [ValidateSet('auto', 'patch', 'minor', 'major')]
    [string]$Bump = 'auto',
    [string]$Version = '',
    [string]$Message = '',
    [switch]$IncludeWorkflow,
    [switch]$Push,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$versionPath = Join-Path $repoRoot 'VERSION'
$optimizerPath = Join-Path $repoRoot 'optimizer.user.js'
$genVersionPath = Join-Path $repoRoot 'src\GeneratedVersion.cs'
$distOptPath = Join-Path $repoRoot 'dist\optimizer.user.js'
$distExePath = Join-Path $repoRoot 'dist\RagnaIdleOptimizer.exe'
$distManifestPath = Join-Path $repoRoot 'dist\manifest.json'
$manifestPath = Join-Path $repoRoot 'manifest.json'
$buildPath = Join-Path $repoRoot 'build.ps1'
$updateSourcePath = Join-Path $repoRoot 'update-source.txt'
$workflowRelPath = '.github/workflows/release.yml'

foreach ($req in @($versionPath, $optimizerPath, $buildPath, $updateSourcePath)) {
    if (-not (Test-Path -LiteralPath $req)) {
        throw "Arquivo obrigatorio nao encontrado: $req"
    }
}

$expectedRepo = 'Luis-Henrique-Marciniuk/Otimizador-ragnaidle-desktop'
$actualRepo = (Get-Content -LiteralPath $updateSourcePath -Raw -Encoding UTF8).Trim()
if ($actualRepo -ne $expectedRepo) {
    throw "update-source.txt inesperado: '$actualRepo' (esperado: '$expectedRepo')."
}

$branch = (& git branch --show-current).Trim()
if ([string]::IsNullOrWhiteSpace($branch)) {
    throw "HEAD destacado (detached HEAD). Faca checkout de uma branch antes de publicar."
}

function Compare-SemVer {
    param([string]$A, [string]$B)
    $pa = $A.Split('.') | ForEach-Object { [int]$_ }
    $pb = $B.Split('.') | ForEach-Object { [int]$_ }
    for ($i = 0; $i -lt 3; $i++) {
        if ($pa[$i] -ne $pb[$i]) {
            return [Math]::Sign($pa[$i] - $pb[$i])
        }
    }
    return 0
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$currentVersion = (Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8).Trim()
if ($currentVersion -notmatch '^(\d+)\.(\d+)\.(\d+)$') {
    throw "Versao atual em VERSION ('$currentVersion') nao esta no formato SemVer X.Y.Z."
}

$maj = [int]$Matches[1]
$min = [int]$Matches[2]
$pat = [int]$Matches[3]

if (-not [string]::IsNullOrWhiteSpace($Version)) {
    $cleanTarget = $Version.Trim().TrimStart('v', 'V')
    if ($cleanTarget -notmatch '^\d+\.\d+\.\d+$') {
        throw "Parametro -Version invalido: '$Version'. Use X.Y.Z."
    }
    $nextVersion = $cleanTarget
} else {
    $resolvedBump = $Bump
    if ($Bump -eq 'auto') {
        $lastTag = (& git describe --tags --abbrev=0 --match 'v*' 2>$null)
        if ($LASTEXITCODE -ne 0) { $lastTag = '' } else { $lastTag = "$lastTag".Trim() }
        $commitText = if (-not [string]::IsNullOrWhiteSpace($lastTag)) {
            ((& git log "$lastTag..HEAD" --format='%s%n%b' 2>$null) -join "`n")
        } else {
            ((& git log -n 20 --format='%s%n%b' 2>$null) -join "`n")
        }
        if (-not [string]::IsNullOrWhiteSpace($Message)) {
            $commitText = $Message.Trim() + "`n" + $commitText
        }
        if ($commitText -match '(?m)(BREAKING CHANGE:|^[a-z]+(\([^)]+\))?!:)') {
            $resolvedBump = 'major'
        } elseif ($commitText -match '(?m)^feat(\([^)]+\))?:') {
            $resolvedBump = 'minor'
        } else {
            $resolvedBump = 'patch'
        }
    }
    switch ($resolvedBump) {
        'major' { $nextVersion = "{0}.0.0" -f ($maj + 1) }
        'minor' { $nextVersion = "{0}.{1}.0" -f $maj, ($min + 1) }
        'patch' { $nextVersion = "{0}.{1}.{2}" -f $maj, $min, ($pat + 1) }
    }
}

if ((Compare-SemVer $nextVersion $currentVersion) -lt 0) {
    throw "A proxima versao ($nextVersion) nao pode ser menor que a atual ($currentVersion)."
}

$tag = "v$nextVersion"
$commitMsg = if ([string]::IsNullOrWhiteSpace($Message)) { "chore(release): $tag" } else { $Message.Trim() }

$existingTag = & git tag -l $tag
if ($existingTag) {
    throw "A tag '$tag' ja existe localmente."
}

if ($Push -and -not $DryRun) {
    $remoteTag = & git ls-remote --tags origin "refs/tags/$tag"
    if ($remoteTag) {
        throw "A tag '$tag' ja existe em origin."
    }
}

Write-Host "==> Verificando sintaxe JS (node --check optimizer.user.js)"
& node --check $optimizerPath
if ($LASTEXITCODE -ne 0) {
    throw "node --check optimizer.user.js falhou (exit $LASTEXITCODE)."
}

Write-Host "==> Verificando referencias proibidas (creatorKey, workers.dev, sb-*-auth-token)"
$scanFiles = @($optimizerPath, (Join-Path $repoRoot 'README.md'))
$scanFiles += Get-ChildItem -LiteralPath (Join-Path $repoRoot 'src') -Filter '*.cs' | Select-Object -ExpandProperty FullName
$forbiddenPattern = 'creatorKey|workers\.dev|sb-[A-Za-z0-9_-]*auth-token'
$hits = Select-String -LiteralPath $scanFiles -Pattern $forbiddenPattern -CaseSensitive:$false
if ($hits) {
    $hitList = ($hits | ForEach-Object { "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }) -join "`r`n"
    throw "Referencias proibidas encontradas:`r`n$hitList"
}

$stageTargets = @('VERSION', '.gitattributes', 'optimizer.user.js', 'build.ps1', 'manifest.json', 'README.md', '.gitignore', 'update-source.txt', 'src/', 'scripts/')
if ($IncludeWorkflow) {
    $stageTargets += $workflowRelPath
}

if ($DryRun) {
    Write-Host "[DryRun] OK - publicaria $tag na branch '$branch' sem alterar arquivos."
    exit 0
}

[System.IO.File]::WriteAllText($versionPath, "$nextVersion`n", $utf8NoBom)
$optimizerContent = [System.IO.File]::ReadAllText($optimizerPath, [System.Text.Encoding]::UTF8)
$updatedOptimizer = [regex]::Replace($optimizerContent, '(?m)^(\s*//\s*@version\s+)\S+', "`${1}$nextVersion", 1)
$updatedOptimizer = [regex]::Replace($updatedOptimizer, "(const\s+VERSION\s*=\s*')[^']+(')", "`${1}$nextVersion`${2}", 1)
[System.IO.File]::WriteAllText($optimizerPath, $updatedOptimizer, $utf8NoBom)

Write-Host "==> Revalidando optimizer.user.js apos bump"
& node --check $optimizerPath
if ($LASTEXITCODE -ne 0) {
    throw "node --check optimizer.user.js falhou apos bump."
}

Write-Host "==> Executando .\build.ps1 -ForceExe"
& powershell -NoProfile -ExecutionPolicy Bypass -File $buildPath -ForceExe
if ($LASTEXITCODE -ne 0) {
    throw "build.ps1 falhou (exit $LASTEXITCODE)."
}

# Atualiza manifest.json raiz com SHA-256 e tamanhos exatos gerados no build
Copy-Item -LiteralPath $distManifestPath -Destination $manifestPath -Force

# Verificacao estrita de consistencia (6 pontos)
$vFile = (Get-Content -LiteralPath $versionPath -Raw -Encoding UTF8).Trim()
$optNow = [System.IO.File]::ReadAllText($optimizerPath, [System.Text.Encoding]::UTF8)
$hdrMatch = [regex]::Match($optNow, '(?m)^\s*//\s*@version\s+(\S+)')
$constMatch = [regex]::Match($optNow, "const\s+VERSION\s*=\s*'([^']+)'")
$genNow = [System.IO.File]::ReadAllText($genVersionPath, [System.Text.Encoding]::UTF8)
$genMatch = [regex]::Match($genNow, 'AppVersion\s*=\s*"([^"]+)"')
$distOptNow = [System.IO.File]::ReadAllText($distOptPath, [System.Text.Encoding]::UTF8)
$distConstMatch = [regex]::Match($distOptNow, "const\s+VERSION\s*=\s*'([^']+)'")
$mJson = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json

$checks = @{
    'VERSION' = $vFile
    'optimizer.user.js (@version)' = $(if ($hdrMatch.Success) { $hdrMatch.Groups[1].Value } else { '' })
    'optimizer.user.js (const VERSION)' = $(if ($constMatch.Success) { $constMatch.Groups[1].Value } else { '' })
    'src/GeneratedVersion.cs' = $(if ($genMatch.Success) { $genMatch.Groups[1].Value } else { '' })
    'dist/optimizer.user.js' = $(if ($distConstMatch.Success) { $distConstMatch.Groups[1].Value } else { '' })
    'manifest.json' = "$($mJson.version)"
}
foreach ($k in $checks.Keys) {
    if ($checks[$k] -ne $nextVersion) {
        throw "Divergencia de versao em '$k': encontrado '$($checks[$k])', esperado '$nextVersion'."
    }
}

Write-Host "==> Consistencia validada em 6/6 pontos (v$nextVersion)."

& git add -- @stageTargets
if ($LASTEXITCODE -ne 0) { throw "git add falhou." }

$stagedFiles = & git diff --cached --name-only
$forbiddenStaged = $stagedFiles | Where-Object { $_ -match '(\.exe$|\.dll$|\.zip$|\.old$|^dist/|^\.packages/|\.pem$|\.key$)' }
if ($forbiddenStaged) {
    throw "Arquivos proibidos detectados no staging: $($forbiddenStaged -join ', ')"
}

& git commit -m $commitMsg
if ($LASTEXITCODE -ne 0) { throw "git commit falhou." }

& git tag $tag
if ($LASTEXITCODE -ne 0) { throw "git tag falhou." }

if ($Push) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & git push -u origin $branch
        $pushBranchExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($pushBranchExit -ne 0) {
        & git tag -d $tag | Out-Null
        throw "git push da branch falhou (exit $pushBranchExit). Tag local '$tag' removida."
    }

    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & git push origin $tag
        $pushTagExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($pushTagExit -ne 0) {
        & git tag -d $tag | Out-Null
        throw "git push da tag falhou (exit $pushTagExit). Tag local '$tag' removida."
    }
    Write-Host "==> Release $tag publicada com sucesso!"
} else {
    Write-Host "==> Commit e tag $tag criados localmente (sem push)."
}
