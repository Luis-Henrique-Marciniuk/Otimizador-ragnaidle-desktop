param(
    [int]$TimeoutSeconds = 15,
    [string]$ProfileName = 'smoke_v108'
)

$ErrorActionPreference = 'Stop'

$Root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$DistDir = Join-Path $Root 'dist'
$ExePath = Join-Path $DistDir 'RagnaIdleOptimizer.exe'
$DistOptPath = Join-Path $DistDir 'optimizer.user.js'
$RootOptPath = Join-Path $Root 'optimizer.user.js'
$VersionFile = Join-Path $Root 'VERSION'
$ExpectedVersion = (Get-Content -LiteralPath $VersionFile -Raw -Encoding UTF8).Trim()
$ManifestPath = Join-Path $DistDir 'manifest.json'
$ZipPath = Join-Path $DistDir "RagnaIdleOptimizer-v$ExpectedVersion-win-x64.zip"
$RefDir = Join-Path $Root 'ref'
$NormalizedOut = Join-Path $Root 'src\catalog\normalized-catalog.json'
$LogDir = Join-Path $Root 'release-out'
if (-not (Test-Path -LiteralPath $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$LogFile = Join-Path $LogDir "smoke-exe-v108-$Stamp.log"

$Results = New-Object System.Collections.Generic.List[object]

function Write-LogLine {
    param([string]$Message)
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    $line = "[$ts] $Message"
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
    Write-Host $line
}

function Record-Check {
    param(
        [string]$Id,
        [string]$Title,
        [bool]$Passed,
        [string]$Detail
    )
    $status = if ($Passed) { 'PASS' } else { 'FAIL' }
    $obj = [PSCustomObject]@{
        Id     = $Id
        Title  = $Title
        Status = $status
        Detail = $Detail
    }
    $Results.Add($obj) | Out-Null
    Write-LogLine "[$status] $Id - $Title :: $Detail"
}

Write-LogLine "=== RagnaIdleOptimizer v$ExpectedVersion EXE Smoke Harness ==="
Write-LogLine "Root=$Root | Profile=$ProfileName | Timeout=${TimeoutSeconds}s | Log=$LogFile"

# ------------------------------------------------------------------ INT-01
$Manifest = $null
try {
    $missing = @()
    foreach ($p in @($ExePath, $DistOptPath, $ManifestPath, $ZipPath)) {
        if (-not (Test-Path -LiteralPath $p) -or (Get-Item -LiteralPath $p).Length -le 0) {
            $missing += $p
        }
    }
    if ($missing.Count -gt 0) {
        Record-Check 'INT-01' 'Binary & Manifest Presence + Version' $false ("Missing/empty: " + ($missing -join ', '))
    } else {
        $Manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $verOk = ($Manifest.version -eq $ExpectedVersion) -and ($Manifest.optimizerVersion -eq $ExpectedVersion)
        Record-Check 'INT-01' 'Binary & Manifest Presence + Version' $verOk ("version=$($Manifest.version) optimizerVersion=$($Manifest.optimizerVersion) exeBytes=$((Get-Item -LiteralPath $ExePath).Length) zipBytes=$((Get-Item -LiteralPath $ZipPath).Length)")
    }
} catch {
    Record-Check 'INT-01' 'Binary & Manifest Presence + Version' $false $_.Exception.Message
}

# ------------------------------------------------------------------ INT-02
try {
    if ($null -eq $Manifest) {
        Record-Check 'INT-02' 'SHA-256 & Size Match vs manifest.json' $false 'Manifest unavailable'
    } else {
        $exeSha = (Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash.ToLowerInvariant()
        $exeSize = (Get-Item -LiteralPath $ExePath).Length
        $distOptSha = (Get-FileHash -LiteralPath $DistOptPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $distOptSize = (Get-Item -LiteralPath $DistOptPath).Length
        $rootOptSha = (Get-FileHash -LiteralPath $RootOptPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $zipSha = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $zipSize = (Get-Item -LiteralPath $ZipPath).Length

        $mExe = $Manifest.files.'RagnaIdleOptimizer.exe'
        $mOpt = $Manifest.files.'optimizer.user.js'
        $mZip = $Manifest.files.'RagnaIdleOptimizer-win-x64.zip'

        $issues = @()
        if ($exeSha -ne $mExe.sha256 -or $exeSize -ne [long]$mExe.size) { $issues += 'exe_mismatch' }
        if ($distOptSha -ne $mOpt.sha256 -or $distOptSize -ne [long]$mOpt.size) { $issues += 'dist_opt_mismatch' }
        if ($rootOptSha -ne $distOptSha) { $issues += 'root_vs_dist_opt_mismatch' }
        if ($zipSha -ne $mZip.sha256 -or $zipSize -ne [long]$mZip.size) { $issues += 'zip_mismatch' }

        $shaDetail = if ($issues.Count -eq 0) {
            "SHA256_MATCH=True | exe=$($exeSha.Substring(0,12))... opt=$($distOptSha.Substring(0,12))... zip=$($zipSha.Substring(0,12))..."
        } else {
            "Mismatches: $($issues -join ', ')"
        }
        Record-Check 'INT-02' 'SHA-256 & Size Match vs manifest.json' ($issues.Count -eq 0) $shaDetail
    }
} catch {
    Record-Check 'INT-02' 'SHA-256 & Size Match vs manifest.json' $false $_.Exception.Message
}

# ------------------------------------------------------------------ INT-03
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zipHandle = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    $entries = @()
    $forbidden = @()
    try {
        foreach ($e in $zipHandle.Entries) {
            $name = $e.FullName -replace '\\', '/'
            $entries += $name
            if ($name -match '(^|/)ref(/|$)' -or $name -match '(^|/)src/catalog(/|$)' -or $name -match 'normalized-catalog\.json') {
                $forbidden += $name
            }
        }
    } finally {
        $zipHandle.Dispose()
    }
    $zipDetail = if ($forbidden.Count -eq 0) {
        "entries=$($entries.Count) [$($entries -join ', ')]"
    } else {
        "Forbidden entries: $($forbidden -join ', ')"
    }
    Record-Check 'INT-03' 'ZIP Hygiene (no ref/ or src/catalog/)' ($forbidden.Count -eq 0) $zipDetail
} catch {
    Record-Check 'INT-03' 'ZIP Hygiene (no ref/ or src/catalog/)' $false $_.Exception.Message
}

# ------------------------------------------------------------------ CAT-01
$TempRefDir = $null
try {
    $hasRealRef = (Test-Path -LiteralPath $RefDir) -and (@(Get-ChildItem -LiteralPath $RefDir -Filter '*.json' -ErrorAction SilentlyContinue).Count -gt 0)
    $targetRefDir = $RefDir
    $sourceLabel = 'repo_ref'
    if (-not $hasRealRef) {
        $sourceLabel = 'temp_fixture'
        $TempRefDir = Join-Path ([System.IO.Path]::GetTempPath()) ("rio-smoke-ref-" + [Guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $TempRefDir -Force | Out-Null

        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path $TempRefDir 'monsters.json'), (@(
            @{ id = 'torre_mob_50'; name = 'Ash Stalker'; hp = 180000; def = 150; mdef = 110; element = 'fire'; race = 'demon'; size = 'medium'; floor = 50; mode = 'torre'; isBoss = $false },
            @{ id = 'torre_boss_50'; name = 'Thanatos Echo'; hp = 2400000; def = 260; mdef = 210; element = 'shadow'; race = 'demon'; size = 'large'; floor = 50; mode = 'torre'; isBoss = $true },
            @{ id = 'wb_morroc_cat'; name = 'Satan Morroc'; hp = 50000000; def = 220; mdef = 190; element = 'shadow'; race = 'demon'; size = 'large'; mode = 'wb_morroc'; isBoss = $true }
        ) | ConvertTo-Json -Depth 5), $utf8NoBom)

        [System.IO.File]::WriteAllText((Join-Path $TempRefDir 'items.json'), (@(
            @{ id = 'ref_armor_smoke'; aegis = 'Ref_Armor_Smoke'; slot = 'armor'; kind = 'equip'; stats = @{ def = 90; vit = 10 } },
            @{ id = 'blade_test'; aegis = 'Blade_Test'; slot = 'rightHand'; kind = 'equip'; stats = @{ atk = 120 } }
        ) | ConvertTo-Json -Depth 5), $utf8NoBom)

        [System.IO.File]::WriteAllText((Join-Path $TempRefDir 'cards.json'), ('[' + (@{ id = 'ref_card_smoke_armor'; aegis = 'Ref_Card_Smoke_Armor'; slot = 'armor'; stats = @{ vit = 12; hp_pct = 8 } } | ConvertTo-Json -Depth 5 -Compress) + ']'), $utf8NoBom)

        [System.IO.File]::WriteAllText((Join-Path $TempRefDir 'skills.json'), ('[' + (@{ id = 'rk_ignition'; name = 'Ignition Break'; classId = 'rune_knight'; roleHint = 'dps'; damageType = 'physical'; maxLevel = 5; multiplier = 3.4 } | ConvertTo-Json -Depth 5 -Compress) + ']'), $utf8NoBom)

        [System.IO.File]::WriteAllText((Join-Path $TempRefDir 'gem-ranges.json'), ('[' + (@{ id = 'gem_atk'; stat = 'atk'; min = 10; max = 45; tier = 2; unit = 'flat' } | ConvertTo-Json -Depth 5 -Compress) + ']'), $utf8NoBom)

        $targetRefDir = $TempRefDir
    }

    $loaderOut = & node (Join-Path $Root 'src\catalog\loader.js') --ref $targetRefDir --out $NormalizedOut 2>&1
    $loaderExit = $LASTEXITCODE
    $catExists = Test-Path -LiteralPath $NormalizedOut
    $catJson = if ($catExists) { Get-Content -LiteralPath $NormalizedOut -Raw -Encoding UTF8 | ConvertFrom-Json } else { $null }
    $catOk = ($loaderExit -eq 0) -and $catExists -and ($null -ne $catJson) -and ($catJson.status.partialSimulation -eq $false)
    $detail = "source=$sourceLabel exit=$loaderExit partialSimulation=$($catJson.status.partialSimulation) counts=(m=$($catJson.status.counts.monsters),i=$($catJson.status.counts.items),c=$($catJson.status.counts.cards),s=$($catJson.status.counts.skills),g=$($catJson.status.counts.gemRanges))"
    if (-not $catOk -and $loaderOut) { $detail += " out=$(($loaderOut | Out-String).Trim())" }
    Record-Check 'CAT-01' 'Local Catalog Loader (ref -> normalized-catalog.json)' $catOk $detail
} catch {
    Record-Check 'CAT-01' 'Local Catalog Loader (ref -> normalized-catalog.json)' $false $_.Exception.Message
} finally {
    if ($TempRefDir -and (Test-Path -LiteralPath $TempRefDir)) {
        Remove-Item -LiteralPath $TempRefDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

# ------------------------------------------------------------------ EXE-01
$SanitizedProfile = ($ProfileName -replace '[^a-zA-Z0-9_-]', '')
if ([string]::IsNullOrEmpty($SanitizedProfile)) { $SanitizedProfile = 'smoke_v108' }
$SmokeProfileDir = Join-Path $env:USERPROFILE ".ragnaidle-desktop\profiles\$SanitizedProfile"
$SmokeWebViewDir = Join-Path $SmokeProfileDir 'webview2'
$Proc = $null
try {
    if (Test-Path -LiteralPath $SmokeProfileDir) {
        Remove-Item -LiteralPath $SmokeProfileDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    $wv2RuntimeFound = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\EdgeWebView\Application'),
        (Join-Path $env:ProgramFiles 'Microsoft\EdgeWebView\Application')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

    $Proc = Start-Process -FilePath $ExePath -ArgumentList @('--profile', $SanitizedProfile) -WorkingDirectory $DistDir -PassThru
    $deadline = (Get-Date).AddSeconds([Math]::Max(5, $TimeoutSeconds))
    $windowReady = $false
    $wv2DirReady = $false
    $wv2ChildSeen = $false
    $exitedEarly = $false

    while ((Get-Date) -lt $deadline) {
        $Proc.Refresh()
        if ($Proc.HasExited) {
            $exitedEarly = $true
            break
        }
        if ($Proc.MainWindowHandle -ne [IntPtr]::Zero) {
            $windowReady = $true
        }
        if (Test-Path -LiteralPath $SmokeWebViewDir) {
            $wv2DirReady = $true
        }
        $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($Proc.Id)" -ErrorAction SilentlyContinue
        if ($children | Where-Object { $_.Name -match 'msedgewebview2' }) {
            $wv2ChildSeen = $true
        }
        if ($windowReady -and $wv2DirReady -and $wv2ChildSeen -and (Test-Path -LiteralPath (Join-Path $SmokeProfileDir 'catalog-sync.log'))) {
            break
        }
        Start-Sleep -Milliseconds 400
    }

    $title = ''
    try { $Proc.Refresh(); $title = $Proc.MainWindowTitle } catch { }
    $catLogPath = Join-Path $SmokeProfileDir 'catalog-sync.log'
    $catLogSeen = Test-Path -LiteralPath $catLogPath
    $catLogLine = ''
    if ($catLogSeen) {
        $catLogLine = (Get-Content -LiteralPath $catLogPath -Tail 1 -ErrorAction SilentlyContinue | Out-String).Trim()
    }
    $exeOk = (-not $exitedEarly) -and $windowReady -and $wv2DirReady -and $catLogSeen
    $detail = "pid=$($Proc.Id) exitedEarly=$exitedEarly windowReady=$windowReady title='$title' wv2DirReady=$wv2DirReady wv2ChildSeen=$wv2ChildSeen runtimePresent=$([bool]$wv2RuntimeFound) hostCatalogLog=$catLogSeen [$catLogLine]"
    if ($exitedEarly) {
        $detail += " exitCode=$($Proc.ExitCode)"
    }
    Record-Check 'EXE-01' 'Compiled EXE Boot & WebView2 Init (isolated profile)' $exeOk $detail
} catch {
    Record-Check 'EXE-01' 'Compiled EXE Boot & WebView2 Init (isolated profile)' $false $_.Exception.Message
} finally {
    if ($null -ne $Proc) {
        try {
            $Proc.Refresh()
            if (-not $Proc.HasExited) {
                $null = $Proc.CloseMainWindow()
                Start-Sleep -Seconds 2
                $Proc.Refresh()
                if (-not $Proc.HasExited) {
                    Stop-Process -Id $Proc.Id -Force -ErrorAction SilentlyContinue
                    Start-Sleep -Seconds 1
                }
            }
        } catch { }
    }
    for ($retry = 0; $retry -lt 3; $retry++) {
        if (-not (Test-Path -LiteralPath $SmokeProfileDir)) { break }
        try {
            Remove-Item -LiteralPath $SmokeProfileDir -Recurse -Force -ErrorAction Stop
            break
        } catch {
            Start-Sleep -Milliseconds 600
        }
    }
}

# ------------------------------------------------------------------ RUN-01..04
$TmpNodeScript = Join-Path $LogDir "smoke-runtime-$Stamp.js"
$NodeHarnessCode = @'
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const distOptPath = process.argv[2];
const normCatPath = process.argv[3];
const expectedVersion = process.argv[4] || '1.0.8';
const code = fs.readFileSync(distOptPath, 'utf8');
const normCat = JSON.parse(fs.readFileSync(normCatPath, 'utf8'));

function emit(id, title, ok, detail) {
  console.log(JSON.stringify({ id, title, ok: Boolean(ok), detail: String(detail || '') }));
}

function makeSandbox(saveObj, extraLocal) {
  const saveKey = 'idle-ragnarok-save-v3::00000000-0000-4000-8000-000000000108';
  const store = new Map([[saveKey, JSON.stringify(saveObj)]]);
  if (extraLocal) Object.keys(extraLocal).forEach((k) => store.set(k, String(extraLocal[k])));
  const sStore = new Map([['__rio_smoke_session', 'ok']]);
  const consoleErrors = [];
  let hostMessageHandler = null;

  const makeEl = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '', className: '', style: {}, textContent: '', innerHTML: '', scrollTop: 0, value: 'auto',
    checked: false, children: [], attributes: {}, listeners: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] || null; },
    appendChild(c) { this.children.push(c); return c; },
    contains(c) { return this.children.includes(c); },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(ev, fn) { if (!this.listeners[ev]) this.listeners[ev] = []; this.listeners[ev].push(fn); },
    removeEventListener() {},
    select() {},
  });

  const localStorage = {
    get length() { return store.size; },
    key(i) { return Array.from(store.keys())[i] || null; },
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
  };
  const sessionStorage = {
    get length() { return sStore.size; },
    key(i) { return Array.from(sStore.keys())[i] || null; },
    getItem(k) { return sStore.has(k) ? sStore.get(k) : null; },
    setItem(k, v) { sStore.set(k, String(v)); },
    removeItem(k) { sStore.delete(k); },
  };

  const doc = {
    hidden: false, readyState: 'complete',
    documentElement: makeEl('html'), head: makeEl('head'), body: makeEl('body'),
    createElement: (t) => makeEl(t), getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (String(sel).includes('script[type="module"]')) {
        return [{ getAttribute: (k) => (k === 'src' ? '/assets/jogo-smoke108.js' : null), src: 'https://www.ragnaidle.com.br/assets/jogo-smoke108.js' }];
      }
      return [];
    },
    addEventListener() {}, removeEventListener() {}, execCommand: () => false,
  };

  const win = {
    location: { origin: 'https://www.ragnaidle.com.br', href: 'https://www.ragnaidle.com.br/play', pathname: '/play', search: '' },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'smoke-exe-v108' },
    __rioHostAuthorized: 'f'.repeat(64),
    chrome: {
      webview: {
        postMessage() {},
        addEventListener(ev, fn) { if (ev === 'message') hostMessageHandler = fn; },
        removeEventListener() {},
      },
    },
    localStorage, sessionStorage, document: doc,
    console: { log() {}, warn() {}, info() {}, debug() {}, error(...a) { consoleErrors.push(a.join(' ')); } },
    performance: { now: () => Date.now() },
    requestAnimationFrame: (cb) => { cb(); return 1; }, cancelAnimationFrame() {},
    requestIdleCallback: (cb) => { cb({ timeRemaining: () => 50, didTimeout: false }); return 1; }, cancelIdleCallback() {},
    setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {},
    setInterval: () => 1, clearInterval() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
    CustomEvent: function CustomEvent(t, i) { this.type = t; this.detail = i && i.detail; },
    StorageEvent: function StorageEvent(t, i) { this.type = t; Object.assign(this, i || {}); },
    Event: function Event(t) { this.type = t; },
    URL, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, WeakMap,
    Promise, Error, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  };
  win.window = win; win.self = win; win.globalThis = win;

  const ctx = vm.createContext(win);
  new vm.Script(code, { filename: 'dist/optimizer.user.js' }).runInContext(ctx);
  return {
    dbg: win.__rioDebug,
    saveKey,
    store,
    consoleErrors,
    dispatchHostMessage(data) {
      if (typeof hostMessageHandler === 'function') hostMessageHandler({ data });
    },
  };
}

function makeSave(extra) {
  return Object.assign({
    saveSeq: 2001,
    worldEpoch: '1',
    currentMap: 'prt_fild08',
    party: ['h1', 'h2', 'h3', 'h4'],
    matFav: ['uid_fav'],
    heroes: [
      { id: 'h1', name: 'Atk', class: 'Rune Knight', level: 175, stats: { str: 100, agi: 60, vit: 70, int: 20, dex: 60, luk: 30 }, equip: { rightHand: { uid: 'uid_old_w', aegis: 'Blade_Test', atk: 100, refine: 4, identified: true } } },
      { id: 'h2', name: 'Tank', class: 'Royal Guard', level: 175, stats: { str: 50, agi: 30, vit: 120, int: 40, dex: 50, luk: 20 }, equip: {} },
      { id: 'h3', name: 'Sup', class: 'Arch Bishop', level: 175, stats: { str: 20, agi: 40, vit: 80, int: 110, dex: 70, luk: 30 }, equip: {} },
      { id: 'h4', name: 'Mag', class: 'Warlock', level: 175, stats: { str: 10, agi: 40, vit: 60, int: 125, dex: 80, luk: 30 }, equip: {} },
    ],
    inventory: [
      { uid: 'uid_bazar', aegis: 'Ring_Bazar', slot: 'acc1', atk: 90, refine: 2, identified: true },
      { uid: 'uid_new_w', aegis: 'Blade_New', slot: 'rightHand', atk: 160, refine: 4, identified: true },
      { uid: 'uid_fav', aegis: 'Blade_Fav', slot: 'rightHand', atk: 200, refine: 5, identified: true },
    ],
    bazarListings: [{ uid: 'uid_bazar', status: 'active' }],
  }, extra || {});
}

(async () => {
  // RUN-01
  try {
    const save = makeSave();
    const env = makeSandbox(save, { 'sb-demo-auth-token': 'SECRET_SHOULD_NOT_LEAK' });
    const mockEsm = {
      itemCatalog: { i1: { id: 'i1' } },
      cardCatalog: { c1: { id: 'c1', slot: 'armor' } },
      Ol: [{ id: 'm1', hp: 10000 }],
      actions: {
        inv_socket_card: () => ({ ok: true }),
        hydrateInventoryFromServer: () => ({ ok: true }),
      },
    };
    await env.dbg.loadGameEsmModuleAsync(async () => mockEsm);
    const diag = JSON.parse(env.dbg.buildDriftDiagnosticJson());
    assert.strictEqual(diag.scriptVersion, expectedVersion);
    assert.strictEqual(env.consoleErrors.length, 0);
    assert.strictEqual(diag.esmStoreLoaded, true);
    assert.ok(diag.bazarProtectedCount >= 1);
    assert.ok(diag.storageAudit && typeof diag.storageAudit === 'object');
    emit('RUN-01', `dist/optimizer.user.js v${expectedVersion} boot & zero console.error`, true, `version=${diag.scriptVersion} esmStoreLoaded=${diag.esmStoreLoaded} bazarProtected=${diag.bazarProtectedCount} consoleErrors=${env.consoleErrors.length}`);

    // RUN-02
    try {
      const beforeCats = env.dbg.getCatalogStatus();
      env.dispatchHostMessage({ source: 'rio_host', type: 'catalog_sync', catalog: normCat });
      const afterValid = env.dbg.getCatalogStatus();
      assert.strictEqual(afterValid.partialSimulation, false);
      const validMonsterCount = env.dbg.getNormalizedLocalCatalog().monsters.validCount;
      const validItemCount = env.dbg.getNormalizedLocalCatalog().items.validCount;
      const validCardCount = env.dbg.getNormalizedLocalCatalog().cards.validCount;

      const bads = [
        { k: 'malformed_json', c: '{truncated', r: 'invalid_json_string' },
        { k: 'empty_obj', c: {}, r: 'empty_or_invalid_payload' },
        { k: 'truncated_bundle', c: { report: { truncatedFiles: [{ domain: 'monsters', file: 'monsters.json', status: 'truncated_json' }] }, domains: {} }, r: 'truncated_payload' },
        { k: 'null_payload', c: null, r: 'null_or_missing_payload' },
      ];
      for (const b of bads) {
        env.dispatchHostMessage({ source: 'rio_host', type: 'catalog_sync', catalog: b.c });
        assert.strictEqual(env.dbg.getCatalogStatus().partialSimulation, false, `overwritten by ${b.k}`);
        assert.strictEqual(env.dbg.getNormalizedLocalCatalog().monsters.validCount, validMonsterCount);
        assert.strictEqual(env.dbg.getNormalizedLocalCatalog().items.validCount, validItemCount);
        assert.strictEqual(env.dbg.getNormalizedLocalCatalog().cards.validCount, validCardCount);
        assert.strictEqual(env.dbg.getLastCatalogSyncRejection().reason, b.r);
      }
      assert.strictEqual(env.consoleErrors.length, 0);
      emit('RUN-02', 'catalog_sync valid ingest & safe rejection', true, `valid(m=${validMonsterCount},i=${validItemCount},c=${validCardCount}) rejectedBad=${bads.length} priorEsmPartial=${beforeCats.partialSimulation} consoleErrors=0`);
    } catch (e) {
      emit('RUN-02', 'catalog_sync valid ingest & safe rejection', false, e.message);
    }

    // RUN-03
    try {
      const diagRaw = env.dbg.buildDriftDiagnosticJson();
      const d = JSON.parse(diagRaw);
      assert.ok(d.catalogStatus && typeof d.catalogStatus.partialSimulation === 'boolean');
      assert.strictEqual(typeof d.esmStoreLoaded, 'boolean');
      assert.strictEqual(typeof d.bazarProtectedCount, 'number');
      assert.ok(d.storageAudit && Array.isArray(d.storageAudit.localKeys) && Array.isArray(d.storageAudit.localGameKeys));
      assert.strictEqual(d.storageAudit.localKeys.length, d.storageAudit.localGameKeys.length);
      assert.ok(d.storageAudit.localKeys.length >= 1, 'localKeys must be populated');
      assert.strictEqual(diagRaw.includes('SECRET_SHOULD_NOT_LEAK'), false, 'Auth token leaked into diagnostic JSON');
      emit('RUN-03', 'Diagnostic JSON contract & zero auth leak', true, `partialSimulation=${d.catalogStatus.partialSimulation} esmStoreLoaded=${d.esmStoreLoaded} bazarProtectedCount=${d.bazarProtectedCount} localKeys=${d.storageAudit.localKeys.length} authLeaked=false`);
    } catch (e) {
      emit('RUN-03', 'Diagnostic JSON contract & zero auth leak', false, e.message);
    }

    // RUN-04
    try {
      // PERMITIDAS allowlist
      const denyRes = env.dbg.callGameAllowedAction('wipe_account', {});
      assert.strictEqual(denyRes.reason, 'action_not_allowed');
      const allowRes = env.dbg.callGameAllowedAction('inv_socket_card', { uid: 'x' });
      assert.strictEqual(allowRes.ok, true);

      // Combat locks: Torre / Covil / WB
      for (const flag of ['towerRunning', 'covilRunning', 'wbActive']) {
        const lSave = makeSave({ [flag]: true });
        const lEnv = makeSandbox(lSave);
        const lRes = lEnv.dbg.callGameAllowedAction('inv_socket_card', {});
        assert.strictEqual(lRes.reason, 'combat_locked', `Expected combat_locked for ${flag}`);
      }

      // Bazar veto
      const bazarSet = env.dbg.extractActiveBazarUidSet(save, null);
      assert.strictEqual(env.dbg.classifyItemSafety({ uid: 'uid_bazar' }, 7, bazarSet).vetoReason, 'bazarListed');

      // Readback proof statuses: CONFIRMADO_NO_SAVE, REVERTIDO_PELO_HOST, NO_OP, FALHOU (no_committed_payload)
      const rbSave = makeSave();
      rbSave.heroes[0].equip.rightHand = { uid: 'uid_new_w' };
      rbSave.heroes[0].equip.armor = { uid: 'uid_old_a' };
      rbSave.heroes[0].equip.shoes = { uid: 'uid_same_s' };
      const rbEnv = makeSandbox(rbSave);
      const rbRes = rbEnv.dbg.verifyCommittedSaveReadback({
        saveKey: rbEnv.saveKey,
        expectedSaveSeq: 2001,
        prevParty: ['h1', 'h2', 'h3', 'h4'],
        expectedParty: ['h1', 'h2', 'h3', 'h4'],
        expectedChecks: {
          equip: [
            { stepId: 's_ok', heroIndex: 0, heroName: 'Atk', slotKey: 'rightHand', prevUid: 'uid_old_w', expectedUid: 'uid_new_w' },
            { stepId: 's_rev', heroIndex: 0, heroName: 'Atk', slotKey: 'armor', prevUid: 'uid_old_a', expectedUid: 'uid_new_a' },
            { stepId: 's_noop', heroIndex: 0, heroName: 'Atk', slotKey: 'shoes', prevUid: 'uid_same_s', expectedUid: 'uid_same_s' },
          ],
        },
      });
      assert.strictEqual(rbRes.stepProofs.s_ok.statusCode, 'CONFIRMADO_NO_SAVE');
      assert.strictEqual(rbRes.stepProofs.s_rev.statusCode, 'REVERTIDO_PELO_HOST');
      assert.strictEqual(rbRes.stepProofs.s_noop.statusCode, 'NO_OP');
      const rbFail = rbEnv.dbg.verifyCommittedSaveReadback({ saveKey: '' });
      assert.strictEqual(rbFail.ok, false);
      assert.strictEqual(rbFail.reason, 'no_committed_payload');

      // Extended planning smoke checks (Covil 3F, Deck Rotation, liberar[])
      const covil = env.dbg.buildCovilThreePhasePlan(save, {});
      assert.strictEqual(covil.phases.length, 3);
      assert.ok(covil.phase3Deck && covil.phase3Deck.members.length === 4);
      const rot = env.dbg.buildDeckRotationPlan(save, { covilPhases: covil });
      assert.ok(rot.decks.covil_phase3 && rot.rotationSteps.length === 8);
      const rel = env.dbg.buildCardReleaseAndSwapPlan(save, ['h1', 'h2', 'h3', 'h4'], { minRefineProtect: 7 });
      assert.ok(Array.isArray(rel.liberar) && Array.isArray(rel.blocked));

      emit('RUN-04', 'Runtime invariants (PERMITIDAS, locks, bazar, readback, plans)', true, 'allowlist=OK locks(tower/covil/wb)=OK bazarVeto=OK readback(CONFIRMADO_NO_SAVE,REVERTIDO_PELO_HOST,NO_OP,FALHOU_path)=OK covil3F=OK decks=OK liberar=OK');
    } catch (e) {
      emit('RUN-04', 'Runtime invariants (PERMITIDAS, locks, bazar, readback)', false, e.message);
    }
  } catch (e) {
    emit('RUN-01', `dist/optimizer.user.js v${expectedVersion} boot & zero console.error`, false, e.message);
  }
})().catch((e) => {
  emit('RUN-FATAL', 'Runtime harness fatal error', false, e.message);
  process.exit(1);
});
'@

try {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($TmpNodeScript, $NodeHarnessCode, $utf8NoBom)
    $nodeOut = & node $TmpNodeScript $DistOptPath $NormalizedOut $ExpectedVersion 2>&1
    $parsedCount = 0
    foreach ($line in $nodeOut) {
        $txt = [string]$line
        if ($txt.TrimStart().StartsWith('{')) {
            try {
                $obj = $txt | ConvertFrom-Json
                Record-Check $obj.id $obj.title ([bool]$obj.ok) $obj.detail
                $parsedCount++
            } catch {
                Write-LogLine "NODE_OUT: $txt"
            }
        } else {
            Write-LogLine "NODE_OUT: $txt"
        }
    }
    if ($parsedCount -eq 0) {
        Record-Check 'RUN-01' 'Runtime Node Harness Execution' $false ("No structured results emitted (exit=$LASTEXITCODE)")
    }
} catch {
    Record-Check 'RUN-01' 'Runtime Node Harness Execution' $false $_.Exception.Message
} finally {
    if (Test-Path -LiteralPath $TmpNodeScript) {
        Remove-Item -LiteralPath $TmpNodeScript -Force -ErrorAction SilentlyContinue
    }
}

# ------------------------------------------------------------------ Summary
$passCount = @($Results | Where-Object { $_.Status -eq 'PASS' }).Count
$failCount = @($Results | Where-Object { $_.Status -eq 'FAIL' }).Count
Write-LogLine "=== SUMMARY: PASS=$passCount | FAIL=$failCount | LOG=$LogFile ==="
$Results | Format-Table Id, Status, Title, Detail -AutoSize | Out-String | Write-Host

if ($failCount -gt 0) {
    exit 1
}
exit 0
