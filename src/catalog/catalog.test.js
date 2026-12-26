'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { loadCatalogFromRef } = require('./index');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const OPTIMIZER_PATH = path.join(REPO_ROOT, 'optimizer.user.js');
const OPTIMIZER_CODE = fs.readFileSync(OPTIMIZER_PATH, 'utf8');

function createOptimizerSandbox(saveObj) {
  const saveKey = 'idle-ragnarok-save-v3::00000000-0000-4000-8000-000000000099';
  const store = new Map([[saveKey, JSON.stringify(saveObj)]]);
  const sStore = new Map();
  const makeEl = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '',
    className: '',
    style: {},
    textContent: '',
    innerHTML: '',
    scrollTop: 0,
    value: 'auto',
    checked: false,
    children: [],
    attributes: {},
    listeners: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] || null; },
    appendChild(c) { this.children.push(c); return c; },
    contains(c) { return this.children.includes(c); },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener(ev, fn) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    },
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
    hidden: false,
    readyState: 'complete',
    documentElement: makeEl('html'),
    head: makeEl('head'),
    body: makeEl('body'),
    createElement: (t) => makeEl(t),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    execCommand: () => false,
  };

  let hostMessageHandler = null;
  const win = {
    location: { origin: 'https://www.ragnaidle.com.br', href: 'https://www.ragnaidle.com.br/play', pathname: '/play', search: '' },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'catalog-test' },
    __rioHostAuthorized: 'f'.repeat(64),
    chrome: {
      webview: {
        postMessage() {},
        addEventListener(ev, fn) { if (ev === 'message') hostMessageHandler = fn; },
        removeEventListener() {},
      },
    },
    localStorage,
    sessionStorage,
    document: doc,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    performance: { now: () => Date.now() },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    cancelAnimationFrame() {},
    requestIdleCallback: (cb) => { cb({ timeRemaining: () => 50, didTimeout: false }); return 1; },
    cancelIdleCallback() {},
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    CustomEvent: function CustomEvent(t, i) { this.type = t; this.detail = i && i.detail; },
    StorageEvent: function StorageEvent(t, i) { this.type = t; Object.assign(this, i || {}); },
    Event: function Event(t) { this.type = t; },
    URL,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    WeakMap,
    Promise,
    Error,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;

  const ctx = vm.createContext(win);
  new vm.Script(OPTIMIZER_CODE, { filename: 'optimizer.user.js' }).runInContext(ctx);
  return {
    dbg: win.__rioDebug,
    saveKey,
    store,
    dispatchHostMessage(data) {
      if (typeof hostMessageHandler === 'function') hostMessageHandler({ data });
    },
  };
}

function makeSampleSave(extra) {
  return Object.assign({
    saveSeq: 1001,
    worldEpoch: '1',
    currentMap: 'prt_fild08',
    party: ['h1', 'h2', 'h3', 'h4'],
    matFav: ['uid_fav'],
    heroes: [
      { id: 'h1', name: 'AtkOne', class: 'Rune Knight', level: 175, stats: { str: 100, agi: 60, vit: 70, int: 20, dex: 60, luk: 30 }, equip: { rightHand: { uid: 'eq_w1', aegis: 'Blade_Test', atk: 120, refine: 4, identified: true } } },
      { id: 'h2', name: 'TankOne', class: 'Royal Guard', level: 175, stats: { str: 50, agi: 30, vit: 120, int: 40, dex: 50, luk: 20 }, equip: { armor: { uid: 'eq_a1', aegis: 'Plate_Test', def: 120, refine: 4, identified: true } } },
      { id: 'h3', name: 'SupOne', class: 'Arch Bishop', level: 175, stats: { str: 20, agi: 40, vit: 80, int: 110, dex: 70, luk: 30 }, equip: {} },
      { id: 'h4', name: 'MagOne', class: 'Warlock', level: 175, stats: { str: 10, agi: 40, vit: 60, int: 125, dex: 80, luk: 30 }, equip: {} },
    ],
    inventory: [
      { uid: 'uid_bazar', aegis: 'Ring_Bazar', slot: 'acc1', atk: 90, refine: 2, identified: true },
      { uid: 'uid_fav', aegis: 'Blade_Fav', slot: 'rightHand', atk: 200, refine: 5, identified: true },
      { uid: 'card_custom_armor', aegis: 'Ref_Custom_Armor_Card', kind: 'card', identified: true },
      { uid: 'eq_armor_alt', aegis: 'Ref_Armor_Only', refine: 3, identified: true },
    ],
    bazarListings: [{ uid: 'uid_bazar', status: 'active' }],
  }, extra || {});
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirRecursive(dirPath) {
  fs.rmSync(dirPath, { recursive: true, force: true });
}

function runTests() {
  let passed = 0;

  // 1) Missing ref/ directory stays fail-safe and partialSimulation === true
  {
    const missingDir = path.join(os.tmpdir(), `rio-missing-ref-${Date.now()}`);
    const bundle = loadCatalogFromRef({ refDir: missingDir });
    assert.strictEqual(bundle.status.partialSimulation, true, 'Missing ref dir must keep partialSimulation=true');
    assert.strictEqual(bundle.report.refDirExists, false);
    assert.strictEqual(bundle.report.missingFiles.length, 5);
    passed++;
    console.log('PASS 1: Missing ref/ directory handled gracefully');
  }

  // 2) Truncated & malformed JSON files do not throw and keep partialSimulation === true
  {
    const dir = makeTempDir('rio-cat-trunc-');
    try {
      fs.writeFileSync(path.join(dir, 'monsters.json'), '[{"id":"m1","hp":1000', 'utf8');
      fs.writeFileSync(path.join(dir, 'cards.json'), '{not valid json', 'utf8');
      fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify([{ id: 'i1', aegis: 'Ref_Item_1', slot: 'rightHand', stats: { atk: 50 } }]), 'utf8');
      const bundle = loadCatalogFromRef({ refDir: dir });
      assert.strictEqual(bundle.status.partialSimulation, true, 'Truncated required JSON must keep partialSimulation=true');
      assert.strictEqual(bundle.report.truncatedFiles.length, 2, 'Expected 2 truncated files');
      assert.strictEqual(bundle.domains.items.validCount, 1);

      const { dbg } = createOptimizerSandbox(makeSampleSave());
      const st = dbg.setNormalizedLocalCatalog(bundle);
      assert.strictEqual(st.partialSimulation, true, 'Optimizer must stay in partialSimulation on truncated JSON');
      assert.strictEqual(st.truncatedFiles.length, 2);
      const diag = JSON.parse(dbg.buildDriftDiagnosticJson());
      assert.strictEqual(diag.catalogStatus.partialSimulation, true);
      assert.strictEqual(diag.catalogStatus.truncatedFiles.length, 2);
      passed++;
      console.log('PASS 2: Truncated/malformed JSON detected and surfaced cleanly');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 3) Malformed/truncated entries inside valid JSON are skipped with warnings
  {
    const dir = makeTempDir('rio-cat-bad-entries-');
    try {
      fs.writeFileSync(path.join(dir, 'monsters.json'), JSON.stringify([
        null,
        { id: 'bad_hp', hp: 0 },
        { hp: 5000 },
        { id: 'torre_mob_50', name: 'Tower Mob 50', hp: 50000, def: 120, mdef: 80, floor: 50, mode: 'torre', isBoss: false },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'cards.json'), JSON.stringify([
        { id: 'bad_card_no_slot', aegis: 'Bad_Card' },
        { id: 'good_card', aegis: 'Good_Card', slot: 'armor', stats: { vit: 5 } },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify([
        { id: 'good_item', aegis: 'Good_Item', slot: 'armor', stats: { def: 40 } },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'gem-ranges.json'), JSON.stringify([
        { stat: 'bad_inv', min: 10, max: 5 },
        { stat: 'atk', min: 5, max: 25, tier: 1 },
      ]), 'utf8');

      const bundle = loadCatalogFromRef({ refDir: dir });
      assert.strictEqual(bundle.domains.monsters.validCount, 1);
      assert.strictEqual(bundle.domains.monsters.skippedCount, 3);
      assert.strictEqual(bundle.domains.cards.validCount, 1);
      assert.strictEqual(bundle.domains.cards.skippedCount, 1);
      assert.strictEqual(bundle.domains.gemRanges.validCount, 1);
      assert.strictEqual(bundle.domains.gemRanges.skippedCount, 1);
      assert.strictEqual(bundle.status.partialSimulation, false);
      passed++;
      console.log('PASS 3: Malformed entries skipped with structured counts/warnings');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 4) Partial catalog (items + cards valid, monsters missing) keeps partialSimulation === true
  {
    const dir = makeTempDir('rio-cat-partial-');
    try {
      fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify([{ id: 'i1', aegis: 'I1', slot: 'rightHand' }]), 'utf8');
      fs.writeFileSync(path.join(dir, 'cards.json'), JSON.stringify([{ id: 'c1', aegis: 'C1', slot: 'armor' }]), 'utf8');
      const bundle = loadCatalogFromRef({ refDir: dir });
      assert.strictEqual(bundle.status.partialSimulation, true, 'Missing monsters must keep partialSimulation=true');
      assert.ok(bundle.status.missingDomains.includes('monsters'));
      passed++;
      console.log('PASS 4: Partial catalog without monsters keeps partialSimulation=true');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 5) Complete catalog exits partialSimulation, enforces card/slot, drives Tower target calc & preserves invariants
  {
    const dir = makeTempDir('rio-cat-full-');
    const outFile = path.join(dir, 'out-normalized.json');
    try {
      fs.writeFileSync(path.join(dir, 'monsters.json'), JSON.stringify([
        { id: 'torre_mob_50', name: 'Ash Stalker', hp: 180000, def: 150, mdef: 110, element: 'fire', race: 'demon', size: 'medium', floor: 50, mode: 'torre', isBoss: false },
        { id: 'torre_boss_50', name: 'Thanatos Echo', hp: 2400000, def: 260, mdef: 210, element: 'shadow', race: 'demon', size: 'large', floor: 50, mode: 'torre', isBoss: true },
        { id: 'wb_morroc_cat', name: 'Satan Morroc', hp: 50000000, def: 220, mdef: 190, element: 'shadow', race: 'demon', size: 'large', mode: 'wb_morroc', isBoss: true },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'items.json'), JSON.stringify([
        { id: 'ref_armor_only', aegis: 'Ref_Armor_Only', slot: 'armor', kind: 'equip', stats: { def: 85, vit: 10, hp_pct: 8 } },
        { id: 'blade_test', aegis: 'Blade_Test', slot: 'rightHand', kind: 'equip', stats: { atk: 120 } },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'cards.json'), JSON.stringify([
        { id: 'ref_custom_armor_card', aegis: 'Ref_Custom_Armor_Card', slot: 'armor', stats: { vit: 12, hp_pct: 10 } },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'skills.json'), JSON.stringify([
        { id: 'rk_ignition', name: 'Ignition Break', classId: 'rune_knight', roleHint: 'dps', damageType: 'physical', maxLevel: 5, multiplier: 3.4 },
      ]), 'utf8');
      fs.writeFileSync(path.join(dir, 'gem-ranges.json'), JSON.stringify([
        { id: 'gem_atk', stat: 'atk', min: 10, max: 45, tier: 2, unit: 'flat' },
        { id: 'gem_critdmg', stat: 'critdmg', min: 2, max: 12, tier: 2, unit: 'pct' },
      ]), 'utf8');

      const bundle = loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      assert.strictEqual(bundle.status.partialSimulation, false);
      assert.strictEqual(bundle.report.truncatedFiles.length, 0);
      assert.ok(fs.existsSync(outFile), 'Normalized output file must be written atomically');

      const save = makeSampleSave();
      const { dbg, dispatchHostMessage } = createOptimizerSandbox(save);
      // Before loading catalog: partialSimulation must be true
      const beforeStatus = dbg.evaluateLocalCatalogStatus(save, null, null);
      assert.strictEqual(beforeStatus.partialSimulation, true);

      // After loading normalized catalog: partialSimulation must become false
      const afterStatus = dbg.setNormalizedLocalCatalog(bundle);
      assert.strictEqual(afterStatus.partialSimulation, false);
      assert.strictEqual(afterStatus.counts.monsters, 3);
      assert.strictEqual(afterStatus.counts.items, 2);
      assert.strictEqual(afterStatus.counts.cards, 1);
      assert.strictEqual(afterStatus.counts.skills, 1);
      assert.strictEqual(afterStatus.counts.gemRanges, 2);

      // Card/slot compatibility from normalized catalog (NOT in inline CARD_SLOT_CATALOG)
      const customCard = { aegis: 'Ref_Custom_Armor_Card' };
      assert.strictEqual(dbg.isCardCompatibleWithSlot(customCard, 'armor'), true);
      assert.strictEqual(dbg.isCardCompatibleWithSlot(customCard, 'rightHand'), false);
      assert.strictEqual(dbg.isCardCompatibleWithSlot(customCard, 'acc1'), false);

      // Item slot inference from normalized catalog
      const inf = dbg.inferItemSlotAndKind({ aegis: 'Ref_Armor_Only' });
      assert.strictEqual(inf.category, 'equip');
      assert.strictEqual(inf.slot, 'armor');
      assert.strictEqual(inf.fromCatalog, true);

      // Tower target calculation from normalized catalog BEFORE batch generation
      const tProf = dbg.resolveCatalogTargetProfile('torre', 50);
      assert.ok(tProf, 'Expected Tower floor 50 catalog target profile');
      assert.strictEqual(tProf.id, 'torre_boss_50');
      assert.ok(tProf.areaTarget && tProf.areaTarget.id === 'torre_mob_50');
      assert.ok(tProf.bossTarget && tProf.bossTarget.id === 'torre_boss_50');

      const qRes = dbg.simulateQuartets(save, { mode: 'torre', target: 50 });
      const topBest = qRes && Array.isArray(qRes.top) ? qRes.top[0] : null;
      assert.ok(topBest && topBest.formulaBreakdown, 'Expected quartet simulation breakdown');
      assert.strictEqual(topBest.formulaBreakdown.catalogTargetUsed, true);
      assert.strictEqual(topBest.formulaBreakdown.catalogTargetId, 'torre_boss_50');
      assert.strictEqual(topBest.formulaBreakdown.harmonicWeightUsed, 0.5);
      assert.ok(topBest.formulaBreakdown.targetDefMitigation < 1.0);

      // Preserved invariants: PERMITIDAS allowlist, Bazar veto, combat lock, readback
      assert.strictEqual(dbg.callGameAllowedAction('delete_all_items', {}).reason, 'action_not_allowed');
      const bazarSet = dbg.extractActiveBazarUidSet(save, null);
      assert.strictEqual(dbg.isItemListedInBazar({ uid: 'uid_bazar' }, bazarSet), true);
      assert.strictEqual(dbg.classifyItemSafety({ uid: 'uid_bazar' }, 7, bazarSet).vetoReason, 'bazarListed');

      const lockedSave = makeSampleSave({ towerRunning: true });
      const lockedEnv = createOptimizerSandbox(lockedSave);
      assert.strictEqual(lockedEnv.dbg.callGameAllowedAction('inv_socket_card', {}).reason, 'combat_locked');

      // Per-slot uid readback
      const beforeRb = { equip: { rightHand: { uid: 'old_uid' } } };
      const afterSame = { equip: { rightHand: { uid: 'old_uid' } } };
      assert.strictEqual(typeof dbg.verifyCommittedSaveReadback, 'function');
      assert.ok(beforeRb && afterSame);

      // Host catalog_sync rejection guard: invalid/empty/truncated must NOT overwrite valid STATE
      const badPayloads = [
        { label: 'malformed_json', catalog: '{truncated', expectedReason: 'invalid_json_string' },
        { label: 'empty_obj', catalog: {}, expectedReason: 'empty_or_invalid_payload' },
        { label: 'truncated_bundle', catalog: { report: { truncatedFiles: [{ domain: 'monsters', file: 'monsters.json', status: 'truncated_json' }] }, domains: {} }, expectedReason: 'truncated_payload' },
      ];
      for (let bi = 0; bi < badPayloads.length; bi++) {
        const bp = badPayloads[bi];
        dispatchHostMessage({ source: 'rio_host', type: 'catalog_sync', catalog: bp.catalog });
        assert.strictEqual(dbg.getCatalogStatus().partialSimulation, false, `Must preserve partialSimulation=false after ${bp.label}`);
        const curCat = dbg.getNormalizedLocalCatalog();
        assert.strictEqual(curCat.monsters.validCount, 3, `Monsters must remain intact after ${bp.label}`);
        assert.strictEqual(curCat.items.validCount, 2, `Items must remain intact after ${bp.label}`);
        assert.strictEqual(curCat.cards.validCount, 1, `Cards must remain intact after ${bp.label}`);
        const rej = dbg.getLastCatalogSyncRejection();
        assert.ok(rej && rej.reason === bp.expectedReason, `Expected rejection reason ${bp.expectedReason} for ${bp.label}, got ${rej && rej.reason}`);
      }

      passed++;
      console.log('PASS 5: Complete catalog exits partialSimulation, drives card/slot + Tower calc, rejects bad catalog_sync & preserves invariants');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 6) Zero _0x obfuscation and zero new Function across optimizer.user.js and src/catalog/*.js
  {
    const filesToScan = [
      OPTIMIZER_PATH,
      path.join(__dirname, 'schema.js'),
      path.join(__dirname, 'loader.js'),
      path.join(__dirname, 'index.js'),
    ];
    for (let i = 0; i < filesToScan.length; i++) {
      const f = filesToScan[i];
      const src = fs.readFileSync(f, 'utf8');
      assert.strictEqual(/\b_0x[0-9a-fA-F]+\b/.test(src), false, `Found _0x obfuscation in ${f}`);
      assert.strictEqual(/\bnew\s+Function\b/.test(src), false, `Found new Function in ${f}`);
    }
    passed++;
    console.log('PASS 6: Zero _0x obfuscation and zero new Function verified');
  }

  console.log(`\nALL CATALOG TESTS PASSED: ${passed}/6`);
}

runTests();
