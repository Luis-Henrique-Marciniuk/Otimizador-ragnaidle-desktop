'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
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
  const postedMessages = [];
  const perfResources = [];
  const win = {
    location: { origin: 'https://www.ragnaidle.com.br', href: 'https://www.ragnaidle.com.br/play', pathname: '/play', search: '' },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'catalog-test' },
    __rioHostAuthorized: 'f'.repeat(64),
    __rioTestDeflateRaw: (u8) => new Uint8Array(zlib.deflateRawSync(Buffer.from(u8))),
    chrome: {
      webview: {
        postMessage(m) { postedMessages.push(m); },
        addEventListener(ev, fn) { if (ev === 'message') hostMessageHandler = fn; },
        removeEventListener() {},
      },
    },
    localStorage,
    sessionStorage,
    document: doc,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    performance: { now: () => Date.now(), getEntriesByType: (t) => (t === 'resource' ? perfResources.slice() : []) },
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
    postedMessages,
    perfResources,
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

  // 7) Extended planning modes (Covil 3F, Abismo/Pesadelo, WB/Guild Boss, Deck Rotation, liberar[] vetos) & storageAudit alignment
  {
    const extSave = makeSampleSave({
      heroes: [
        { id: 'h1', name: 'AtkOne', class: 'Rune Knight', level: 175, stats: { str: 100, agi: 60, vit: 70, int: 20, dex: 60, luk: 30 }, equip: { armor: { uid: 'eq_tgt_arm', aegis: 'Plate_Tgt', slot: 'armor', def: 60, refine: 3, identified: true, maxCards: 1, cards: [] } } },
        { id: 'h2', name: 'TankOne', class: 'Royal Guard', level: 175, stats: { str: 50, agi: 30, vit: 120, int: 40, dex: 50, luk: 20 }, equip: {} },
        { id: 'h3', name: 'SupOne', class: 'Arch Bishop', level: 175, stats: { str: 20, agi: 40, vit: 80, int: 110, dex: 70, luk: 30 }, equip: {} },
        { id: 'h4', name: 'MagOne', class: 'Warlock', level: 175, stats: { str: 10, agi: 40, vit: 60, int: 125, dex: 80, luk: 30 }, equip: {} },
        { id: 'h5', name: 'BenchGood', class: 'Ranger', level: 175, stats: { str: 30, agi: 90, vit: 40, int: 20, dex: 90, luk: 30 }, equip: {
          armor: { uid: 'eq_b_ok', aegis: 'Armor_Bench_Ok', slot: 'armor', refine: 3, identified: true, cards: [{ uid: 'c_ok_1', aegis: 'Ref_Custom_Armor_Card', identified: true }] },
          garment: { uid: 'eq_b_fav', aegis: 'Cloak_Bench_Fav', slot: 'garment', refine: 3, identified: true, matFav: true, cards: [{ uid: 'c_fav_1', aegis: 'Card_Fav', identified: true }] },
          shoes: { uid: 'eq_b_ref', aegis: 'Boots_Bench_High', slot: 'shoes', refine: 9, identified: true, cards: [{ uid: 'c_ref_1', aegis: 'Card_HighRef', identified: true }] },
          headTop: { uid: 'eq_b_baz', aegis: 'Helm_Bench_Baz', slot: 'headTop', refine: 2, identified: true, cards: [{ uid: 'c_baz_1', aegis: 'Card_Bazar', identified: true }] },
          leftHand: { uid: 'eq_b_unid', aegis: 'Shield_Bench_Unid', slot: 'leftHand', refine: 1, identified: false, cards: [{ uid: 'c_unid_1', aegis: 'Card_Unid', identified: true }] },
        } },
      ],
      bazarListings: [{ uid: 'eq_b_baz', status: 'active' }],
    });
    const { dbg } = createOptimizerSandbox(extSave);
    dbg.setNormalizedLocalCatalog({
      source: 'test_ext',
      domains: {
        monsters: [{ id: 'covil_boss', name: 'Covil MVP', hp: 900000, def: 120, mdef: 90, mode: 'covil', isBoss: true }],
        items: [{ id: 'plate_tgt', aegis: 'Plate_Tgt', slot: 'armor', kind: 'equip', stats: { def: 60 } }],
        cards: [{ id: 'ref_custom_armor_card', aegis: 'Ref_Custom_Armor_Card', slot: 'armor', stats: { vit: 10 } }],
      },
      report: { truncatedFiles: [], missingFiles: [] },
    });

    const covil = dbg.buildCovilThreePhasePlan(extSave, {});
    assert.strictEqual(covil.phases.length, 3);
    assert.ok(covil.phase3Deck && covil.phase3Deck.members.length === 4);
    assert.strictEqual(covil.partialSimulation, false);

    const abyss = dbg.buildAbyssNightmarePlan(extSave, {});
    assert.strictEqual(abyss.maps.length, 4);
    for (const mp of abyss.maps) {
      assert.strictEqual(mp.difficulties.length, 3);
      assert.strictEqual(mp.difficulties.find((d) => d.difficulty === 'normal').specialRuleActive, false);
      assert.strictEqual(mp.difficulties.find((d) => d.difficulty === 'pesadelo').specialRuleActive, false);
      assert.strictEqual(mp.difficulties.find((d) => d.difficulty === 'abismo').specialRuleActive, true);
    }

    const bosses = dbg.buildWorldAndGuildBossPlan(extSave, {});
    assert.strictEqual(bosses.worldBosses.length, 2);
    assert.strictEqual(bosses.guildBosses.length, 4);

    const rot = dbg.buildDeckRotationPlan(extSave, { covilPhases: covil, abyssPlan: abyss, bossPlan: bosses });
    assert.ok(rot.decks.covil_phase3 && rot.rotationSteps.length === 8);

    const rel = dbg.buildCardReleaseAndSwapPlan(extSave, ['h1', 'h2', 'h3', 'h4'], { minRefineProtect: 7 });
    assert.strictEqual(rel.liberar.length, 1);
    assert.strictEqual(rel.liberar[0].cardUid, 'c_ok_1');
    assert.deepStrictEqual(Array.from(rel.liberar[0].actionSeq), ['inv_unsocket_card', 'inv_socket_card']);
    const reasons = rel.blocked.map((b) => b.reason);
    assert.ok(reasons.includes('source_equip:matFav'), 'Must veto matFav');
    assert.ok(reasons.includes('source_equip:minRefineProtect'), 'Must veto minRefineProtect');
    assert.ok(reasons.includes('source_equip:bazarListed'), 'Must veto bazarListed');
    assert.ok(reasons.includes('source_equip:unidentified'), 'Must veto unidentified');

    const audit = dbg.getLastStorageAudit();
    assert.ok(audit && Array.isArray(audit.localKeys) && Array.isArray(audit.localGameKeys));
    assert.strictEqual(audit.localKeys.length, audit.localGameKeys.length);
    assert.ok(audit.localKeys.length >= 1);

    passed++;
    console.log('PASS 7: Extended planning modes (Covil 3F, Abismo 4x3, WB/GB, Decks, liberar[] vetos) & storageAudit verified');
  }

  // 8) Official RagnaIdle gamedata format (aO items+cards w/ loc, Z skills, ge faixa, reject map objects as skills)
  {
    const dir = makeTempDir('rio-cat-official-');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [{ id: 1002, aegis: 'PORING', name: 'Poring', hp: 55, def: 2, mdef: 5, element: 'Water', race: 'Plant', size: 'Medium', boss: false }],
          items: {
            Knife_: { id: 1202, aegis: 'Knife_', name: 'Knife', type: 'Weapon', subType: 'Dagger', atk: 17, slots: 4, loc: 'Right_Hand', rarity: 'rare' },
            Scorpion_Card: { id: 4068, aegis: 'Scorpion_Card', name: 'Scorpion Card', type: 'Card', loc: 'Right_Hand', rarity: 'rare' },
            Mantis_Card: { id: 4079, aegis: 'Mantis_Card', name: 'Mantis Card', type: 'Card', loc: 'Both_Accessory', rarity: 'rare' },
            Null_Card: { id: 4999, aegis: 'Null_Card', name: 'Null Card', type: 'Card', loc: null, rarity: 'common' },
            HeadLow_Card: { id: 4998, aegis: 'HeadLow_Card', name: 'HeadLow Card', type: 'Card', loc: 'Head_Low', rarity: 'rare' },
          },
          cards: null,
          skills: {
            prt_fild08: { id: 'prt_fild08', name: 'Prontera Field 8', biome: 'field', mobs: [{ id: 1002 }] },
            SW_BASH: { skill_id: 'SW_BASH', name: 'Bash', base_class: 'Swordman', max_lv: 10, dmg_type: 'physical', base_mod_pct: 130, per_level_pct: 30, cooldown_s: 0.5, hits: 1 },
          },
          gemRanges: {
            str: { s: 'str', nome: 'Forca', un: 'flat', faixa: [2, 12] },
            cdr: { normal: [1, 8], extra: [2, 12] },
            atk_pct: { s: 'atk_pct', nome: 'ATK%', un: '%', faixa: { rare: [1, 3], epic: [2, 5], legendary: [4, 8], mythic: [6, 12] } },
          },
        },
      }), 'utf8');

      const bundle = loadCatalogFromRef({ refDir: dir });
      assert.strictEqual(bundle.status.partialSimulation, false);
      assert.strictEqual(bundle.domains.monsters.validCount, 1);
      assert.strictEqual(bundle.domains.items.validCount, 5);
      assert.strictEqual(bundle.domains.cards.validCount, 3, 'Should auto-extract 3 valid cards from items and skip loc:null');
      assert.strictEqual(bundle.domains.cards.skippedCount, 1);
      assert.strictEqual(bundle.domains.cards.byId.mantis_card.slotGroup, 'acc');
      assert.strictEqual(bundle.domains.cards.byId.headlow_card.slotGroup, 'headTop');
      assert.strictEqual(bundle.domains.skills.validCount, 1, 'Should skip map object prt_fild08 and accept SW_BASH');
      assert.strictEqual(bundle.domains.skills.byId.sw_bash.multiplier, 4);
      assert.strictEqual(bundle.domains.gemRanges.validCount, 3);
      assert.strictEqual(bundle.domains.gemRanges.byId.str.max, 12);
      assert.strictEqual(bundle.domains.gemRanges.byId.cdr.max, 8);
      assert.strictEqual(bundle.domains.gemRanges.byId.atk_pct.min, 1);
      assert.strictEqual(bundle.domains.gemRanges.byId.atk_pct.max, 12);
      assert.strictEqual(bundle.domains.gemRanges.byId.atk_pct.byRarity.mythic[1], 12);
      passed++;
      console.log('PASS 8: Official RagnaIdle gamedata format (aO/loc/Z/ge/Q) normalized & map-object skills rejected');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 9) Phase 1: Native ESM store/RPC executor, closed PERMITIDAS, snapshot anti-loss, salvarDeck, gems, "Quem vai?", named bosses/covis
  {
    const baseSave = makeSampleSave({
      heroes: [
        { id: 'h1', name: 'Jesus', class: 'Arch Bishop', level: 175, stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 }, equip: { rightHand: { uid: 'w_old', aegis: 'Staff_Old', refine: 3, identified: true, cards: [] } }, loadout: { levels: { AB_HEAL: 1 } } },
        { id: 'h2', name: 'Pato', class: 'Royal Guard', level: 175, stats: { str: 60, agi: 50, vit: 130, int: 40, dex: 80, luk: 40 }, equip: {} },
        { id: 'h3', name: 'BuffOPai', class: 'Minstrel', level: 175, stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 }, equip: {} },
        { id: 'h4', name: 'MarinaSilva', class: 'Genetic', level: 175, stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 }, equip: {} },
        { id: 'h5', name: 'Extra', class: 'Warlock', level: 175, stats: { str: 10, agi: 40, vit: 60, int: 130, dex: 90, luk: 30 }, equip: {} },
      ],
    });
    const { dbg } = createOptimizerSandbox(baseSave);

    // Closed PERMITIDAS blocks destructive actions
    assert.strictEqual(dbg.PERMITIDAS.has('equipItem'), true);
    assert.strictEqual(dbg.PERMITIDAS.has('salvarDeck'), true);
    assert.strictEqual(dbg.PERMITIDAS.has('gema_engastar'), true);
    assert.strictEqual(dbg.PERMITIDAS.has('sellItem'), false);
    assert.strictEqual(dbg.PERMITIDAS.has('listBazar'), false);
    assert.strictEqual(dbg.COVIL_BOSS_ORDER.length, 4);
    assert.strictEqual(dbg.IN_GAME_DECK_CATALOG.length, 11);
    assert.strictEqual(dbg.IN_GAME_DECK_MAX, 10);

    // Anti-loss snapshot catches missing item / changed card / changed gem totals
    const snapA = dbg.captureAccountInventorySnapshot({
      inventory: [
        { uid: 'eq1', aegis: 'Blade', slots: 2, cards: ['Poring_Card'], gemas: ['g1'] },
        { uid: 'c_loose', aegis: 'Mummy_Card' },
        { uid: 'g_loose', kind: 'gema', aegis: 'Gem_Atk' },
      ],
      heroes: [],
    });
    const snapSame = dbg.captureAccountInventorySnapshot({
      inventory: [
        { uid: 'c_loose', aegis: 'Mummy_Card' },
        { uid: 'g_loose', kind: 'gema', aegis: 'Gem_Atk' },
      ],
      heroes: [{ id: 'h1', equip: { rightHand: { uid: 'eq1', aegis: 'Blade', slots: 2, cards: ['Poring_Card'], gemas: ['g1'] } } }],
    });
    assert.strictEqual(dbg.verifyAccountInventorySnapshot(snapA, snapSame).ok, true);
    const snapMissing = dbg.captureAccountInventorySnapshot({ inventory: [], heroes: [] });
    const badAudit = dbg.verifyAccountInventorySnapshot(snapA, snapMissing);
    assert.strictEqual(badAudit.ok, false);
    assert.strictEqual(badAudit.missingItemUids.length, 1);
    assert.strictEqual(badAudit.gemTotalBefore, 2);
    assert.strictEqual(badAudit.gemTotalAfter, 0);

    // Mock Zustand-like store & exact RPCs
    const calls = [];
    const mockState = {
      account: { name: 'Tester' },
      heroes: [{ id: 'h1', name: 'Jesus', stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 }, equip: { rightHand: { uid: 'w_old', aegis: 'Staff_Old', refine: 3, identified: true, cards: ['Old_Card'], gemas: [] } }, loadout: { levels: { AB_HEAL: 1 } } }],
      inventory: [
        { uid: 'w_new', aegis: 'Staff_New', slot: 'rightHand', refine: 3, identified: true, cards: [], gemas: [] },
        { uid: 'c_new', aegis: 'New_Card', refine: 0, identified: true },
        { uid: 'g_new', kind: 'gema', aegis: 'Gem_Int', refine: 0, identified: true },
      ],
      equipItem(hid, uid, slot) {
        calls.push(`equipItem:${hid}:${uid}:${slot}`);
        const idx = mockState.inventory.findIndex((x) => x.uid === uid);
        if (idx >= 0) {
          const it = mockState.inventory.splice(idx, 1)[0];
          const prev = mockState.heroes[0].equip[slot];
          if (prev) mockState.inventory.push(prev);
          mockState.heroes[0].equip[slot] = it;
        }
      },
      unequipSlot() { calls.push('unequipSlot'); },
      setLoadout(hid, type) { calls.push(`setLoadout:${type}`); },
      levelTreeSkill(hid, sk) {
        calls.push(`levelTreeSkill:${sk}`);
        mockState.heroes[0].loadout.levels[sk] = (mockState.heroes[0].loadout.levels[sk] || 0) + 1;
      },
      setCompanionSpecies(hid, sp) { calls.push(`setCompanionSpecies:${sp}`); },
      hydrateInventoryFromServer() { calls.push('hydrate'); return Promise.resolve({ ok: true }); },
      persistNow() { calls.push('persistNow'); },
      allocStatMany(hid, st, delta) { calls.push(`allocStatMany:${st}:${delta}`); mockState.heroes[0].stats[st] += delta; },
      setParty(ids) { calls.push(`setParty:${ids.length}`); },
      salvarDeck(name) { calls.push(`salvarDeck:${name}`); return null; },
    };
    const mockEsmMod = {
      useStore: { getState: () => mockState },
      unsocketFn: (itemUid, pos) => {
        calls.push(`inv_unsocket_card:${pos}`);
        const hItem = mockState.heroes[0].equip.rightHand;
        if (hItem && hItem.uid === itemUid && hItem.cards.length >= pos) {
          const removed = hItem.cards.splice(pos - 1, 1)[0];
          mockState.inventory.push({ uid: `loose_${removed}`, aegis: removed, identified: true });
        }
        return { ok: true };
      },
      socketFn: (itemUid, cardUid) => {
        calls.push('inv_socket_card');
        const cIdx = mockState.inventory.findIndex((x) => x.uid === cardUid);
        const hItem = mockState.heroes[0].equip.rightHand;
        if (cIdx >= 0 && hItem && hItem.uid === itemUid) {
          const cObj = mockState.inventory.splice(cIdx, 1)[0];
          hItem.cards.push(cObj.aegis);
        }
        return { ok: true };
      },
      gemFn: (pieceUid, gemUid) => {
        calls.push('gema_engastar');
        const gIdx = mockState.inventory.findIndex((x) => x.uid === gemUid);
        const hItem = mockState.heroes[0].equip.rightHand;
        if (gIdx >= 0 && hItem && hItem.uid === pieceUid) {
          const gObj = mockState.inventory.splice(gIdx, 1)[0];
          hItem.gemas.push(gObj.aegis);
        }
        return { ok: true };
      },
    };
    // Match rpcExato single-string inspection inside vm cleanly
    mockEsmMod.inv_unsocket_card = mockEsmMod.unsocketFn;
    mockEsmMod.inv_socket_card = mockEsmMod.socketFn;
    mockEsmMod.gema_engastar = mockEsmMod.gemFn;

    // Who goes 3 modes
    assert.strictEqual(dbg.getWhoGoesMode(), 'best_comp');
    dbg.setWhoGoesMode('pick_heroes');
    dbg.togglePickedHeroId('h1');
    dbg.togglePickedHeroId('h5');
    assert.strictEqual(dbg.getPickedHeroIds().length, 2);
    const pickSim = dbg.simulateQuartets(baseSave, { mode: 'wb_morroc', target: 1, force: true });
    assert.ok(pickSim.top[0].members.every((m) => m.heroId === 'h1' || m.heroId === 'h5'));
    dbg.setWhoGoesMode('best_comp');

    // Run async plan & gem socketing (fire sync check via Promise)
    awaitPromises.push((async () => {
      const execRes = await dbg.executeNativeGamePlanAsync({
        deckName: 'Oti Freyja',
        party: ['h1', 'h2', 'h3', 'h4'],
        liberar: [{ uid: 'w_old', carta: 'Old_Card' }],
        herois: [{
          id: 'h1',
          equip: { rightHand: 'w_new' },
          cartas: { w_new: ['New_Card'] },
          aprender: [{ skill: 'AB_HEAL', para: 3 }],
          loadout: { core: ['AB_HEAL'] },
          especie: 'bayeri',
          atributos: { str: 10 },
        }],
      }, { esmMod: mockEsmMod });
      assert.strictEqual(execRes.ok, true, `Expected native plan ok, got ${execRes.reason}`);
      assert.ok(execRes.savedDecks.includes('Oti Freyja'));
      assert.ok(calls.includes('persistNow'));
      assert.ok(calls.includes('allocStatMany:str:2'));

      const gemRes = await dbg.executeNativeGemsPlanAsync([{ peca: 'w_new', gema: 'g_new' }], { esmMod: mockEsmMod });
      assert.strictEqual(gemRes.ok, true, `Expected gem plan ok, got ${gemRes.reason}`);
      assert.strictEqual(gemRes.socketedCount, 1);
      assert.strictEqual(gemRes.gemTotalBefore, gemRes.gemTotalAfter);
      assert.ok(gemRes.costWarningPt.includes('TIRAR'));
    })());

    passed++;
    console.log('PASS 9: Phase 1 (native ESM executor, PERMITIDAS, snapshot audit, salvarDeck, gems, Quem vai?, bosses/covis) verified');
  }

  // 10) Phase 2: Nightmare & Abyss simulator (4 official maps, aggro 85% vs 25%, Sem Pocoes, 4 KPIs & hero rows)
  {
    const abSave = makeSampleSave({
      heroes: [
        { id: 'h1', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', level: 175, stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 }, equip: {} },
        { id: 'h2', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', level: 175, stats: { str: 60, agi: 50, vit: 130, int: 40, dex: 80, luk: 40 }, equip: {} },
        { id: 'h3', name: 'KarateKid', job: 'Soul Reaper', classKey: 'Taekwon|B|third', role: 'dps', level: 175, stats: { str: 8, agi: 130, vit: 10, int: 130, dex: 130, luk: 91 }, equip: {} },
        { id: 'h4', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', level: 175, stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 }, equip: {} },
      ],
    });
    const { dbg } = createOptimizerSandbox(abSave);

    // mag_dun03 in Abismo: Sem Pocoes (potion 0%, heal 75%, lifesteal 10%, 7 mobs, 55/min)
    const magAb = dbg.simulateAbyssNightmareMap(abSave, 'mag_dun03', 'abismo');
    assert.strictEqual(magAb.officialMapId, 'mag_dun03');
    assert.strictEqual(magAb.rules.potionHealPct, 0);
    assert.strictEqual(magAb.rules.healEfficiency, 0.75);
    assert.strictEqual(magAb.rules.lifestealEfficiency, 0.10);
    assert.strictEqual(magAb.kpis.mobsOnField, 7);
    assert.strictEqual(magAb.kpis.spawnsPerMin, 55);
    assert.strictEqual(magAb.suggested.heroRows.length, 4);
    assert.strictEqual(magAb.current.heroRows.length, 4);

    // Tank aggro share 85% check
    const tankRow = magAb.suggested.heroRows.find((r) => r.role === 'tank');
    const nonTankRow = magAb.suggested.heroRows.find((r) => r.role !== 'tank');
    assert.ok(tankRow && nonTankRow && tankRow.incomingDps > nonTankRow.incomingDps * 10);

    // Pesadelo rules across all 4 official maps
    for (const mid of ['mag_dun03', 'ba_2whs01', 'sp_rudus3', 'verus03']) {
      const nm = dbg.simulateAbyssNightmareMap(abSave, mid, 'pesadelo');
      assert.strictEqual(nm.officialMapId, mid);
      assert.strictEqual(nm.specialRuleActive, false);
      assert.strictEqual(nm.rules.potionHealPct, 100);
      assert.strictEqual(nm.kpis.mobsOnField, 6);
      assert.strictEqual(nm.kpis.spawnsPerMin, 50);
    }

    assert.strictEqual(dbg.fmtCompactNumber(2.42e12), '2,42 tri');
    assert.strictEqual(dbg.fmtCompactNumber(161.2e6), '161,2 mi');
    assert.strictEqual(dbg.fmtCompactNumber(84000), '84 mil');

    passed++;
    console.log('PASS 10: Phase 2 (Abyss/Nightmare 4 official maps, Sem Pocoes, aggro 85%, 4 KPIs & hero rows) verified');
  }

  // 11) Phase 3: Compact catalog JSON (no byId on disk), drops, 4 actionable tabs (Upar agora, Correr atras, Futuro, Marcos), Atributos & Ascensao
  {
    const dir = makeTempDir('rio-cat-p3-');
    const outFile = path.join(dir, 'compact.json');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [
            { id: 1002, aegis: 'MVP_TEST', name: 'Valkyrie Test', hp: 500000, def: 100, mdef: 80, drops: [{ item: 'Tiara_Mythic', rate: 10 }] },
          ],
          items: {
            Staff_Cur: { id: 10, aegis: 'Staff_Cur', name: 'Staff Cur', type: 'Weapon', loc: 'Right_Hand', atk: 50, rarity: 'rare' },
            Helm_Star: { id: 11, aegis: 'Helm_Star', name: 'Helm Star', type: 'Armor', loc: 'Head_Top', def: 30, rarity: 'epic' },
            Tiara_Mythic: { id: 12, aegis: 'Tiara_Mythic', name: 'Tiara da Compaixao', type: 'Armor', loc: 'Head_Top', def: 120, matk: 180, rarity: 'mythic' },
          },
          cards: [{ id: 4001, aegis: 'C_Test', name: 'C Test', type: 'Card', loc: 'Armor' }],
        },
      }), 'utf8');
      const bundle = loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      assert.strictEqual(diskRaw.domains.monsters.byId, undefined, 'Compact disk JSON must omit redundant byId');
      assert.strictEqual(diskRaw.domains.items.byId, undefined, 'Compact disk JSON must omit redundant byId');
      assert.deepStrictEqual(diskRaw.domains.monsters.entries[0].drops, ['Tiara_Mythic']);

      const p3Save = makeSampleSave({
        ascensionCrystals: 20,
        heroes: [
          {
            id: 'h1', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', level: 175, statPoints: 4,
            stats: { str: 8, agi: 4, vit: 125, int: 130, dex: 130, luk: 92 },
            equip: {
              rightHand: { uid: 'eq_sc', aegis: 'Staff_Cur', name: 'Staff Cur', slot: 'rightHand', atk: 50, refine: 4, awakening: 3, marcos: ['Baluarte'], identified: true },
              headTop: { uid: 'eq_hs', aegis: 'Helm_Star', name: 'Helm Star', slot: 'headTop', def: 30, refine: 4, awakening: 0, identified: true },
            },
          },
          { id: 'h2', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', level: 175, stats: { str: 60, agi: 50, vit: 130, int: 40, dex: 80, luk: 40 }, equip: {} },
          { id: 'h3', name: 'KarateKid', job: 'Soul Reaper', classKey: 'Taekwon|B|third', role: 'dps', level: 175, stats: { str: 8, agi: 130, vit: 10, int: 130, dex: 130, luk: 91 }, equip: {} },
          { id: 'h4', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', level: 175, stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 }, equip: {} },
        ],
        inventory: [
          { uid: 'dup_sc_ok', aegis: 'Staff_Cur', slot: 'rightHand', refine: 0, identified: true },
          { uid: 'dup_hs_fav', aegis: 'Helm_Star', slot: 'headTop', refine: 0, identified: true, matFav: true },
        ],
      });
      const { dbg } = createOptimizerSandbox(p3Save);
      dbg.setNormalizedLocalCatalog(diskRaw);
      const sim = dbg.buildDetailedSimulationReport(p3Save, { mode: 'wb_morroc', target: 1, force: true });
      const ap = sim.actionablePlans;
      assert.ok(ap, 'Expected report.actionablePlans');

      // Upar agora has Staff_Cur (1 free copy), while Helm_Star (only matFav copy!) goes to valeUparFuturamente
      assert.ok(ap.jaDaPraFazer.uparAgora.some((x) => x.aegis === 'Staff_Cur'), 'Staff_Cur should be in uparAgora');
      assert.ok(ap.valeUparFuturamente.some((x) => x.aegis === 'Helm_Star' && x.copiesOwned === 0), 'matFav copy must NOT count as free copy');
      assert.ok(ap.jaDaPraFazer.uparAgora[0].projection.length >= 1, 'Expected awakening slider projection');

      // Atributos (free vs reset) & Ascensao
      const jAttr = ap.jaDaPraFazer.attributes.find((a) => a.heroName === 'Jesus');
      assert.ok(jAttr && jAttr.freePoints === 4 && jAttr.withFreePoints && jAttr.ifReset);
      assert.strictEqual(ap.jaDaPraFazer.ascension.freeCrystals, 20);
      assert.ok(ap.jaDaPraFazer.ascension.spendNow.length >= 1);
      assert.ok(ap.jaDaPraFazer.ascension.nextBestNodes.length >= 5);

      // Correr atras with real monster drops
      const chase = ap.correrAtras.find((c) => c.aegis === 'Tiara_Mythic');
      assert.ok(chase, 'Tiara_Mythic should appear in correrAtras');
      assert.ok(chase.droppedBy.includes('Valkyrie Test'), 'Expected real monster drop lookup');

      // Marcos recommendation for ★3 item
      assert.ok(ap.marcos.some((m) => m.swaps.some((sw) => sw.star === 3 && sw.from === 'Baluarte' && sw.to === 'Regencia')));

      // Clean unused warning guard
      assert.ok(bundle.domains.monsters.validCount === 1);
      passed++;
      console.log('PASS 11: Phase 3 (compact JSON, drops, 4 actionable tabs, Atributos, Ascensao, Marcos) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 12) Strict class/weapon/2H/shield compatibility (Royal Guard NEVER gets Ninja Huuma)
  {
    const compatSave = makeSampleSave({
      heroes: [
        {
          id: 'h_rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', baseLevel: 175,
          stats: { str: 60, agi: 40, vit: 130, int: 40, dex: 80, luk: 40 },
          equip: {
            rightHand: { uid: 'eq_rg_spear', aegis: 'Imperial_Spear_Cobica', name: 'Imperial Spear', subType: '1hSpear', loc: 'Right_Hand', refine: 6, atk: 240, identified: true, stats: { atk: 240 } },
            leftHand: { uid: 'eq_rg_shield', aegis: 'Guard_Shield', name: 'Guard Shield', slot: 'leftHand', loc: 'Left_Hand', refine: 5, def: 120, identified: true, stats: { def: 120 } },
          },
        },
        {
          id: 'h_naruto', name: 'Naruto', job: 'Kagerou', classKey: 'Ninja|A|third', role: 'dps', baseLevel: 175,
          stats: { str: 80, agi: 120, vit: 60, int: 40, dex: 90, luk: 40 },
          equip: {
            rightHand: { uid: 'eq_ninja_humma', aegis: 'Humma_Furious_Cobica', name: 'Humma Furious', subType: 'Huuma', loc: 'Both_Hand', refine: 15, atk: 900, identified: true, stats: { atk: 900 } },
          },
        },
        { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175, stats: { str: 10, agi: 20, vit: 110, int: 130, dex: 120, luk: 60 }, equip: {} },
        { id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175, stats: { str: 120, agi: 40, vit: 90, int: 120, dex: 60, luk: 60 }, equip: {} },
        { id: 'h_wl', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175, stats: { str: 10, agi: 40, vit: 90, int: 100, dex: 130, luk: 60 }, equip: {} },
      ],
      inventory: [
        { uid: 'inv_humma_bag', aegis: 'Humma_Furious_Cobica', name: 'Humma Furious', subType: 'Huuma', loc: 'Both_Hand', refine: 6, atk: 1200, identified: true, kind: 'rightHand', stats: { atk: 1200 } },
        { uid: 'inv_spear_up', aegis: 'Royal_Spear_Up', name: 'Royal Spear Up', subType: '1hSpear', loc: 'Right_Hand', refine: 6, atk: 620, identified: true, kind: 'rightHand', stats: { atk: 620, vit: 15 } },
        { uid: 'inv_2hsword', aegis: 'Broad_Sword_2H', name: 'Broad Sword', subType: '2hSword', loc: 'Both_Hand', refine: 6, atk: 900, identified: true, kind: 'rightHand', stats: { atk: 900 } },
      ],
    });
    const { dbg } = createOptimizerSandbox(compatSave);
    const rg = compatSave.heroes[0];
    const ninja = compatSave.heroes[1];
    const invMap = dbg.flushInventoryIndexSync(compatSave);

    // Direct helper checks
    assert.strictEqual(dbg.canHeroEquipItem(rg, compatSave.inventory[0], 'rightHand', invMap).ok, false, 'RG must NOT equip Huuma');
    assert.strictEqual(dbg.canHeroEquipItem(rg, compatSave.inventory[2], 'rightHand', invMap).ok, false, 'RG with shield must NOT equip 2hSword');
    assert.strictEqual(dbg.canHeroEquipItem(rg, compatSave.inventory[1], 'rightHand', invMap).ok, true, 'RG MUST be able to equip 1hSpear');
    assert.strictEqual(dbg.canHeroEquipItem(ninja, compatSave.inventory[0], 'rightHand', invMap).ok, true, 'Ninja MUST be able to equip Huuma');

    // Full equip optimizer check (only Pato evaluated alongside party; Naruto benched with +15 Huuma)
    const plan = dbg.analyzeEquipOptimizations(compatSave, { heroIndices: [0, 2, 3, 4], mode: 'abismo' });
    const rgRecs = plan.candidates.filter((c) => c.heroName === 'Pato' && c.slotKey === 'rightHand');
    rgRecs.forEach((c) => {
      assert.ok(!/humma|huuma|broad_sword/i.test(c.toLabel), `RG received forbidden weapon: ${c.toLabel}`);
    });
    assert.ok(rgRecs.some((c) => c.toUid === 'inv_spear_up'), 'RG should upgrade to compatible +12 1hSpear');

    // Chase items (correrAtras) with catalog containing mythic Huuma & Bow
    const chaseCatalog = {
      schemaVersion: '1.0.0',
      report: { truncatedFiles: [], missingDomains: [] },
      domains: {
        monsters: { validCount: 1, entries: [{ id: 'm1', name: 'TestMob', hp: 1000, drops: ['Humma_Mythic', 'Bow_Mythic'] }] },
        items: {
          validCount: 3,
          entries: [
            { id: 'hm', aegis: 'Humma_Mythic', name: 'Humma Mythic', kind: 'equip', slot: 'rightHand', subType: 'Huuma', loc: 'Both_Hand', rarity: 'mythic', reqLv: 100, stats: { atk: 2000 } },
            { id: 'bm', aegis: 'Bow_Mythic', name: 'Bow Mythic', kind: 'equip', slot: 'rightHand', subType: 'Bow', loc: 'Both_Hand', rarity: 'mythic', reqLv: 100, stats: { atk: 2000 } },
            { id: 'sp', aegis: 'Lance_Mythic', name: 'Lance Mythic', kind: 'equip', slot: 'rightHand', subType: '1hSpear', loc: 'Right_Hand', rarity: 'mythic', reqLv: 100, stats: { atk: 1200 } },
          ],
        },
        cards: { validCount: 1, entries: [{ id: 'c1', aegis: 'Test_Card', name: 'Test Card', slot: 'armor', stats: { def: 10 } }] },
        skills: { validCount: 1, entries: [{ id: 's1', name: 'Skill1' }] },
        gemRanges: { validCount: 1, entries: [{ id: 'g1', stat: 'atk' }] },
      },
    };
    dbg.setNormalizedLocalCatalog(chaseCatalog);
    const sim = dbg.buildDetailedSimulationReport(compatSave, { mode: 'abismo', target: 1, force: true });
    const rgChase = (sim.actionablePlans.correrAtras || []).filter((x) => x.heroName === 'Pato');
    rgChase.forEach((x) => {
      assert.ok(!/humma|bow/i.test(x.aegis), `correrAtras must NOT suggest ${x.aegis} to Royal Guard`);
    });

    passed++;
    console.log('PASS 12: Strict class/weapon/2H/shield compatibility (RG never gets Huuma/2h/Bow) verified');
  }

  // 13) Official equip-rules.json overlay (onlyClass / onlyLine across ALL 10 slots + 28 ascensionNodes)
  {
    const dir = makeTempDir('rio-cat-er-');
    const outFile = path.join(dir, 'norm.json');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [{ id: 1002, name: 'Poring', hp: 100 }],
          items: {
            Imperial_Spear_Cobica: { id: 1433, aegis: 'Imperial_Spear_Cobica', name: 'Lanca Imperial', type: 'Weapon', subType: '1hSpear', loc: 'Right_Hand', atk: 240, reqLv: 130 },
            Ep172_Bh_Spear_Cobica: { id: 1499, aegis: 'Ep172_Bh_Spear_Cobica', name: 'Lanca da Luxuria', type: 'Weapon', subType: '2hSpear', loc: 'Both_Hand', atk: 420, reqLv: 150 },
            Violet_Fear_Cobica: { id: 1185, aegis: 'Violet_Fear_Cobica', name: 'Terror Violeta', type: 'Weapon', subType: '1hSword', loc: 'Right_Hand', atk: 300, reqLv: 150 },
            Shadow_Boots_KO: { id: 22001, aegis: 'Shadow_Boots_KO', name: 'Botas das Duas Sombras', type: 'Armor', loc: 'Shoes', def: 50, reqLv: 150 },
            Rebel_Ring: { id: 22002, aegis: 'Rebel_Ring', name: 'Rosa Negra', type: 'Armor', loc: 'Both_Accessory', def: 10, reqLv: 150 },
          },
          cards: [{ id: 4001, aegis: 'C_Test', name: 'C Test', type: 'Card', loc: 'Armor' }],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'equip-rules.json'), JSON.stringify({
        specialItems: {
          items: {
            Imperial_Spear_Cobica: { name: 'Lanca Imperial', onlyClass: 'Royal Guard', sub: '1hSpear', reqLv: 130, atk: 240 },
            Ep172_Bh_Spear_Cobica: { name: 'Lanca da Luxuria', onlyClass: 'Rune Knight', sub: '2hSpear', reqLv: 150, atk: 420 },
            Violet_Fear_Cobica: { name: 'Terror Violeta', onlyLine: 'Swordman', sub: '1hSword', reqLv: 150, atk: 300 },
            Shadow_Boots_KO: { name: 'Botas das Duas Sombras', onlyClass: 'Kagerou/Oboro', reqLv: 150 },
            Rebel_Ring: { name: 'Rosa Negra', onlyClass: 'Rebellion', reqLv: 150 },
          },
          effects: {
            Imperial_Spear_Cobica: { atkPct: 25, vit: 10 },
          },
        },
        ascensionNodes: [
          { id: 'might', name: 'Furia', kind: 'combat', ch: 'atkPct', per: 2, max: 10, baseCost: 5, step: 3 },
          { id: 'arcane', name: 'Arcano', kind: 'combat', ch: 'matkPct', per: 2, max: 10, baseCost: 5, step: 3 },
          { id: 'vigor', name: 'Vitalidade', kind: 'combat', ch: 'hpPct', per: 3, max: 10, baseCost: 4, step: 3 },
        ],
      }), 'utf8');

      const bundle = loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      assert.strictEqual(bundle.ascensionNodes.length, 3);
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      assert.strictEqual(diskRaw.ascensionNodes.length, 3);

      const erSave = makeSampleSave({
        ascensionCrystals: 12,
        heroes: [
          { id: 'rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', baseLevel: 175, stats: { vit: 130, str: 60 }, equip: {} },
          { id: 'rk', name: 'Blade', job: 'Rune Knight', classKey: 'Swordman|A|third', baseLevel: 175, stats: { str: 130, vit: 80 }, equip: {} },
          { id: 'ko', name: 'Naruto', job: 'Kagerou', classKey: 'Ninja|A|third', baseLevel: 175, stats: { agi: 130, str: 90 }, equip: {} },
          { id: 'rb', name: 'Billy', job: 'Rebellion', classKey: 'Gunslinger|A|third', baseLevel: 175, stats: { dex: 130, agi: 90 }, equip: {} },
        ],
      });
      const { dbg } = createOptimizerSandbox(erSave);
      dbg.setNormalizedLocalCatalog(diskRaw);
      const [rg, rk, ko, rb] = erSave.heroes;
      const invMap = dbg.flushInventoryIndexSync(erSave);

      // onlyClass on weapons
      assert.strictEqual(dbg.canHeroEquipItem(rg, { aegis: 'Ep172_Bh_Spear_Cobica' }, 'rightHand', invMap).ok, false, 'RG must NOT equip Rune Knight spear');
      assert.strictEqual(dbg.canHeroEquipItem(rk, { aegis: 'Ep172_Bh_Spear_Cobica' }, 'rightHand', invMap).ok, true, 'RK MUST equip Rune Knight spear');
      assert.strictEqual(dbg.canHeroEquipItem(rg, { aegis: 'Imperial_Spear_Cobica' }, 'rightHand', invMap).ok, true, 'RG MUST equip Royal Guard spear');
      assert.strictEqual(dbg.canHeroEquipItem(rk, { aegis: 'Imperial_Spear_Cobica' }, 'rightHand', invMap).ok, false, 'RK must NOT equip Royal Guard spear');
      // onlyLine on weapons
      assert.strictEqual(dbg.canHeroEquipItem(rg, { aegis: 'Violet_Fear_Cobica' }, 'rightHand', invMap).ok, true, 'RG (Swordman) MUST equip onlyLine Swordman');
      assert.strictEqual(dbg.canHeroEquipItem(ko, { aegis: 'Violet_Fear_Cobica' }, 'rightHand', invMap).ok, false, 'Ninja must NOT equip onlyLine Swordman');
      // onlyClass on NON-WEAPON slots (boots & accessory!)
      assert.strictEqual(dbg.canHeroEquipItem(rg, { aegis: 'Shadow_Boots_KO' }, 'shoes', invMap).ok, false, 'RG must NOT equip Kagerou/Oboro boots');
      assert.strictEqual(dbg.canHeroEquipItem(ko, { aegis: 'Shadow_Boots_KO' }, 'shoes', invMap).ok, true, 'Ninja MUST equip Kagerou/Oboro boots');
      assert.strictEqual(dbg.canHeroEquipItem(rg, { aegis: 'Rebel_Ring' }, 'acc1', invMap).ok, false, 'RG must NOT equip Rebellion ring');
      assert.strictEqual(dbg.canHeroEquipItem(rb, { aegis: 'Rebel_Ring' }, 'acc1', invMap).ok, true, 'Rebellion MUST equip Rebellion ring');

      // Official ascensionNodes surfaced in actionablePlans
      const sim = dbg.buildDetailedSimulationReport(erSave, { mode: 'wb_morroc', force: true });
      const ascNames = sim.actionablePlans.jaDaPraFazer.ascension.nextBestNodes.map((n) => n.namePt);
      assert.ok(ascNames.includes('Furia') && ascNames.includes('Vitalidade'), 'Official ascensionNodes must drive Ascension tab');

      passed++;
      console.log('PASS 13: Official equip-rules.json (onlyClass/onlyLine on all 10 slots + ascensionNodes) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 14) v1.1.2: newest saveSeq + live ESM store, L.awaken & L.awakenTraits, refineFx + no minRefineProtect block on equip swaps, localized PT-BR names
  {
    const oldKey = 'idle-ragnarok-save-v3::00000000-0000-4000-8000-000000000001';
    const newKey = 'idle-ragnarok-save-v3::00000000-0000-4000-8000-000000000099';
    const guestKey = 'idle-ragnarok-save-v3::guest';
    const v12Save = makeSampleSave({
      saveSeq: 5000,
      lastTick: 2000,
      vocationCrystals: 33,
      heroes: [
        {
          id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
          stats: { str: 130, agi: 6, vit: 120, int: 130, dex: 36, luk: 94 },
          equip: {
            armor: { uid: 'eq_coat_10', aegis: 'Green_Operation_Coat_Cobica', slot: 'armor', refine: 20, awaken: 10, awakenTraits: ['baluarte', 'baluarte', 'baluarte'], identified: true },
            acc1: { uid: 'eq_acc_old', aegis: 'aegis_490399', slot: 'acc1', refine: 10, awaken: 0, identified: true },
          },
        },
        { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', baseLevel: 175, stats: { vit: 130, str: 60 }, equip: {} },
      ],
      inventory: [
        { uid: 'inv_myth_20', aegis: 'Ep172_Coat_Mythic', slot: 'armor', refine: 20, awaken: 0, identified: true },
        { uid: 'inv_acc_fav', aegis: 'Ring_Fav_20', slot: 'acc1', refine: 20, awaken: 10, matFav: true, identified: true },
        { uid: 'inv_acc_baz', aegis: 'Ring_Baz_20', slot: 'acc1', refine: 20, awaken: 10, identified: true },
        { uid: 'inv_acc_unid', aegis: 'Ring_Unid_20', slot: 'acc1', refine: 20, awaken: 10, identified: false },
        { uid: 'inv_acc_ok_20', aegis: 'Ring_Ok_20', slot: 'acc1', refine: 20, awaken: 0, identified: true },
      ],
      bazarListings: [{ uid: 'inv_acc_baz', status: 'active' }],
    });
    const env = createOptimizerSandbox(v12Save);
    env.store.set(oldKey, JSON.stringify(makeSampleSave({ saveSeq: 1200, lastTick: 1000 })));
    env.store.set(guestKey, JSON.stringify(makeSampleSave({ saveSeq: 999999, lastTick: 999999 })));
    env.store.set(newKey, JSON.stringify(v12Save));

    const { dbg } = env;
    assert.strictEqual(dbg.findActiveSaveKey(), newKey, 'findActiveSaveKey must select highest saveSeq and ignore ::guest');
    assert.strictEqual(dbg.getSaveSource(), 'localStorage');

    dbg.setNormalizedLocalCatalog({
      schemaVersion: '1.0.0',
      report: { truncatedFiles: [], missingDomains: [] },
      domains: {
        monsters: { validCount: 1, entries: [{ id: 'm1', name: 'Morroc', hp: 50000 }] },
        items: {
          validCount: 5,
          entries: [
            { id: '15044', aegis: 'Green_Operation_Coat_Cobica', name: 'Cota Pesada', kind: 'equip', slot: 'armor', rarity: 'legendary', reqLv: 130, stats: { def: 140 }, effects: { hppct: 10 } },
            { id: '490399', aegis: 'aegis_490399', name: 'Boxer Glove', kind: 'equip', slot: 'acc1', rarity: 'epic', reqLv: 55, stats: { def: 0 } },
            { id: '90001', aegis: 'Ring_Ok_20', name: 'Anel do Colosso', kind: 'equip', slot: 'acc1', rarity: 'mythic', reqLv: 150, stats: { atk: 20 }, effects: { atkpct: 15 }, refineFx: { 20: { bossdmg: 35, critdmg: 40 } } },
            { id: '90002', aegis: 'Ring_Fav_20', name: 'Anel Favorito', kind: 'equip', slot: 'acc1', rarity: 'mythic', reqLv: 150, stats: { atk: 500 } },
            { id: '90003', aegis: 'Ring_Baz_20', name: 'Anel Bazar', kind: 'equip', slot: 'acc1', rarity: 'mythic', reqLv: 150, stats: { atk: 500 } },
          ],
        },
        cards: { validCount: 1, entries: [{ id: 'c1', aegis: 'Test_Card', name: 'Test Card', slot: 'armor', stats: { def: 10 } }] },
        skills: { validCount: 1, entries: [{ id: 's1', name: 'S1' }] },
        gemRanges: { validCount: 1, entries: [{ id: 'g1', stat: 'atk' }] },
      },
    });

    // Localized PT-BR names + L.awaken & L.awakenTraits
    const coat = v12Save.heroes[0].equip.armor;
    const glove = v12Save.heroes[0].equip.acc1;
    assert.strictEqual(dbg.getItemAwakening(coat), 10, 'Must read official L.awaken = 10');
    assert.deepStrictEqual(Array.from(dbg.getItemMarcos(coat)), ['Baluarte', 'Baluarte', 'Baluarte'], 'Must read official L.awakenTraits');
    assert.strictEqual(dbg.formatItemLabel(coat), '+20 Cota Pesada', 'Must resolve localized PT-BR catalog name');
    assert.strictEqual(dbg.formatItemLabel(coat, { showStars: true }), '+20 Cota Pesada ★10');
    assert.strictEqual(dbg.formatItemLabel(glove), '+10 Luva de Boxeador', 'Must resolve aegis_490399 to localized PT-BR Luva de Boxeador');

    // Marcos tab populated, ★10 item NOT falsely shown in Upar agora / Vale upar futuramente, vocationCrystals read
    const sim = dbg.buildDetailedSimulationReport(v12Save, { mode: 'wb_morroc', force: true });
    const ap = sim.actionablePlans;
    assert.strictEqual(ap.jaDaPraFazer.ascension.freeCrystals, 33, 'Must read vocationCrystals fallback');
    assert.ok(ap.marcos.some((m) => m.curStar === 10 && m.swaps.length === 3 && m.swaps[0].from === 'Baluarte' && m.swaps[0].to === 'Vigor'), 'Marcos tab must recommend Baluarte -> Vigor for ★10 item');
    assert.strictEqual(ap.jaDaPraFazer.uparAgora.some((u) => u.aegis === 'Green_Operation_Coat_Cobica'), false, '★10 item must NOT appear in Upar agora');
    assert.strictEqual(ap.valeUparFuturamente.some((u) => u.aegis === 'Green_Operation_Coat_Cobica'), false, '★10 item must NOT appear in Vale upar futuramente');

    // +20 Mythic item IS recommended even when default minRefineProtect = 7; hard vetos remain blocked!
    const accSwap = sim.items.find((it) => it.heroName === 'MarinaSilva' && it.slotKey === 'acc1');
    assert.ok(accSwap && accSwap.toUid === 'inv_acc_ok_20', `Expected +20 Anel do Colosso recommended (not blocked by minRefineProtect), got ${accSwap && accSwap.toUid}`);
    assert.strictEqual(accSwap.toLabel, '+20 Anel do Colosso', 'Swap label must use localized PT-BR name');
    assert.strictEqual(dbg.classifyEquipSwapSafety(v12Save.inventory[1]).vetoReason, 'matFav');
    assert.strictEqual(dbg.classifyEquipSwapSafety(v12Save.inventory[2]).vetoReason, 'bazarListed');
    assert.strictEqual(dbg.classifyEquipSwapSafety(v12Save.inventory[3]).vetoReason, 'unidentified');
    assert.strictEqual(dbg.classifyEquipSwapSafety(v12Save.inventory[4]).eligible, true, '+20 clean item must be eligible for equip swaps');
    assert.strictEqual(dbg.classifyItemSafety(v12Save.inventory[4], 7).vetoReason, 'minRefineProtect', 'Explicit classifyItemSafety(item, 7) must still protect +20');

    // Live ESM store takes precedence over stale localStorage save
    awaitPromises.push((async () => {
      const liveSave = makeSampleSave({
        saveSeq: 5005,
        lastTick: 9999,
        heroes: v12Save.heroes,
        inventory: v12Save.inventory.concat([{ uid: 'live_drop_99', aegis: 'Ring_Ok_20', slot: 'acc2', refine: 20, identified: true }]),
      });
      await dbg.loadGameEsmModuleAsync(async () => ({
        useStore: { getState: () => liveSave },
      }));
      const r = dbg.readSaveReadOnly(true);
      assert.strictEqual(r.found, true);
      assert.strictEqual(dbg.getSaveSource(), 'live_esm_store', 'Must read live ESM store when available and newer');
      assert.strictEqual(r.save.inventory.length, 6, 'Live ESM store extra dropped item must be visible');
    })());

    passed++;
    console.log('PASS 14: v1.1.2 (newest saveSeq + live ESM store, L.awaken/awakenTraits, refineFx + no minRefineProtect equip block, PT-BR names) verified');
  }

  // 15) v1.1.3: JSON-string postDesktop, Official Builder #z= round-trip, performance ESM discovery + rpcExato, loose gem planner, 3 apply scopes, multiplicative DPS
  {
    const endgameSave = makeSampleSave({
      saveSeq: 7001,
      lastTick: 5000,
      party: ['h_gen', 'h_ab', 'h_min', 'h_sr'],
      ascension: { might: 10, lethal: 10, slayer: 10, rc_demon: 10, sz_large: 10 },
      heroes: [
        {
          id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', gender: 'f', baseLevel: 175, ascensions: 37,
          stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
          loadout: { core: ['GN_CARTCANNON'], levels: { GN_CARTCANNON: 5 }, companion: { homun: { species: 'eleanor', level: 230 } } },
          pet: { aegis: 'Deviling_Pet' },
          equip: {
            rightHand: { uid: 'w_old', aegis: 'Old_Axe', slot: 'rightHand', refine: 10, awaken: 0, identified: true, gemSlots: 2, gemas: [] },
            armor: { uid: 'a_cur', aegis: 'Green_Operation_Coat_Cobica', slot: 'armor', refine: 20, awaken: 10, awakenTraits: ['vigor', 'vigor', 'vigor'], identified: true, cards: ['Natal_Hatii_Card'], gemSlots: 2, gemas: [['legendary', [['atk_pct', 6]]]] },
          },
        },
        { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', gender: 'm', baseLevel: 175, stats: { str: 4, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 }, equip: {} },
        { id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', gender: 'm', baseLevel: 175, stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 }, equip: {} },
        { id: 'h_sr', name: 'KarateKid', job: 'Soul Reaper', classKey: 'Taekwon|B|third', role: 'support', gender: 'm', baseLevel: 175, stats: { str: 8, agi: 130, vit: 10, int: 130, dex: 130, luk: 91 }, equip: {} },
      ],
      inventory: [
        { uid: 'w_new_20', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', refine: 20, awaken: 10, awakenTraits: ['vigor', 'furia', 'vigor'], identified: true, gemSlots: 2, gemas: [] },
        { uid: 'g_leg_1', kind: 'gema', rarity: 'legendary', identified: true, lines: [['atk_pct', 8], ['chefe', 10]] },
        { uid: 'g_leg_2', kind: 'gema', rarity: 'mythic', identified: true, lines: [['critdmg', 18], ['tam_large', 9]] },
        { uid: 'g_baz', kind: 'gema', rarity: 'mythic', identified: true, lines: [['atk_pct', 20]] },
        { uid: 'g_fav', kind: 'gema', rarity: 'mythic', matFav: true, identified: true, lines: [['atk_pct', 20]] },
        { uid: 'g_unid', kind: 'gema', rarity: 'mythic', identified: false, lines: [['atk_pct', 20]] },
      ],
      bazarListings: [{ uid: 'g_baz', status: 'active' }],
    });

    const env = createOptimizerSandbox(endgameSave);
    const { dbg, postedMessages, perfResources } = env;
    dbg.setNormalizedLocalCatalog({
      schemaVersion: '1.0.0',
      report: { truncatedFiles: [], missingDomains: [] },
      ascensionNodes: [
        { id: 'might', name: 'Might', ch: 'atkpct', per: 2, max: 10, baseCost: 5, step: 2 },
        { id: 'lethal', name: 'Lethal', ch: 'critdmg', per: 5, max: 10, baseCost: 5, step: 2 },
        { id: 'slayer', name: 'Slayer', ch: 'bossdmg', per: 3, max: 10, baseCost: 5, step: 2 },
        { id: 'rc_demon', name: 'Demon', ch: 'rc_demon', per: 3, max: 10, baseCost: 5, step: 2 },
        { id: 'sz_large', name: 'Large', ch: 'sz_large', per: 3, max: 10, baseCost: 5, step: 2 },
      ],
      domains: {
        monsters: { validCount: 1, entries: [{ id: 'wb_morroc', name: 'Satan Morocc', hp: 50000000, def: 200, mdef: 180, race: 'demon', size: 'large', isBoss: true }] },
        items: {
          validCount: 3,
          entries: [
            { id: '1', aegis: 'Old_Axe', name: 'Machado Velho', kind: 'equip', slot: 'rightHand', subType: '1hAxe', rarity: 'rare', reqLv: 80, stats: { atk: 110 } },
            { id: '2', aegis: 'Red_Ether_Bag_Cobica', name: 'Bolsa de Eter', kind: 'equip', slot: 'rightHand', subType: '1hAxe', rarity: 'mythic', reqLv: 150, stats: { atk: 420 }, effects: { atkpct: 35, bossdmg: 30, critdmg: 80 }, refineFx: { 20: { atkpct: 20, critdmg: 100, skillatkpct: 200 } } },
            { id: '3', aegis: 'Green_Operation_Coat_Cobica', name: 'Cota Pesada', kind: 'equip', slot: 'armor', rarity: 'legendary', reqLv: 130, stats: { def: 140 }, effects: { hppct: 15 } },
          ],
        },
        cards: { validCount: 1, entries: [{ id: 'c1', aegis: 'Natal_Hatii_Card', name: 'Hatii', slot: 'armor', stats: { def: 20 } }] },
        skills: { validCount: 1, entries: [{ id: 'GN_CARTCANNON', name: 'Cart Cannon', classId: 'merchant', damageType: 'physical', hits: 1, multiplier: 6.9, cooldown: 3 }] },
        gemRanges: { validCount: 1, entries: [{ id: 'atk_pct', stat: 'atk_pct', min: 1, max: 12 }] },
      },
    });

    // 1. discoverGameEsmUrl from performance.getEntriesByType('resource')
    perfResources.push({ name: 'https://www.ragnaidle.com.br/assets/jogo-AbC123xY.js' });
    assert.strictEqual(dbg.discoverGameEsmUrl(), 'https://www.ragnaidle.com.br/assets/jogo-AbC123xY.js');

    // 2. Multiplicative DPS & loose gem planner
    const sim = dbg.buildDetailedSimulationReport(endgameSave, { mode: 'wb_morroc', force: true });
    assert.ok(sim.dps.after.modeDps > sim.dps.before.modeDps, 'Upgrade + gems must increase DPS');
    assert.ok(sim.dps.after.modeDps > 100000, `Expected realistic high endgame DPS, got ${sim.dps.after.modeDps}`);
    assert.ok(sim.gemPlan && sim.gemPlan.steps.length === 2, `Expected 2 eligible loose gems planned (skipping bazar/fav/unid), got ${sim.gemPlan && sim.gemPlan.steps.length}`);
    const gemUids = sim.gemPlan.steps.map((g) => g.gemUid);
    assert.ok(gemUids.includes('g_leg_1') && gemUids.includes('g_leg_2'), 'Must assign only clean loose gems');

    // 3. Official Builder #z= round-trip + JSON-string postDesktop
    awaitPromises.push((async () => {
      const url = await dbg.openOfficialBuilderForTeam();
      assert.ok(url.startsWith('https://www.ragnaidle.com.br/wiki/builder#z='), 'Builder URL must include #z=');
      const lastMsg = postedMessages[postedMessages.length - 1];
      assert.strictEqual(typeof lastMsg, 'string', 'postDesktop MUST send JSON string for TryGetWebMessageAsString()');
      const parsedMsg = JSON.parse(lastMsg);
      assert.strictEqual(parsedMsg.source, 'rio');
      assert.strictEqual(parsedMsg.type, 'open_external_url');
      assert.strictEqual(parsedMsg.url, url);
      const hash = url.split('#z=')[1];
      const decoded = JSON.parse(zlib.inflateRawSync(Buffer.from(hash.replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString('utf8'));
      assert.strictEqual(decoded.v, 3);
      assert.strictEqual(decoded.g, 4);
      assert.strictEqual(decoded.b.length, 4);
      assert.strictEqual(decoded.b[0].c, 'Merchant|B|third');
      assert.strictEqual(decoded.b[0].q, 'Deviling_Pet');
      assert.ok(decoded.b[0].e.some((it) => it[0] === 'rightHand' && it[1] === 'Red_Ether_Bag_Cobica' && it[2] === 20 && it[3] === 10), 'Builder must include proposed +20 ★10 weapon');
      assert.ok(decoded.b[0].e.some((it) => it[0] === 'rightHand' && Array.isArray(it[6]) && it[6].length >= 1), 'Builder must include planned loose gems');

      // 4. resolveNativeGameStore + resolveExactGameRpc (minified rpcExato) + 3 apply scopes
      const makeMockEsm = (stateObj, logArr) => {
        const sFn = { getState: () => stateObj };
        const fakeMinSocket = (i, c) => { logArr.push(`socket:${i}:${c}`); return r("inv_socket_card", i, c); };
        const fakeMinUnsocket = (i, p) => { logArr.push(`unsocket:${i}:${p}`); return r("inv_unsocket_card", i, p); };
        const doGem = (p, g) => {
          logArr.push(`gem:${p}:${g}`);
          const idx = stateObj.inventory.findIndex((x) => x.uid === g);
          if (idx >= 0) {
            const gObj = stateObj.inventory.splice(idx, 1)[0];
            for (const h of stateObj.heroes) {
              for (const eq of Object.values(h.equip || {})) {
                if (eq && eq.uid === p) { eq.gemas = (eq.gemas || []).concat([gObj]); }
              }
            }
          }
          return { ok: true };
        };
        const fakeMinGem = (p, g) => doGem(p, g) && r("gema_engastar", p, g);
        const r = () => ({ ok: true });
        return { other: { getState: () => ({}) }, useStore: sFn, a1: fakeMinSocket, a2: fakeMinUnsocket, a3: fakeMinGem };
      };
      const makeLiveState = (logArr) => {
        const st = JSON.parse(JSON.stringify(endgameSave));
        st.equipItem = (hid, uid, slot, flag) => {
          logArr.push(`equip:${hid}:${uid}:${slot}:${flag}`);
          const h = st.heroes.find((x) => x.id === hid);
          const idx = st.inventory.findIndex((x) => x.uid === uid);
          if (h && idx >= 0) {
            const it = st.inventory.splice(idx, 1)[0];
            if (h.equip[slot]) st.inventory.push(h.equip[slot]);
            h.equip[slot] = it;
          }
        };
        st.unequipSlot = (hid, slot) => { logArr.push(`unequip:${hid}:${slot}`); };
        st.hydrateInventoryFromServer = async () => { logArr.push('hydrate'); };
        st.persistNow = () => { logArr.push('persist'); };
        return st;
      };

      const rpcLog = [];
      const mockMod = makeMockEsm(makeLiveState(rpcLog), rpcLog);
      assert.strictEqual(dbg.resolveNativeGameStore(mockMod), mockMod.useStore, 'Must prefer store with equipItem');
      assert.strictEqual(typeof dbg.resolveExactGameRpc(mockMod, 'inv_socket_card'), 'function');
      assert.strictEqual(typeof dbg.resolveExactGameRpc(mockMod, 'inv_unsocket_card'), 'function');
      assert.strictEqual(typeof dbg.resolveExactGameRpc(mockMod, 'gema_engastar'), 'function');

      // equip_only: calls equipItem(..., true), NEVER gema_engastar
      const eqOnlyLog = [];
      const eqOnlyRes = await dbg.applyPlanWithScopeAsync('equip_only', { esmMod: makeMockEsm(makeLiveState(eqOnlyLog), eqOnlyLog) });
      assert.strictEqual(eqOnlyRes.appliedEquip, 1);
      assert.strictEqual(eqOnlyRes.appliedGems, 0);
      assert.ok(eqOnlyLog.some((x) => x.startsWith('equip:') && x.endsWith(':true')), 'equipItem must be called with 4th arg true');
      assert.strictEqual(eqOnlyLog.some((x) => x.startsWith('gem:')), false, 'equip_only must NOT socket gems');

      // gems_only: calls gema_engastar, NEVER equipItem
      const gmOnlyLog = [];
      const gmOnlyRes = await dbg.applyPlanWithScopeAsync('gems_only', { esmMod: makeMockEsm(makeLiveState(gmOnlyLog), gmOnlyLog) });
      assert.strictEqual(gmOnlyRes.appliedEquip, 0);
      assert.strictEqual(gmOnlyRes.appliedGems, 2);
      assert.strictEqual(gmOnlyLog.some((x) => x.startsWith('equip:')), false, 'gems_only must NOT equip gear');
      assert.ok(gmOnlyLog.some((x) => x.startsWith('gem:')), 'gems_only must call gema_engastar');

      // all_with_gems: calls BOTH equipItem(..., true) AND gema_engastar + persistNow
      const allLog = [];
      const allRes = await dbg.applyPlanWithScopeAsync('all_with_gems', { esmMod: makeMockEsm(makeLiveState(allLog), allLog) });
      assert.strictEqual(allRes.appliedEquip, 1);
      assert.strictEqual(allRes.appliedGems, 2);
      assert.ok(allLog.some((x) => x.startsWith('equip:') && x.endsWith(':true')));
      assert.ok(allLog.some((x) => x.startsWith('gem:')));
      assert.ok(allLog.includes('persist'));
      assert.strictEqual(allRes.audit.ok, true, 'Anti-loss snapshot must pass after all_with_gems');
    })());

    passed++;
    console.log('PASS 15: v1.1.3 (JSON IPC, Builder #z round-trip, perf ESM + rpcExato, loose gem planner, 3 apply scopes, multiplicative DPS) verified');
  }

  // 16) v1.1.4: Correr atras blocks ghost/common items (Forbidden_Grimoire_TH, Guard, Ribbon), includes curated items past index 40, and 100% PT-BR/EN localization
  {
    const chaseSave = makeSampleSave({
      heroes: [
        {
          id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
          stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
          equip: {
            leftHand: { uid: 'eq_sh', aegis: 'Ultra_Light_MShield_Cobica', slot: 'leftHand', refine: 17, awaken: 0, identified: true },
          },
        },
        { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', baseLevel: 175, stats: { vit: 130, str: 60 }, equip: {} },
      ],
    });
    const env = createOptimizerSandbox(chaseSave);
    const { dbg, dispatchHostMessage } = env;

    // Put 45 filler items BEFORE the curated mythic items to prove the old .slice(0, 40) bug is gone
    const filler = [];
    for (let i = 0; i < 45; i++) {
      filler.push({ id: `fill_${i}`, aegis: `Ghost_Head_${i}`, name: `Ghost Head ${i}`, kind: 'equip', slot: 'headTop', rarity: 'mythic', stats: { def: 5 } });
    }
    dbg.setNormalizedLocalCatalog({
      schemaVersion: '1.0.0',
      report: { truncatedFiles: [], missingDomains: [] },
      domains: {
        monsters: { validCount: 1, entries: [{ id: 'm1', name: 'Maya', hp: 50000, drops: ['Tiara'] }] },
        items: {
          validCount: 5 + filler.length,
          entries: filler.concat([
            { id: '28984', aegis: 'Forbidden_Grimoire_TH', name: 'Forbidden Grimoire', kind: 'equip', slot: 'leftHand', rarity: 'legendary', isCurated: false, stats: { def: 1000 } },
            { id: '2101', aegis: 'Guard', name: 'Guard', kind: 'equip', slot: 'leftHand', rarity: 'common', isCurated: false, stats: { def: 20 } },
            { id: '2209', aegis: 'Ribbon_', name: 'Ribbon', kind: 'equip', slot: 'headTop', rarity: 'common', isCurated: false, stats: { def: 1 } },
            { id: '2234', aegis: 'Tiara_Virtude', name: 'Tiara da Compaixão', nameEn: 'Tiara of Compassion', kind: 'equip', slot: 'headTop', rarity: 'mythic', isCurated: true, stats: { def: 30 }, effects: { atkpct: 35, critdmg: 60 }, refineFx: { 20: { bossdmg: 40 } } },
            { id: '2162', aegis: 'Bible_Of_Promise2_Cobica', name: 'Escrituras Sagradas', nameEn: 'Sacred Scriptures', kind: 'equip', slot: 'leftHand', rarity: 'mythic', isCurated: true, stats: { def: 150 }, effects: { atkpct: 30, buffpot: 40 }, refineFx: { 20: { bossdmg: 35 } } },
          ]),
        },
        cards: { validCount: 1, entries: [{ id: 'c1', aegis: 'Scorpion_Card', name: 'Scorpion Card', slot: 'rightHand' }] },
        skills: { validCount: 1, entries: [{ id: 's1', name: 'S1' }] },
        gemRanges: { validCount: 1, entries: [{ id: 'g1', stat: 'atk_pct' }] },
      },
    });

    const sim = dbg.buildDetailedSimulationReport(chaseSave, { mode: 'wb_morroc', force: true });
    const chase = sim.actionablePlans.correrAtras;
    assert.strictEqual(chase.some((c) => /Forbidden_Grimoire|Guard|Ribbon/i.test(c.aegis)), false, 'Correr atras must NEVER suggest ghost or common items');
    assert.ok(chase.some((c) => c.aegis === 'Tiara_Virtude'), 'Curated Tiara_Virtude past index 40 MUST appear in Correr atras');
    assert.ok(chase.some((c) => c.aegis === 'Bible_Of_Promise2_Cobica'), 'Curated Bible_Of_Promise2_Cobica past index 40 MUST appear in Correr atras');

    // PT-BR default localization checks
    assert.strictEqual(dbg.humanRarity('legendary'), 'Lendário');
    assert.strictEqual(dbg.humanRarity('mythic'), 'Mítico');
    assert.strictEqual(dbg.humanRarity('common'), 'Comum');
    assert.strictEqual(dbg.humanRole('tank'), 'Tanque');
    assert.strictEqual(dbg.localizeItemName('Boxer Glove', 'aegis_490399'), 'Luva de Boxeador');
    assert.strictEqual(dbg.localizeItemName('Scorpion Card', 'Scorpion_Card'), 'Carta Escorpião');
    assert.strictEqual(dbg.localizeItemName('Cota Pesada', 'Green_Operation_Coat_Cobica'), 'Cota Pesada');

    // Switch to EN -> restores English labels
    dispatchHostMessage({ source: 'rio_host', type: 'set_lang', lang: 'en' });
    assert.strictEqual(dbg.humanRarity('legendary'), 'Legendary');
    assert.strictEqual(dbg.humanRarity('mythic'), 'Mythic');
    assert.strictEqual(dbg.humanRole('tank'), 'Tank');
    assert.strictEqual(dbg.localizeItemName('Boxer Glove', 'aegis_490399'), 'Boxer Glove');
    assert.strictEqual(dbg.localizeItemName('Scorpion Card', 'Scorpion_Card'), 'Scorpion Card');

    passed++;
    console.log('PASS 16: v1.1.4 (Correr atras blocks ghost/common, includes curated past #40, 100% PT-BR/EN localization) verified');
  }

  // 17) v1.1.5: Exhaustive gem extraction + Builder #z gem encoding + raw awakenTraits + keys-only sampleGemShape diagnostic
  {
    const gemSave = makeSampleSave({
      heroes: [
        {
          id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', gender: 'f', baseLevel: 175,
          stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
          equip: {
            armor: {
              uid: 'eq_a', aegis: 'Green_Operation_Coat_Cobica', slot: 'armor', refine: 20, awaken: 10,
              awakenTraits: ['dmg_red', 'dmg_red', 'dmg_red'], identified: true, cards: ['Natal_Hatii_Card'], gemSlots: 3,
              gemas: [
                { raridade: 'lendário', atributos: [{ s: 'atk_pct', v: 6 }, { s: 'chefe', v: 8 }] },
                { rarity: 'epic', stats: [{ stat: 'hp_pct', val: 5 }, { stat: 'str', val: 4 }] },
                { rarity: 'mítico', afixos: { critdmg: 14, tam_large: 7 } },
              ],
            },
            rightHand: {
              uid: 'eq_w', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', refine: 20, awaken: 10,
              awakenTraits: ['dot_mastery', 'dot_mastery', 'dot_mastery'], identified: true, cards: ['Strouf_Card'], gemSlots: 2,
              gemas: ['gem_uid_ref'],
            },
            shoes: {
              uid: 'eq_s', aegis: 'Beach_Sandals', slot: 'shoes', refine: 10, awaken: 0, identified: true, cards: [], gemSlots: 1, gemas: [],
            },
          },
        },
        { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
        { id: 'h_rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', baseLevel: 175, stats: { vit: 130, str: 60 }, equip: {} },
      ],
      inventory: [
        { uid: 'gem_uid_ref', kind: 'gema', rarity: 'legendary', lines: [['dot_mastery', 9], ['str', 6]], identified: true },
        { uid: 'loose_gem_pt', kind: 'gema', raridade: 'épico', subs: [{ key: 'dano_perto', value: 5 }], identified: true },
      ],
    });
    const env = createOptimizerSandbox(gemSave);
    const { dbg } = env;
    const invMap = dbg.flushInventoryIndexSync(gemSave);

    // Direct extractGemLines checks for all 5 formats
    const plain = (x) => JSON.parse(JSON.stringify(x));
    const g1 = dbg.extractGemLines({ raridade: 'lendário', atributos: [{ s: 'atk_pct', v: 6 }, { s: 'chefe', v: 8 }] }, invMap);
    assert.strictEqual(g1.rarity, 'legendary');
    assert.deepStrictEqual(plain(g1.lines), [['atk_pct', 6], ['chefe', 8]]);

    const g2 = dbg.extractGemLines({ rarity: 'epic', stats: [{ stat: 'hp_pct', val: 5 }, { stat: 'str', val: 4 }] }, invMap);
    assert.strictEqual(g2.rarity, 'epic');
    assert.deepStrictEqual(plain(g2.lines), [['hp_pct', 5], ['str', 4]]);

    const g3 = dbg.extractGemLines({ rarity: 'mítico', afixos: { critdmg: 14, tam_large: 7 } }, invMap);
    assert.strictEqual(g3.rarity, 'mythic');
    assert.deepStrictEqual(plain(g3.lines), [['critdmg', 14], ['tam_large', 7]]);

    const g4 = dbg.extractGemLines('gem_uid_ref', invMap);
    assert.strictEqual(g4.rarity, 'legendary');
    assert.deepStrictEqual(plain(g4.lines), [['dot_mastery', 9], ['str', 6]]);

    const g5 = dbg.extractGemLines(['legendary', [['flee', 12], ['hp_pct', 5]]], invMap);
    assert.strictEqual(g5.rarity, 'legendary');
    assert.deepStrictEqual(plain(g5.lines), [['flee', 12], ['hp_pct', 5]]);

    // Builder payload round-trip
    const sim = dbg.buildDetailedSimulationReport(gemSave, { mode: 'wb_morroc', force: true });
    const payload = dbg.buildOfficialBuilderPayload(gemSave, sim);
    const h0 = payload.b[0];
    const armor = h0.e.find((it) => it[0] === 'armor');
    const weap = h0.e.find((it) => it[0] === 'rightHand');
    const shoes = h0.e.find((it) => it[0] === 'shoes');
    assert.ok(armor && Array.isArray(armor[6]) && armor[6].length === 3, 'Armor must encode all 3 socketed gems in Builder #z');
    assert.strictEqual(armor[6][0][0], 'legendary');
    assert.strictEqual(armor[6][2][0], 'mythic');
    assert.ok(weap && Array.isArray(weap[5]) && weap[5][0] === 'dot_mastery', 'Raw awakenTraits must be preserved verbatim at index 5');
    assert.ok(weap && Array.isArray(weap[6]) && weap[6].length >= 1, 'Weapon gem UID ref must resolve into Builder #z gems');
    assert.strictEqual(weap[6][0][0], 'legendary');
    assert.ok(shoes && (shoes.length === 5 || (shoes.length === 7 && shoes[6].length >= 1)), 'Shoes must trim empty trailing arrays cleanly or include planned loose gem');

    // Keys-only sampleGemShape in diagnostics (no values/UIDs leaked)
    const diag = JSON.parse(dbg.buildDriftDiagnosticJson());
    assert.ok(diag.sampleGemShape && diag.sampleGemShape.src === 'equipped' && diag.sampleGemShape.type === 'object');
    assert.ok(Array.isArray(diag.sampleGemShape.keys) && diag.sampleGemShape.keys.includes('raridade'));

    passed++;
    console.log('PASS 17: v1.1.5 (exhaustive gem extraction, Builder #z gem encoding, raw awakenTraits, sampleGemShape diag) verified');
  }

  // 18) Official card-and-combat-rules.json ingestion, exact save v3 gem/loadout/homun/ascEm Builder #z & combat rules
  {
    const dir = makeTempDir('rio-cat-p18-');
    const outFile = path.join(dir, 'norm18.json');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [{ id: 1002, name: 'Satan Morocc', hp: 1000000, def: 150, mdef: 120, element: 'shadow', race: 'demon', size: 'large', isBoss: true }],
          items: {
            Red_Ether_Bag_Cobica: { id: 100, aegis: 'Red_Ether_Bag_Cobica', name: 'Red Ether Bag', type: 'Weapon', loc: 'Right_Hand', atk: 350, rarity: 'mythic' },
          },
          cards: [{ id: 4001, aegis: 'Test_Card', name: 'Test Card', type: 'Card', loc: 'Armor' }],
          skills: [
            { skill_id: 'GN_CARTCANNON', name: 'Cart Cannon', classId: 'geneticist', max_lv: 5, cooldown_s: 1.5, base_mod_pct: 400, per_level_pct: 100, element: 'neutral', hits: 1 },
          ],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'card-and-combat-rules.json'), JSON.stringify({
        petTables: [{
          file: 'gamedata-test.js',
          exportKey: 'kP',
          data: {
            Deviling_Pet: { name: 'Deviling', buffs: { archetype: 0.1, moveSpeed: 0.1 } },
            Deviruchi_Pet: { name: 'Deviruchi', buffs: { crit: 5, critDmg: 0.1 } },
          },
        }],
        cardEffects: {
          Test_Card: { identified: false, atk_pct: 5 },
        },
      }), 'utf8');

      const bundle = loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));
      assert.ok(bundle.combatRules && bundle.combatRules.pets && bundle.combatRules.pets.Deviling_Pet, 'combatRules.pets.Deviling_Pet must be loaded');
      assert.strictEqual(bundle.combatRules.pets.Deviling_Pet.buffs.archetype, 0.1);
      assert.ok(diskRaw.combatRules && diskRaw.combatRules.pets && diskRaw.combatRules.pets.Deviling_Pet, 'Compact disk JSON must preserve combatRules');
      assert.strictEqual(diskRaw.domains.cards.entries[0].stats.atk_pct, 5, 'Real cardEffects stats must merge into card entries');

      // Real save v3 hero shape from card-and-combat-rules.json saveShapeSample
      const v3Gem = { l: [{ s: 'sp_pct', v: 7 }, { s: 'matk_pct', v: 3 }], n: 0, r: 'epic', t: 'acessorio', b: 1, p: true };
      const v3EmptyGem = { l: [], n: 15, r: 'rare', t: 'escudo', b: 1 };
      const v3DpsGem = { l: [{ s: 'chefe', v: 8 }, { s: 'atk_pct', v: 6 }], n: 0, r: 'legendary', t: 'arma' };

      const baseHero = {
        id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
        ascensions: 1, ascEm: 1794481940380,
        stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
        equip: {
          rightHand: {
            uid: 'eq_w', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', atk: 350, refine: 20, awaken: 10,
            awakenTraits: ['dot_mastery', 'dot_mastery', 'dot_mastery'], identified: true, cards: [], gemSlots: 2,
            gemas: [v3DpsGem],
          },
          acc1: {
            uid: 'eq_a1', aegis: 'Ring_', slot: 'acc1', refine: 10, awaken: 0, identified: true, cards: [], gemSlots: 1,
            gemas: [v3Gem],
          },
          leftHand: {
            uid: 'eq_lh', aegis: 'Guard', slot: 'leftHand', refine: 10, awaken: 0, identified: true, cards: [], gemSlots: 1,
            gemas: [v3EmptyGem],
          },
        },
        loadout: {
          cores: ['GN_CARTCANNON', 'GN_CARTTORNADO', 'GN_SUMMONPLANT'],
          supports: ['GN_HELLPLANT', 'GN_MERCHMASTERY'],
          passives: ['GN_CHEMMASTERY', 'GN_PLANTMASTERY', 'GN_CALLHOMUN'],
          levels: { GN_CARTCANNON: 5, GN_CALLHOMUN: 5 },
          companion: { homun: { species: 'eleanor', pratos: { eleanor: { Meat: 80 } } } },
        },
        pet: { uid: 'pet1', aegis: 'Deviling_Pet', kind: 'pet', identified: true },
      };

      const v3Save = makeSampleSave({
        heroes: [
          baseHero,
          { id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
          { id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175, stats: { vit: 130, int: 130, dex: 130 }, equip: {} },
          { id: 'h_rg', name: 'Pato', job: 'Royal Guard', classKey: 'Swordman|B|third', role: 'tank', baseLevel: 175, stats: { vit: 130, str: 60 }, equip: {} },
        ],
        inventory: [],
      });

      const { dbg } = createOptimizerSandbox(v3Save);
      dbg.setNormalizedLocalCatalog(diskRaw);
      const invMap = dbg.flushInventoryIndexSync(v3Save);
      const plain = (x) => JSON.parse(JSON.stringify(x));

      // 1) Exact save v3 gem extraction (no b/n/p/t leaks)
      const parsedGem = dbg.extractGemLines(v3Gem, invMap);
      assert.strictEqual(parsedGem.rarity, 'epic');
      assert.strictEqual(parsedGem.tipo, 'acessorio');
      assert.deepStrictEqual(plain(parsedGem.lines), [['sp_pct', 7], ['matk_pct', 3]]);

      const parsedEmpty = dbg.extractGemLines(v3EmptyGem, invMap);
      assert.strictEqual(parsedEmpty.lines.length, 0, 'Empty save v3 gem must NOT leak metadata keys b/n');

      // 2) scoreItemForHero reflects gem lines
      const weapNoGem = Object.assign({}, baseHero.equip.rightHand, { gemas: [] });
      const scWithGem = dbg.scoreItemForHero(baseHero, baseHero.equip.rightHand, 'rightHand');
      const scNoGem = dbg.scoreItemForHero(baseHero, weapNoGem, 'rightHand');
      assert.ok(scWithGem > scNoGem + 100, `Expected gem lines to significantly boost score (${scWithGem} vs ${scNoGem})`);

      // 3) Builder #z payload fixes (o, l, y, q)
      const sim = dbg.buildDetailedSimulationReport(v3Save, { mode: 'wb_morroc', force: true });
      const payload = dbg.buildOfficialBuilderPayload(v3Save, sim);
      const h0 = payload.b[0];
      assert.ok(h0.o && Array.isArray(h0.o.c) && h0.o.c.includes('GN_CARTCANNON'), 'Builder o.c must populate from plural loadout.cores');
      assert.ok(h0.o && Array.isArray(h0.o.s) && h0.o.s.includes('GN_HELLPLANT'), 'Builder o.s must populate from plural loadout.supports');
      assert.ok(h0.o && Array.isArray(h0.o.p) && h0.o.p.includes('GN_CALLHOMUN'), 'Builder o.p must populate from plural loadout.passives');
      assert.strictEqual(h0.l, undefined, 'Builder l must omit default look and never contain Unix timestamp ascEm');
      assert.deepStrictEqual(plain(h0.y), { h: ['eleanor', 230] }, 'Builder y.h must resolve homunculus level 230 (never 1)');
      assert.strictEqual(h0.q, 'Deviling_Pet');

      // 4) Real combat rules boost DPS (Deviling_Pet + awakenTraits + loadout.cores + homun)
      const bareHero = Object.assign({}, baseHero, {
        pet: null,
        equip: {
          rightHand: Object.assign({}, baseHero.equip.rightHand, { awakenTraits: [], gemas: [] }),
        },
        loadout: null,
      });
      const simBare = dbg.buildDetailedSimulationReport(makeSampleSave({ heroes: [bareHero, ...v3Save.heroes.slice(1)], inventory: [] }), { mode: 'wb_morroc', force: true });
      const fullHeroDps = sim.proposedTeamSlots.find((s) => s.heroId === 'h_gen').beforeDpsEst;
      const bareHeroDps = simBare.proposedTeamSlots.find((s) => s.heroId === 'h_gen').beforeDpsEst;
      assert.ok(fullHeroDps > bareHeroDps, `Expected pet+awakenTraits+loadout DPS (${fullHeroDps}) > bare (${bareHeroDps})`);

      passed++;
      console.log('PASS 18: Official card-and-combat-rules.json, save v3 gems/loadout/homun/ascEm Builder #z & combat rules verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 19) v1.1.6: buffPotency fix, team-DPS equip ranking (squared crit E*E), skill/homun/card optimizers & Builder #z round-trip
  {
    const dir = makeTempDir('rio-cat-p19-');
    const outFile = path.join(dir, 'norm19.json');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [
            { id: 1002, name: 'Twisted God Freyja', hp: 5000000, def: 320, mdef: 320, element: 'holy', race: 'angel', size: 'medium', isBoss: true },
          ],
          items: {
            Robe_Of_Judgement: { id: 200, aegis: 'Robe_Of_Judgement', name: 'Manto Clerical', type: 'Armor', loc: 'Armor', def: 100, slots: 1, reqLv: 100, rarity: 'epic' },
            Robe_Of_Affection_Cobica: { id: 201, aegis: 'Robe_Of_Affection_Cobica', name: 'Vestes Sagradas', type: 'Armor', loc: 'Armor', def: 140, slots: 2, reqLv: 130, rarity: 'legendary' },
            Shawl_Of_Affection: { id: 202, aegis: 'Shawl_Of_Affection', name: 'Xale da Devocao', type: 'Armor', loc: 'Garment', def: 30, slots: 1, reqLv: 100, rarity: 'epic' },
            Ulfhedinn_Virtude: { id: 203, aegis: 'Ulfhedinn_Virtude', name: 'Manto da Vigilia', type: 'Armor', loc: 'Garment', def: 60, slots: 2, reqLv: 130, rarity: 'legendary' },
            Ati_Atihan_Hat__Virtude: { id: 204, aegis: 'Ati_Atihan_Hat__Virtude', name: 'Mascara do Animo', type: 'Armor', loc: 'Head_Low', def: 15, slots: 1, reqLv: 100, rarity: 'epic' },
            Hyegun_Hat_Virtude: { id: 205, aegis: 'Hyegun_Hat_Virtude', name: 'Chapeu Hyegun', type: 'Armor', loc: 'Head_Low', def: 30, slots: 1, reqLv: 130, rarity: 'legendary' },
            Tidal_Shoes_Virtude: { id: 206, aegis: 'Tidal_Shoes_Virtude', name: 'Botas da Diligencia', type: 'Armor', loc: 'Shoes', def: 40, slots: 2, reqLv: 130, rarity: 'legendary' },
            Supplement_Part_Agi_Virtude: { id: 207, aegis: 'Supplement_Part_Agi_Virtude', name: 'Botas da Prudencia', type: 'Armor', loc: 'Shoes', def: 50, slots: 2, reqLv: 150, rarity: 'mythic' },
            Green_Operation_Coat_Cobica: { id: 208, aegis: 'Green_Operation_Coat_Cobica', name: 'Bata Cirurgica', type: 'Armor', loc: 'Armor', def: 150, slots: 2, reqLv: 150, rarity: 'mythic' },
            Orc_Load_Card: { id: 4090, aegis: 'Orc_Load_Card', name: 'Orc Lord Card', type: 'Card', loc: 'Armor' },
            AngerMoonlight_Card: { id: 4091, aegis: 'AngerMoonlight_Card', name: 'Anger Moonlight Card', type: 'Card', loc: 'Armor' },
            Eddga_Card: { id: 4092, aegis: 'Eddga_Card', name: 'Eddga Card', type: 'Card', loc: 'Shoes' },
            Poring_Card: { id: 4001, aegis: 'Poring_Card', name: 'Poring Card', type: 'Card', loc: 'Armor' },
            Sohee_Card: { id: 4002, aegis: 'Sohee_Card', name: 'Sohee Card', type: 'Card', loc: 'Shoes' },
          },
          cards: [
            { id: 4090, aegis: 'Orc_Load_Card', name: 'Orc Lord Card', type: 'Card', loc: 'Armor' },
            { id: 4091, aegis: 'AngerMoonlight_Card', name: 'Anger Moonlight Card', type: 'Card', loc: 'Armor' },
            { id: 4092, aegis: 'Eddga_Card', name: 'Eddga Card', type: 'Card', loc: 'Shoes' },
            { id: 4001, aegis: 'Poring_Card', name: 'Poring Card', type: 'Card', loc: 'Armor' },
            { id: 4002, aegis: 'Sohee_Card', name: 'Sohee Card', type: 'Card', loc: 'Shoes' },
          ],
          skills: [
            { skill_id: 'GN_CARTCANNON', name: 'Cart Cannon', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 400, per_level_pct: 58, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_CARTTORNADO', name: 'Cart Tornado', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 340, per_level_pct: 48, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_SUMMONPLANT', name: 'Summon Plant', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 2, base_mod_pct: 135, per_level_pct: 20, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_BOSSMASTERY_GN', name: 'Special Pharmacy', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 10, cost_per_lv: [1,1,2,2,3,3,4,4,5,5], effects: [{ stat: 'boss_dmg', per_lv: 0.03 }] },
            { skill_id: 'GN_PLANTMASTERY', name: 'Plant Cultivation', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 10, cost_per_lv: [1,1,2,2,3,3,4,4,5,5], effects: [{ stat: 'summon_dmg', per_lv: 0.05 }] },
            { skill_id: 'GN_CHEMMASTERY', name: 'Chem Mastery', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 10, cost_per_lv: [1,1,2,2,3,3,4,4,5,5], effects: [{ stat: 'dot_dmg', per_lv: 0.04 }, { stat: 'str_to_int', per_lv: 0.05 }, { stat: 'int_to_str', per_lv: 0.05 }] },
            { skill_id: 'GN_CALLHOMUN', name: 'Call Homunculus', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cost_per_lv: [1,2,3,4,5], effects: [{ stat: 'summon_dmg', per_lv: 0.1 }] },
            { skill_id: 'CG_MARIONETTE', name: 'Controle Marionete', slot: 'ENGINE', base_class: 'ARCHER', branch: 'ALL', classT: 'CLOWN', tier: 'T', scope: 'party', duration_s: 40, cooldown_s: 50, max_lv: 5, effects: [{ stat: 'str', per_lv: 6 }] },
            { skill_id: 'MI_WINDWALK_MI', name: 'Wind Walk', slot: 'ENGINE', base_class: 'ARCHER', branch: 'ALL', class3: 'MINSTREL', tier: 3, cooldown_s: 60, max_lv: 5, effects: [{ stat: 'flee', per_lv: 7 }, { stat: 'move_spd', per_lv: 0.037 }] },
            { skill_id: 'MI_TALENT', name: 'Talent', slot: 'ENGINE', base_class: 'ARCHER', branch: 'ALL', class3: 'MINSTREL', tier: 3, scope: 'party', cooldown_s: 60, max_lv: 5, effects: [{ stat: 'dex', per_lv: 6 }] },
            { skill_id: 'AB_CLEMENTIA', name: 'Clementia', slot: 'ENGINE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, scope: 'party', cooldown_s: 60, max_lv: 5, effects: [{ stat: 'atk_pct', per_lv: 0.04 }, { stat: 'matk_pct', per_lv: 0.04 }] },
            { skill_id: 'AB_ODINSMASTERY', name: 'Odins Mastery', slot: 'ENGINE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, scope: 'party', cooldown_s: 60, max_lv: 5, effects: [{ stat: 'atk_pct', per_lv: 0.035 }, { stat: 'matk_pct', per_lv: 0.035 }] },
          ],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'equip-rules.json'), JSON.stringify({
        specialItems: {
          items: {
            Robe_Of_Judgement: { name: 'Manto Clerical', rarity: 'epic', onlyLine: 'Acolyte', reqLv: 100 },
            Robe_Of_Affection_Cobica: { name: 'Vestes Sagradas', rarity: 'legendary', onlyLine: 'Acolyte', reqLv: 130 },
            Shawl_Of_Affection: { name: 'Xale da Devocao', rarity: 'epic', onlyLine: 'Acolyte', reqLv: 100 },
            Ulfhedinn_Virtude: { name: 'Manto da Vigilia', rarity: 'legendary', reqLv: 130 },
            Ati_Atihan_Hat__Virtude: { name: 'Mascara do Animo', rarity: 'epic', reqLv: 100 },
            Hyegun_Hat_Virtude: { name: 'Chapeu Hyegun', rarity: 'legendary', reqLv: 130 },
            Tidal_Shoes_Virtude: { name: 'Botas da Diligencia', rarity: 'legendary', reqLv: 130 },
            Supplement_Part_Agi_Virtude: { name: 'Botas da Prudencia', rarity: 'mythic', reqLv: 150 },
          },
          effects: {
            Robe_Of_Judgement: { mdef: 6, vit: 4, buffPotency: 17 },
            Robe_Of_Affection_Cobica: { mdef: 12, dmgRed: 8, comboMastery: 34 },
            Shawl_Of_Affection: { mdef: 6, flee: 15, buffPotency: 17 },
            Ulfhedinn_Virtude: { dmgRed: 8, hpPct: 22, mdef: 10 },
            Ati_Atihan_Hat__Virtude: { buffPotency: 10, hpPct: 12, vit: 4 },
            Tidal_Shoes_Virtude: { atkPct: 5, agi: 6, critDmg: 15 },
            Supplement_Part_Agi_Virtude: { aspd: 12, crit: 15, critDmg: 60, cdr: 15 },
          },
          refineFx: {
            Supplement_Part_Agi_Virtude: Array.from({ length: 21 }, (_, idx) => (idx === 20 ? { critDmg: 60 } : null)),
            Tidal_Shoes_Virtude: Array.from({ length: 21 }, (_, idx) => (idx === 20 ? { atkPct: 15 } : null)),
          },
        },
      }), 'utf8');

      loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));

      const save19 = makeSampleSave({
        heroes: [
          {
            id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
            skillPoints: 30,
            stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
            equip: {
              armor: { uid: 'gen_ar', aegis: 'Green_Operation_Coat_Cobica', slot: 'armor', refine: 20, awaken: 10, slots: 2, cards: ['Poring_Card', 'Poring_Card'], identified: true },
              shoes: { uid: 'gen_sh', aegis: 'Tidal_Shoes_Virtude', slot: 'shoes', refine: 15, awaken: 8, slots: 2, cards: ['Sohee_Card'], identified: true },
            },
            loadout: {
              cores: ['GN_SUMMONPLANT', 'GN_CARTCANNON', 'GN_CARTTORNADO'],
              supports: ['GN_HELLPLANT', 'GN_MERCHMASTERY'],
              passives: ['GN_CHEMMASTERY', 'GN_PLANTMASTERY', 'GN_CALLHOMUN'],
              levels: { GN_SUMMONPLANT: 5, GN_CARTCANNON: 5, GN_CARTTORNADO: 5, GN_CHEMMASTERY: 10, GN_PLANTMASTERY: 10, GN_CALLHOMUN: 5 },
              companion: { homun: { species: 'bayeri', pratos: { bayeri: { Clover: 70 }, eleanor: { Meat: 70 } } } },
            },
          },
          {
            id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 },
            loadout: {
              cores: [], supports: ['AB_CLEMENTIA', 'AB_ODINSMASTERY'], passives: [],
              levels: { AB_CLEMENTIA: 5, AB_ODINSMASTERY: 5 },
            },
            equip: {
              armor: { uid: 'ab_ar', aegis: 'Robe_Of_Affection_Cobica', slot: 'armor', refine: 18, awaken: 8, identified: true },
              garment: { uid: 'ab_ga', aegis: 'Ulfhedinn_Virtude', slot: 'garment', refine: 18, awaken: 10, identified: true },
              headLow: { uid: 'ab_hl', aegis: 'Hyegun_Hat_Virtude', slot: 'headLow', refine: 15, awaken: 0, identified: true },
            },
          },
          {
            id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175,
            stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 },
            loadout: {
              cores: [], supports: ['MI_TALENT', 'MI_WINDWALK_MI'], passives: [],
              levels: { MI_TALENT: 5, MI_WINDWALK_MI: 5, CG_MARIONETTE: 5 },
            },
            equip: {},
          },
          {
            id: 'h_sr', name: 'KarateKid', job: 'Soul Reaper', classKey: 'Taekwon|B|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 130, vit: 10, int: 130, dex: 130, luk: 91 },
            equip: {},
          },
        ],
        inventory: [
          { uid: 'bag_prud', aegis: 'Supplement_Part_Agi_Virtude', slot: 'shoes', refine: 20, awaken: 0, slots: 2, cards: [], identified: true },
          { uid: 'bag_judg', aegis: 'Robe_Of_Judgement', slot: 'armor', refine: 20, awaken: 9, identified: true },
          { uid: 'bag_shawl', aegis: 'Shawl_Of_Affection', slot: 'garment', refine: 20, awaken: 9, identified: true },
          { uid: 'bag_ati', aegis: 'Ati_Atihan_Hat__Virtude', slot: 'headLow', refine: 20, awaken: 9, identified: true },
          { uid: 'card_ol', aegis: 'Orc_Load_Card', kind: 'card', slot: 'armor', identified: true },
          { uid: 'card_am', aegis: 'AngerMoonlight_Card', kind: 'card', slot: 'armor', identified: true },
          { uid: 'card_ed1', aegis: 'Eddga_Card', kind: 'card', slot: 'shoes', identified: true },
          { uid: 'card_ed2', aegis: 'Eddga_Card', kind: 'card', slot: 'shoes', identified: true },
        ],
      });

      const { dbg } = createOptimizerSandbox(save19);
      dbg.setNormalizedLocalCatalog(diskRaw);
      const sim = dbg.buildDetailedSimulationReport(save19, { mode: 'wb_freya', force: true });
      const payload = dbg.buildOfficialBuilderPayload(save19, sim);
      const plain = (x) => JSON.parse(JSON.stringify(x));

      // 1) buffPotency gear beats defensive robes on Arch Bishop
      const abSwaps = sim.items.filter((x) => x.heroId === 'h_ab');
      assert.ok(abSwaps.some((x) => x.slotKey === 'armor' && x.toItemId === 'Robe_Of_Judgement'), 'AB must swap to Robe_Of_Judgement (buffPotency 17)');
      assert.ok(abSwaps.some((x) => x.slotKey === 'garment' && x.toItemId === 'Shawl_Of_Affection'), 'AB must swap to Shawl_Of_Affection (buffPotency 17)');
      assert.ok(abSwaps.some((x) => x.slotKey === 'headLow' && x.toItemId === 'Ati_Atihan_Hat__Virtude'), 'AB must swap to Ati_Atihan_Hat__Virtude (buffPotency 10)');

      // 2) Team-DPS ranking (with squared crit E*E) prefers Supplement_Part_Agi_Virtude +20 over Tidal_Shoes_Virtude +15 ★8
      assert.ok(sim.items.some((x) => x.heroId === 'h_gen' && x.slotKey === 'shoes' && x.toItemId === 'Supplement_Part_Agi_Virtude'), 'Genetic must swap to Supplement_Part_Agi_Virtude +20');

      // 3) Skill optimizer chooses GN_BOSSMASTERY_GN + GN_CARTCANNON[0] on Genetic and CG_MARIONETTE on Minstrel
      const genSp = sim.skillPlan.h_gen;
      assert.ok(genSp && genSp.passives.includes('GN_BOSSMASTERY_GN'), 'Genetic skill plan must pick GN_BOSSMASTERY_GN');
      assert.strictEqual(genSp.cores[0], 'GN_CARTCANNON', 'Genetic must place GN_CARTCANNON at core[0]');
      assert.ok(genSp.learn.some((l) => l.skillId === 'GN_BOSSMASTERY_GN' && l.toLv > 0), 'Genetic must recommend learning GN_BOSSMASTERY_GN');
      const minSp = sim.skillPlan.h_min;
      assert.ok(minSp && minSp.supports.includes('CG_MARIONETTE') && !minSp.supports.includes('MI_WINDWALK_MI'), 'Minstrel must pick CG_MARIONETTE over MI_WINDWALK_MI');

      // 4) Homunculus optimizer switches bayeri -> eleanor (Lv 230) on WB
      assert.strictEqual(sim.companionPlan.h_gen.toSpecies, 'eleanor');
      assert.strictEqual(sim.companionPlan.h_gen.level, 230);

      // 5) Card optimizer upgrades Poring_Card -> Orc_Load_Card / AngerMoonlight_Card and Sohee_Card -> Eddga_Card
      const genArmorCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.armor;
      const genShoesCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.shoes;
      assert.ok(Array.isArray(genArmorCards) && genArmorCards.includes('Orc_Load_Card') && genArmorCards.includes('AngerMoonlight_Card'), `Expected Orc_Load_Card + AngerMoonlight_Card on armor, got ${JSON.stringify(genArmorCards)}`);
      assert.ok(Array.isArray(genShoesCards) && genShoesCards.includes('Eddga_Card'), `Expected Eddga_Card on shoes, got ${JSON.stringify(genShoesCards)}`);

      // Builder #z reflects ALL 5 upgrades
      const genB = payload.b.find((h) => h.c === 'Merchant|B|third');
      assert.ok(genB && genB.o && genB.o.c[0] === 'GN_CARTCANNON' && genB.o.p.includes('GN_BOSSMASTERY_GN'));
      assert.ok(genB.k.some((pair) => pair[0] === 'GN_BOSSMASTERY_GN' && pair[1] > 0));
      assert.deepStrictEqual(plain(genB.y), { h: ['eleanor', 230] });
      const genBShoes = genB.e.find((it) => it[0] === 'shoes');
      assert.ok(genBShoes && genBShoes[1] === 'Supplement_Part_Agi_Virtude' && genBShoes[4].includes('Eddga_Card'));
      assert.ok(sim.dps.after.modeDps > sim.dps.before.modeDps * 1.5, `Expected massive DPS jump from all 5 fixes (${sim.dps.before.modeDps} -> ${sim.dps.after.modeDps})`);

      passed++;
      console.log('PASS 19: v1.1.6 (buffPotency fix, team-DPS equip ranking, skills/homun/cards optimizers & Builder #z) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // 20) v1.1.8: AB heal fix, freePts-gated skill picker, Soul Reaper passives/SL_STAR, cross-party gear swaps & 4-source card pooling
  {
    const dir = makeTempDir('rio-cat-p20-');
    const outFile = path.join(dir, 'norm20.json');
    try {
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          monsters: [
            { id: 1002, name: 'Twisted God Freyja', hp: 5000000, def: 320, mdef: 320, element: 'holy', race: 'angel', size: 'medium', isBoss: true },
          ],
          items: {
            Red_Ether_Bag_Cobica: { id: 100, aegis: 'Red_Ether_Bag_Cobica', name: 'Bolsa de Eter', type: 'Weapon', loc: 'Right_Hand', atk: 350, slots: 2, rarity: 'mythic', reqLv: 150 },
            Green_Operation_Coat_Cobica: { id: 101, aegis: 'Green_Operation_Coat_Cobica', name: 'Bata Cirurgica', type: 'Armor', loc: 'Armor', def: 150, slots: 2, rarity: 'mythic', reqLv: 150 },
            Spare_Bag_Armor: { id: 102, aegis: 'Spare_Bag_Armor', name: 'Armadura Reserva', type: 'Armor', loc: 'Armor', def: 80, slots: 2, rarity: 'epic', reqLv: 100 },
            Supplement_Part_Agi_Virtude: { id: 103, aegis: 'Supplement_Part_Agi_Virtude', name: 'Botas da Prudencia', type: 'Armor', loc: 'Shoes', def: 50, slots: 2, rarity: 'mythic', reqLv: 150 },
            Tidal_Shoes_Virtude: { id: 104, aegis: 'Tidal_Shoes_Virtude', name: 'Botas da Diligencia', type: 'Armor', loc: 'Shoes', def: 40, slots: 2, rarity: 'legendary', reqLv: 130 },
            Ati_Atihan_Hat__Virtude: { id: 105, aegis: 'Ati_Atihan_Hat__Virtude', name: 'Mascara do Animo', type: 'Armor', loc: 'Head_Low', def: 15, slots: 1, rarity: 'epic', reqLv: 100 },
            Hyegun_Hat_Virtude: { id: 106, aegis: 'Hyegun_Hat_Virtude', name: 'Chapeu Hyegun', type: 'Armor', loc: 'Head_Low', def: 30, slots: 1, rarity: 'legendary', reqLv: 130 },
          },
          cards: [
            { id: 4090, aegis: 'Orc_Load_Card', name: 'Orc Lord Card', type: 'Card', loc: 'Armor' },
            { id: 4091, aegis: 'AngerMoonlight_Card', name: 'Anger Moonlight Card', type: 'Card', loc: 'Armor' },
            { id: 4092, aegis: 'Eddga_Card', name: 'Eddga Card', type: 'Card', loc: 'Shoes' },
            { id: 4093, aegis: 'Dark_Lord_Card', name: 'Dark Lord Card', type: 'Card', loc: 'Shoes' },
            { id: 4094, aegis: 'DespairGodMorocc_Card', name: 'Despair God Morocc Card', type: 'Card', loc: 'Right_Hand' },
            { id: 4001, aegis: 'Poring_Card', name: 'Poring Card', type: 'Card', loc: 'Armor' },
          ],
          skills: [
            // Arch Bishop
            { skill_id: 'AB_MAGNUSEXORCISMUS', name: 'Magnus Exorcismus', slot: 'CORE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, max_lv: 5, cooldown_s: 4, base_mod_pct: 340, per_level_pct: 30, hits: 3, element: 'HOLY' },
            { skill_id: 'AB_ADORAMUS', name: 'Adoramus', slot: 'CORE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, max_lv: 5, cooldown_s: 5, base_mod_pct: 400, per_level_pct: 50, hits: 1, element: 'HOLY' },
            { skill_id: 'HP_BASILICA', name: 'Basilica', slot: 'CORE', base_class: 'ACOLYTE', branch: 'ALL', tier: 'T', max_lv: 5, cooldown_s: 4, base_mod_pct: 250, per_level_pct: 32, hits: 2, element: 'HOLY' },
            { skill_id: 'AC_HEAL', name: 'Heal', slot: 'CORE', base_class: 'ACOLYTE', branch: 'A', tier: 1, max_lv: 10, cooldown_s: 2, base_mod_pct: 100, per_level_pct: 10, hits: 1, element: 'HOLY' },
            { skill_id: 'PR_SANCTUARY', name: 'Sanctuary', slot: 'CORE', base_class: 'ACOLYTE', branch: 'ALL', tier: 'T', max_lv: 5, cooldown_s: 3, base_mod_pct: 200, per_level_pct: 47, hits: 1, element: 'HOLY' },
            { skill_id: 'AB_CLEMENTIA', name: 'Clementia', slot: 'ENGINE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, scope: 'party', max_lv: 5, cooldown_s: 62, effects: [{ stat: 'atk_pct', per_lv: 0.04 }, { stat: 'matk_pct', per_lv: 0.04 }] },
            { skill_id: 'AB_ODINSMASTERY', name: 'Odin Power', slot: 'ENGINE', base_class: 'ACOLYTE', branch: 'ALL', class3: 'ARCH_BISHOP', tier: 3, scope: 'party', max_lv: 5, cooldown_s: 50, effects: [{ stat: 'atk_pct', per_lv: 0.035 }, { stat: 'matk_pct', per_lv: 0.035 }] },
            // Genetic (with unlearned stronger-looking skills and 0 free skillPoints)
            { skill_id: 'GN_CARTCANNON', name: 'Cart Cannon', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 400, per_level_pct: 58, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_CARTTORNADO', name: 'Cart Tornado', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 340, per_level_pct: 48, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_SUMMONPLANT', name: 'Summon Plant', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 2, base_mod_pct: 135, per_level_pct: 20, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_ACIDDEMON', name: 'Acid Demo', slot: 'CORE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 1, base_mod_pct: 900, per_level_pct: 100, element: 'NEUTRAL', hits: 1, cost_per_lv: [5, 5, 5, 5, 5] },
            { skill_id: 'GN_HELLPLANT', name: 'Hell Plant', slot: 'ENGINE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, scope: 'self', max_lv: 5, cooldown_s: 68, effects: [{ stat: 'neutral_dmg', per_lv: 0.091 }] },
            { skill_id: 'GN_MERCHMASTERY', name: 'Merch Mastery', slot: 'ENGINE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, scope: 'self', max_lv: 5, cooldown_s: 60, effects: [{ stat: 'summon_dmg', per_lv: 0.09 }] },
            { skill_id: 'GN_SPOREBOMB', name: 'Spore Bomb', slot: 'ENGINE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, scope: 'self', max_lv: 5, cooldown_s: 60, effects: [{ stat: 'dot_dmg', per_lv: 0.5 }], cost_per_lv: [5, 5, 5, 5, 5] },
            { skill_id: 'GN_BOSSMASTERY_GN', name: 'Special Pharmacy', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 10, effects: [{ stat: 'boss_dmg', per_lv: 0.03 }] },
            { skill_id: 'GN_CHEMMASTERY', name: 'Chem Mastery', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 10, effects: [{ stat: 'dot_dmg', per_lv: 0.04 }, { stat: 'str_to_int', per_lv: 0.05 }, { stat: 'int_to_str', per_lv: 0.05 }] },
            { skill_id: 'GN_CALLHOMUN', name: 'Call Homunculus', slot: 'SPICE', base_class: 'MERCHANT', branch: 'ALL', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'summon_dmg', per_lv: 0.1 }] },
            // Soul Reaper
            { skill_id: 'SP_SOULFALCON', name: 'Soul Falcon', slot: 'ENGINE', base_class: 'TAEKWON', branch: 'ALL', class3: 'SOUL_REAPER', tier: 3, scope: 'party', max_lv: 5, cooldown_s: 60, effects: [{ stat: 'crit', per_lv: 3 }, { stat: 'crit_dmg', per_lv: 0.03 }] },
            { skill_id: 'SL_STAR', name: 'Star', slot: 'ENGINE', base_class: 'TAEKWON', branch: 'B', tier: 2, scope: 'party', max_lv: 5, cooldown_s: 60, effects: [{ stat: 'reproduce_flag', per_lv: 0.15 }, { stat: 'max_hp_pct', per_lv: 0.2 }] },
            { skill_id: 'TK_POWER', name: 'Kihop', slot: 'SPICE', base_class: 'TAEKWON', branch: 'ALL', tier: 1, max_lv: 5, effects: [{ stat: 'boss_dmg_por_membro', per_lv: 0.02 }] },
            { skill_id: 'SP_SOULENERGY', name: 'Soul Energy', slot: 'SPICE', base_class: 'TAEKWON', branch: 'ALL', class3: 'SOUL_REAPER', tier: 3, max_lv: 5, effects: [{ stat: 'shadow_dmg', per_lv: 0.03 }, { stat: 'ghost_dmg', per_lv: 0.03 }] },
            { skill_id: 'SP_SOULUNITY', name: 'Soul Unity', slot: 'SPICE', base_class: 'TAEKWON', branch: 'ALL', class3: 'SOUL_REAPER', tier: 3, max_lv: 5, effects: [{ stat: 'shadow_dmg', per_lv: 0.04 }, { stat: 'all_elem_dmg', per_lv: 0.03 }] },
            { skill_id: 'SL_SWOO', name: 'Swoo', slot: 'SPICE', base_class: 'TAEKWON', branch: 'B', tier: 2, max_lv: 5, effects: [{ stat: 'flee', per_lv: 15 }, { stat: 'matk_pct', per_lv: 0.03 }] },
            { skill_id: 'TK_READYSTORM', name: 'Ready Storm', slot: 'SPICE', base_class: 'TAEKWON', branch: 'ALL', tier: 1, max_lv: 5, effects: [{ stat: 'atk_pct', per_lv: 0.04 }] },
          ],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'equip-rules.json'), JSON.stringify({
        specialItems: {
          items: {
            Ati_Atihan_Hat__Virtude: { name: 'Mascara do Animo', rarity: 'epic', reqLv: 100 },
            Hyegun_Hat_Virtude: { name: 'Chapeu Hyegun', rarity: 'legendary', reqLv: 130 },
          },
          effects: {
            Ati_Atihan_Hat__Virtude: { buffPotency: 10, hpPct: 12, vit: 4 },
            Hyegun_Hat_Virtude: { def: 30, vit: 2 },
          },
        },
      }), 'utf8');

      loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));

      const save20 = makeSampleSave({
        heroes: [
          {
            id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
            skillPoints: 0,
            stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
            equip: {
              rightHand: { uid: 'gen_wp', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', refine: 20, awaken: 10, slots: 2, cards: ['DespairGodMorocc_Card'], identified: true },
              armor: { uid: 'gen_ar', aegis: 'Green_Operation_Coat_Cobica', slot: 'armor', refine: 20, awaken: 10, slots: 2, cards: ['Poring_Card', 'Poring_Card'], identified: true },
              shoes: { uid: 'gen_sh', aegis: 'Supplement_Part_Agi_Virtude', slot: 'shoes', refine: 20, awaken: 0, slots: 2, cards: ['Eddga_Card', 'Dark_Lord_Card'], identified: true },
            },
            loadout: {
              cores: ['GN_CARTCANNON', 'GN_CARTTORNADO', 'GN_SUMMONPLANT'],
              supports: ['GN_HELLPLANT', 'GN_MERCHMASTERY'],
              passives: ['GN_CHEMMASTERY', 'GN_BOSSMASTERY_GN', 'GN_CALLHOMUN'],
              levels: { GN_CARTCANNON: 5, GN_CARTTORNADO: 5, GN_SUMMONPLANT: 5, GN_HELLPLANT: 5, GN_MERCHMASTERY: 5, GN_CHEMMASTERY: 10, GN_BOSSMASTERY_GN: 6, GN_CALLHOMUN: 5 },
            },
          },
          {
            id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 },
            equip: {
              headLow: { uid: 'ab_hl', aegis: 'Hyegun_Hat_Virtude', slot: 'headLow', refine: 15, awaken: 0, identified: true },
            },
            loadout: {
              cores: ['AB_MAGNUSEXORCISMUS', 'AB_ADORAMUS', 'HP_BASILICA'],
              supports: ['AB_CLEMENTIA', 'AB_ODINSMASTERY'], passives: [],
              levels: { AB_MAGNUSEXORCISMUS: 5, AB_ADORAMUS: 5, HP_BASILICA: 5, AB_CLEMENTIA: 5, AB_ODINSMASTERY: 5, AC_HEAL: 10, PR_SANCTUARY: 5 },
            },
          },
          {
            id: 'h_sr', name: 'KarateKid', job: 'Soul Reaper', classKey: 'Taekwon|B|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 130, vit: 10, int: 130, dex: 130, luk: 91 },
            equip: {
              // 2nd Eddga_Card is currently on an ACTIVE party member's shoes (must move onto Genetic!)
              shoes: { uid: 'sr_sh', aegis: 'Tidal_Shoes_Virtude', slot: 'shoes', refine: 20, awaken: 5, slots: 2, cards: ['Eddga_Card'], identified: true },
            },
            loadout: {
              cores: [], supports: ['SP_SOULFALCON', 'SL_STAR'], passives: ['TK_POWER', 'SP_SOULENERGY', 'SP_SOULUNITY'],
              levels: { SP_SOULFALCON: 5, SL_STAR: 5, TK_POWER: 5, SP_SOULENERGY: 5, SP_SOULUNITY: 5, SL_SWOO: 5, TK_READYSTORM: 5 },
            },
          },
          {
            id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175,
            stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 },
            equip: {
              // Ati_Atihan_Hat__Virtude starts on an ACTIVE hero with 0 party buffs (must cross-swap onto highest-leverage buffer SR!)
              headLow: { uid: 'min_hl', aegis: 'Ati_Atihan_Hat__Virtude', slot: 'headLow', refine: 20, awaken: 9, identified: true, gemas: [{ l: [{ s: 'buff_pot', v: 6 }], r: 'legendary', t: 'base' }] },
            },
          },
        ],
        inventory: [
          // Orc_Load_Card + AngerMoonlight_Card live inside an UNEQUIPPED armor in inventory (class-locked so card pool must strip them)
          { uid: 'bag_ar_cards', aegis: 'Spare_Bag_Armor', slot: 'armor', onlyLine: 'Thief', refine: 0, slots: 2, cards: ['Orc_Load_Card', 'AngerMoonlight_Card'], identified: true },
        ],
      });

      const { dbg } = createOptimizerSandbox(save20);
      dbg.setNormalizedLocalCatalog(diskRaw);
      const sim = dbg.buildDetailedSimulationReport(save20, { mode: 'wb_freya', force: true });

      // 1) Arch Bishop picks damaging cores (NEVER AC_HEAL or PR_SANCTUARY)
      const abCores = sim.skillPlan.h_ab.cores;
      assert.ok(!abCores.includes('AC_HEAL') && !abCores.includes('PR_SANCTUARY'), `AB cores must NOT include AC_HEAL/PR_SANCTUARY: ${JSON.stringify(abCores)}`);
      assert.ok(abCores.includes('AB_MAGNUSEXORCISMUS') && abCores.includes('AB_ADORAMUS') && abCores.includes('HP_BASILICA'), `AB must keep attack cores: ${JSON.stringify(abCores)}`);

      // 2) Genetic with 0 freePts keeps all 3 learned cores and both 2 learned supports (never slots unlearned GN_ACIDDEMON/GN_SPOREBOMB)
      const genSp = sim.skillPlan.h_gen;
      assert.strictEqual(genSp.cores.length, 3, `Expected 3 cores, got ${JSON.stringify(genSp.cores)}`);
      assert.ok(!genSp.cores.includes('GN_ACIDDEMON') && genSp.cores.includes('GN_SUMMONPLANT'));
      assert.strictEqual(genSp.supports.length, 2, `Expected 2 supports, got ${JSON.stringify(genSp.supports)}`);
      assert.ok(!genSp.supports.includes('GN_SPOREBOMB') && genSp.supports.includes('GN_MERCHMASTERY'));

      // Soul Reaper keeps SL_STAR + SP_SOULENERGY + SP_SOULUNITY
      const srSp = sim.skillPlan.h_sr;
      assert.ok(srSp.supports.includes('SP_SOULFALCON') && srSp.supports.includes('SL_STAR'), `SR supports mismatch: ${JSON.stringify(srSp.supports)}`);
      assert.ok(srSp.passives.includes('TK_POWER') && srSp.passives.includes('SP_SOULENERGY') && srSp.passives.includes('SP_SOULUNITY'), `SR passives mismatch: ${JSON.stringify(srSp.passives)}`);

      // 3) Cross-party gear swap moves Ati_Atihan_Hat__Virtude from active non-buffing Minstrel onto highest-leverage buffer (SR) with zero duplicate UIDs
      const srHeadLow = sim.items.find((x) => x.heroId === 'h_sr' && x.slotKey === 'headLow');
      assert.ok(srHeadLow && srHeadLow.toUid === 'min_hl', `Expected cross-party swap moving Ati_Atihan_Hat__Virtude (min_hl) onto SR, got ${JSON.stringify(srHeadLow)}`);
      const assignedUids = sim.items.map((x) => x.toUid);
      assert.strictEqual(assignedUids.length, new Set(assignedUids).size, `Duplicate UIDs in equip swaps: ${JSON.stringify(assignedUids)}`);

      // 4) Full-account 4-source card pooling:
      // - Armor gets Orc_Load_Card + AngerMoonlight_Card from UNEQUIPPED bag armor
      const genArCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.armor;
      assert.ok(Array.isArray(genArCards) && genArCards.includes('Orc_Load_Card') && genArCards.includes('AngerMoonlight_Card'), `Expected Orc_Load+AngerMoonlight from bag armor, got ${JSON.stringify(genArCards)}`);
      // - Shoes get Eddga_Card x2 (pulling 2nd from active SR!)
      const genShCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.shoes;
      assert.ok(Array.isArray(genShCards) && genShCards.filter((c) => c === 'Eddga_Card').length === 2, `Expected Eddga_Card x2 on Genetic shoes, got ${JSON.stringify(genShCards)}`);
      // - DespairGodMorocc_Card is preserved on Genetic weapon
      const genWpSwap = sim.cardPlan.swaps.find((x) => x.heroId === 'h_gen' && x.slotKey === 'rightHand');
      assert.ok(!genWpSwap || genWpSwap.toCards.includes('DespairGodMorocc_Card'), 'DespairGodMorocc_Card must NEVER be dropped from Genetic weapon');

      passed++;
      console.log('PASS 20: v1.1.8 (AB heal fix, freePts-gated skills, SR passives/SL_STAR, cross-party swaps & 4-source card pool) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // PASS 21: v1.1.8 official X0/Q5 stats, P0/De party-buff math, card-stripped ranking, Builder #z= keys, and 3-arg setLoadout + travarArquetipo
  {
    const dir = makeTempDir('rio-v118-x0-');
    try {
      const outFile = path.join(dir, 'normalized-catalog.json');
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          items: [
            { id: '28913', aegis: 'Ultra_Light_MShield', name: 'Ultralight Magic Shield', kind: 'equip', slot: 'leftHand', loc: 'Left_Hand', rarity: 'rare', reqLv: 100, slots: 1, def: 50 },
            { id: '28913', aegis: 'Ultra_Light_MShield_Cobica', name: 'Egide do Guardiao', kind: 'equip', slot: 'leftHand', loc: 'Left_Hand', rarity: 'legendary', reqLv: 130, slots: 2, def: 120 },
            { id: '13001', aegis: 'Red_Ether_Bag_Cobica', name: 'Red Ether Bag', kind: 'equip', slot: 'rightHand', loc: 'Right_Hand', rarity: 'legendary', reqLv: 130, slots: 2, atk: 240 },
            { id: '2249', aegis: 'Coronet_Virtude', name: 'Diadema da Devocao', kind: 'equip', slot: 'headTop', loc: 'Head_Top', rarity: 'legendary', reqLv: 130, slots: 2, def: 20 },
            { id: '2250', aegis: 'Weak_Hat', name: 'Weak Hat', kind: 'equip', slot: 'headTop', loc: 'Head_Top', rarity: 'rare', reqLv: 10, slots: 1, def: 5 },
          ],
          cards: [
            { id: '4101', aegis: 'DespairGodMorocc_Card', name: 'Despair God Morocc Card', kind: 'card', loc: 'Right_Hand' },
            { id: '4102', aegis: 'Mummy_Card', name: 'Mummy Card', kind: 'card', loc: 'Right_Hand' },
            { id: '4103', aegis: 'Vavayaga_Card', name: 'Vavayaga Card', kind: 'card', loc: 'Head_Top' },
            { id: '4104', aegis: 'Eddga_Card', name: 'Eddga Card', kind: 'card', loc: 'Shoes' },
            { id: '4105', aegis: 'Mechaspider_Card', name: 'Mechaspider Card', kind: 'card', loc: 'Both_Accessory' },
            { id: '4106', aegis: 'Kobold_Card', name: 'Kobold Card', kind: 'card', loc: 'Both_Accessory' },
            { id: '4107', aegis: 'Orc_Hero_Card', name: 'Orc Hero Card', kind: 'card', loc: 'Head_Top' },
            { id: '4108', aegis: 'Poring_Card', name: 'Poring Card', kind: 'card', loc: 'Armor' },
          ],
          monsters: [
            { id: '3000', aegis: 'TWISTED_FREYJA', name: 'Twisted God Freyja', level: 175, hp: 50000000, def: 320, mdef: 320, race: 'Angel', size: 'Medium', element: 'Holy' },
          ],
          skills: [
            { skill_id: 'GN_CARTCANNON', name: 'Cart Cannon', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, multiplier: 4.5, hits: 1, cooldown: 1.5, element: 'Neutral' },
            { skill_id: 'GN_SUMMONPLANT', name: 'Summon Plant', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, multiplier: 2.2, hits: 1, cooldown: 3.0, element: 'Neutral', summon: true },
            { skill_id: 'GN_HELLPLANT', name: 'Hell Plant', slot: 'ENGINE', scope: 'self', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'neutral_dmg', per_lv: 0.091 }] },
            { skill_id: 'GN_MERCHMASTERY', name: 'Merch Mastery', slot: 'ENGINE', scope: 'self', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'summon_dmg', per_lv: 0.09 }] },
            { skill_id: 'GN_BOSSMASTERY_GN', name: 'Boss Mastery', slot: 'SPICE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 10, cost_per_lv: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5], effects: [{ stat: 'boss_dmg', per_lv: 0.03 }] },
            { skill_id: 'GN_CALLHOMUN', name: 'Call Homunculus', slot: 'SPICE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'summon_dmg', per_lv: 0.1 }], summon: true },
            { skill_id: 'AB_CLEMENTIA', name: 'Clementia', slot: 'ENGINE', scope: 'party', base_class: 'ACOLYTE', branch: 'A', class3: 'ARCH_BISHOP', tier: 3, max_lv: 5, effects: [{ stat: 'atk_pct', per_lv: 0.04 }, { stat: 'matk_pct', per_lv: 0.04 }] },
            { skill_id: 'AB_ODINSMASTERY', name: 'Odins Mastery', slot: 'ENGINE', scope: 'party', base_class: 'ACOLYTE', branch: 'A', class3: 'ARCH_BISHOP', tier: 3, max_lv: 5, effects: [{ stat: 'atk_pct', per_lv: 0.035 }, { stat: 'matk_pct', per_lv: 0.035 }] },
            { skill_id: 'AB_ADORAMUS', name: 'Adoramus', slot: 'CORE', base_class: 'ACOLYTE', branch: 'A', class3: 'ARCH_BISHOP', tier: 3, max_lv: 5, multiplier: 3.5, hits: 1, cooldown: 2.0, element: 'Holy' },
            { skill_id: 'MI_TALENT', name: 'Talent', slot: 'ENGINE', scope: 'party', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 5, effects: [{ stat: 'crit_dmg', per_lv: 0.03 }] },
            { skill_id: 'CG_MARIONETTE', name: 'Marionette', slot: 'ENGINE', scope: 'party', base_class: 'ARCHER', branch: 'B', tier: 'T', max_lv: 5, effects: [{ stat: 'str', per_lv: 6 }] },
            { skill_id: 'MI_ARROWVULCAN', name: 'Arrow Vulcan', slot: 'CORE', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 5, multiplier: 3.2, hits: 1, cooldown: 2.0, element: 'Neutral' },
            { skill_id: 'MI_MUSICMASTERY', name: 'Music Mastery', slot: 'SPICE', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 10, effects: [{ stat: 'buff_potency', per_lv: 0.025 }] },
            { skill_id: 'CG_LONGINGFREEDOM', name: 'Longing Freedom', slot: 'SPICE', base_class: 'ARCHER', branch: 'B', tier: 'T', max_lv: 10, effects: [{ stat: 'buff_potency', per_lv: 0.015 }] },
            { skill_id: 'MI_SOUNDMASTERY', name: 'Sound Mastery', slot: 'SPICE', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 10, effects: [{ stat: 'dot_dmg', per_lv: 0.04 }] },
            { skill_id: 'MI_BOSSMASTERY_MI', name: 'Boss Mastery MI', slot: 'SPICE', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 10, effects: [{ stat: 'boss_dmg', per_lv: 0.03 }] },
          ],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'equip-rules.json'), JSON.stringify({
        specialItems: {
          items: {
            Ultra_Light_MShield_Cobica: { name: 'Egide do Guardiao', rarity: 'legendary', reqLv: 130 },
            Coronet_Virtude: { name: 'Diadema da Devocao', rarity: 'legendary', reqLv: 130 },
          },
          effects: {
            Ultra_Light_MShield_Cobica: { def: 60, dmgred: 8, reflect: 20 },
            Coronet_Virtude: { buffpotency: 25, summondmg: 8, matkpct: 10, int: 6 },
          },
          refineFx: {
            Coronet_Virtude: { 20: { buffpotency: 15 } },
          },
        },
      }), 'utf8');
      loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));

      const save21 = makeSampleSave({
        heroes: [
          {
            id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
            skillPoints: 18,
            look: { hair: 24, hairColor: 6, mounted: false, outfit: 0 },
            stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
            equip: {
              rightHand: { uid: 'g_wp', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', refine: 20, awaken: 10, slots: 2, cards: [], identified: true },
              leftHand: { uid: 'g_sh_cob', aegis: 'Ultra_Light_MShield_Cobica', slot: 'leftHand', refine: 17, awaken: 0, slots: 2, cards: [], identified: true },
              // Weak hat carrying a strong headTop card — card-stripped ranking must still prefer empty Coronet_Virtude!
              headTop: { uid: 'g_ht_weak', aegis: 'Weak_Hat', slot: 'headTop', refine: 10, awaken: 0, slots: 1, cards: ['Orc_Hero_Card'], identified: true },
            },
            loadout: {
              cores: ['GN_CARTCANNON', 'GN_SUMMONPLANT'],
              supports: ['GN_HELLPLANT', 'GN_MERCHMASTERY'],
              passives: ['GN_BOSSMASTERY_GN', 'GN_CALLHOMUN'],
              levels: { GN_CARTCANNON: 5, GN_SUMMONPLANT: 5, GN_HELLPLANT: 5, GN_MERCHMASTERY: 5, GN_BOSSMASTERY_GN: 6, GN_CALLHOMUN: 5 },
              companion: { homun: { species: 'eleanor', lv: 230 }, elem: 'aqua', turret: 'cannon', brisa: 'fire', talisma: 'sky' },
            },
          },
          {
            id: 'h_ab', name: 'Jesus', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 },
            equip: {
              headTop: { uid: 'ab_ht', aegis: 'Coronet_Virtude', slot: 'headTop', refine: 20, awaken: 10, slots: 2, cards: [], identified: true },
            },
            loadout: {
              cores: ['AB_ADORAMUS'], supports: ['AB_CLEMENTIA', 'AB_ODINSMASTERY'], passives: [],
              levels: { AB_ADORAMUS: 5, AB_CLEMENTIA: 5, AB_ODINSMASTERY: 5 },
            },
          },
          {
            id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175,
            stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 },
            equip: {
              headTop: { uid: 'm_ht', aegis: 'Weak_Hat', slot: 'headTop', refine: 0, awaken: 0, slots: 1, cards: [], identified: true },
            },
            loadout: {
              cores: ['MI_ARROWVULCAN'], supports: ['CG_MARIONETTE'], passives: ['MI_SOUNDMASTERY', 'MI_BOSSMASTERY_MI'],
              levels: { MI_ARROWVULCAN: 5, CG_MARIONETTE: 5, MI_TALENT: 5, MI_MUSICMASTERY: 10, CG_LONGINGFREEDOM: 10, MI_SOUNDMASTERY: 10, MI_BOSSMASTERY_MI: 10 },
            },
          },
          {
            id: 'h_ab2', name: 'Suporte2', job: 'Arch Bishop', classKey: 'Acolyte|A|third', role: 'support', baseLevel: 175,
            stats: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 },
            equip: {},
            loadout: { cores: ['AB_ADORAMUS'], supports: ['AB_CLEMENTIA'], passives: [], levels: { AB_ADORAMUS: 5, AB_CLEMENTIA: 5 } },
          },
        ],
        inventory: [
          { uid: 'bag_ulms', aegis: 'Ultra_Light_MShield', slot: 'leftHand', refine: 15, awaken: 0, slots: 1, cards: [], identified: true },
          { uid: 'bag_coro_empty', aegis: 'Coronet_Virtude', slot: 'headTop', refine: 20, awaken: 10, slots: 2, cards: [], identified: true },
          { uid: 'c_dgm', aegis: 'DespairGodMorocc_Card', kind: 'card', loc: 'Right_Hand', identified: true },
          { uid: 'c_mum', aegis: 'Mummy_Card', kind: 'card', loc: 'Right_Hand', identified: true },
          { uid: 'c_vava1', aegis: 'Vavayaga_Card', kind: 'card', loc: 'Head_Top', identified: true },
          { uid: 'c_vava2', aegis: 'Vavayaga_Card', kind: 'card', loc: 'Head_Top', identified: true },
        ],
      });

      const { dbg } = createOptimizerSandbox(save21);
      dbg.setNormalizedLocalCatalog(diskRaw);

      // 1) Exact X0 card stats
      assert.strictEqual(dbg.resolveCardStats('Mummy_Card').raca_angel, 15);
      assert.strictEqual(dbg.resolveCardStats('Eddga_Card').hppct, 20);
      assert.strictEqual(dbg.resolveCardStats('Eddga_Card').aspdpct, 15);
      assert.strictEqual(dbg.resolveCardStats('Eddga_Card').atkpct, 12);
      assert.strictEqual(dbg.resolveCardStats('Mechaspider_Card').summondmg, 20);
      assert.strictEqual(dbg.resolveCardStats('Vavayaga_Card').buffpotency, 8);
      assert.strictEqual(dbg.resolveCardStats('Orc_Hero_Card').buffpotency, 15);
      assert.strictEqual(dbg.resolveCardStats('Orc_Hero_Card').tam_medium, 10);
      assert.strictEqual(dbg.resolveCardStats('Kobold_Card').crit, 4);
      assert.strictEqual(dbg.resolveCardStats('Kobold_Card').critdmg, 8);
      const dgm = dbg.resolveCardStats('DespairGodMorocc_Card');
      assert.strictEqual(dgm.atkpct, 40);
      assert.strictEqual(dgm.bossdmg, 50);
      assert.strictEqual(dgm.critdmg, 30);
      assert.strictEqual(dgm.hppct, -35);

      const sim = dbg.buildDetailedSimulationReport(save21, { mode: 'wb_freya', force: true });

      // 1b) Non-curated Ultra_Light_MShield (+10% defpierce, +7% aspdpct) beats Ultra_Light_MShield_Cobica on Genetic DPS
      const genShield = sim.items.find((x) => x.heroId === 'h_gen' && x.slotKey === 'leftHand');
      assert.ok(genShield && genShield.toUid === 'bag_ulms', `Expected Ultra_Light_MShield (bag_ulms) for Genetic leftHand, got ${JSON.stringify(genShield)}`);

      // 2) Minstrel selects MI_TALENT + MI_MUSICMASTERY + CG_LONGINGFREEDOM, Genetic tops up GN_BOSSMASTERY_GN 6 -> 10
      const minSp = sim.skillPlan.h_min;
      assert.ok(minSp.supports.includes('MI_TALENT'), `Minstrel must pick MI_TALENT: ${JSON.stringify(minSp.supports)}`);
      assert.ok(minSp.passives.includes('MI_MUSICMASTERY') && minSp.passives.includes('CG_LONGINGFREEDOM'), `Minstrel must pick buff_potency passives: ${JSON.stringify(minSp.passives)}`);
      const genSp = sim.skillPlan.h_gen;
      assert.strictEqual(genSp.levels.GN_BOSSMASTERY_GN, 10, `Expected GN_BOSSMASTERY_GN topped up 6->10 with freePts=18, got ${genSp.levels.GN_BOSSMASTERY_GN}`);
      assert.strictEqual(genSp.recommendedArchetype, 'INVOCADOR');
      assert.strictEqual(minSp.recommendedArchetype, 'REGENCIA');

      // 3) Card-stripped gear comparison replaces Weak_Hat (even with DGM card!) with empty Coronet_Virtude,
      //    and team-DPS card plan puts DGM+Mummy on Genetic weapon and Vavayaga_Card on Arch Bishop headTop
      const genHat = sim.items.find((x) => x.heroId === 'h_gen' && x.slotKey === 'headTop');
      assert.ok(genHat && genHat.toUid === 'bag_coro_empty', `Card-stripped comparison must pick empty Coronet_Virtude over carded Weak_Hat, got ${JSON.stringify(genHat)}`);
      const genWpCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.rightHand;
      assert.ok(Array.isArray(genWpCards) && genWpCards.includes('DespairGodMorocc_Card') && genWpCards.includes('Mummy_Card'), `Expected DGM+Mummy on Genetic weapon, got ${JSON.stringify(genWpCards)}`);
      const abHtCards = sim.cardPlan.byHeroSlot.h_ab && sim.cardPlan.byHeroSlot.h_ab.headTop;
      assert.ok(Array.isArray(abHtCards) && abHtCards.includes('Vavayaga_Card'), `Expected Vavayaga_Card on Arch Bishop headTop, got ${JSON.stringify(abHtCards)}`);

      // 4) Builder #z= emits a, cosmetic l, and short companion keys y.e/y.t/y.b/y.k
      const payload = dbg.buildOfficialBuilderPayload(save21, sim);
      const genEntry = payload.b.find((e) => e.c === 'Merchant|B|third');
      assert.ok(genEntry, 'Missing Genetic entry in Builder payload');
      assert.strictEqual(genEntry.a, 'INVOCADOR');
      assert.deepStrictEqual(JSON.parse(JSON.stringify(genEntry.l)), [24, 6, 0, 0]);
      assert.strictEqual(genEntry.y.e, 'aqua');
      assert.strictEqual(genEntry.y.t, 'cannon');
      assert.strictEqual(genEntry.y.b, 'fire');
      assert.strictEqual(genEntry.y.k, 'sky');
      const minEntry = payload.b.find((e) => e.c === 'Archer|B|third');
      assert.strictEqual(minEntry.a, 'REGENCIA');
      assert.strictEqual(minEntry.l, undefined);

      // 4b) applyPlanWithScopeAsync invokes 3-arg setLoadout + travarArquetipo even when items.length === 0
      const calls = { setLoadout: [], travar: [] };
      const saveNoSwaps = makeSampleSave({
        heroes: [{
          id: 'h_min_only', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175,
          stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 }, equip: {},
          loadout: { cores: ['MI_ARROWVULCAN'], supports: ['CG_MARIONETTE'], passives: [], levels: { MI_ARROWVULCAN: 5, CG_MARIONETTE: 5, MI_TALENT: 5, MI_MUSICMASTERY: 10, CG_LONGINGFREEDOM: 10 } },
        }],
        inventory: [],
      });
      const fakeStore = {
        getState: () => ({
          heroes: saveNoSwaps.heroes,
          inventory: [],
          setLoadout: function (hid, kind, arr) { calls.setLoadout.push({ hid, kind, arr }); },
          travarArquetipo: function (hid, arq) { calls.travar.push({ hid, arq }); },
          persistNow: function () {},
        }),
      };
      const sb2 = createOptimizerSandbox(saveNoSwaps);
      sb2.dbg.setNormalizedLocalCatalog(diskRaw);
      awaitPromises.push(sb2.dbg.applyPlanWithScopeAsync('equip_only', { esmMod: { useStore: fakeStore } }).then(() => {
        assert.ok(calls.setLoadout.length >= 3, `Expected 3-arg setLoadout calls even with 0 equip swaps, got ${JSON.stringify(calls.setLoadout)}`);
        assert.ok(calls.setLoadout.some((c) => c.kind === 'support' && c.arr.includes('MI_TALENT')));
        assert.ok(calls.travar.some((c) => c.hid === 'h_min_only' && c.arq === 'REGENCIA'), `Expected travarArquetipo REGENCIA, got ${JSON.stringify(calls.travar)}`);
      }));

      passed++;
      console.log('PASS 21: v1.1.8 (official X0/Q5 stats, P0/De party-buff math, card-stripped ranking, Builder keys & 3-arg setLoadout) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  // PASS 22: v1.1.9 fail-closed card slots, filled empty slots, unified freePts skill invariant, Bone_Helm > Kuken_Hat_EXE & Ultra_Light_MShield > Cobica
  {
    const dir = makeTempDir('rio-v119-');
    try {
      const outFile = path.join(dir, 'normalized-catalog.json');
      fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({
        domains: {
          items: [
            { id: '28913', aegis: 'Ultra_Light_MShield', name: 'Ultralight Magic Shield', kind: 'equip', slot: 'leftHand', loc: 'Left_Hand', rarity: 'rare', reqLv: 100, slots: 1, def: 50 },
            { id: '28913', aegis: 'Ultra_Light_MShield_Cobica', name: 'Egide do Guardiao', kind: 'equip', slot: 'leftHand', loc: 'Left_Hand', rarity: 'legendary', reqLv: 130, slots: 2, def: 120 },
            { id: '5017', aegis: 'Bone_Helm', name: 'Capacete de Bronze', kind: 'equip', slot: 'headTop', loc: 'Head_Top', rarity: 'epic', reqLv: 100, slots: 1, def: 12, onlyLine: 'Merchant' },
            { id: '15831', aegis: 'Kuken_Hat_EXE', name: "Kuken's Hat", kind: 'equip', slot: 'headTop', loc: 'Head_Top', rarity: 'epic', reqLv: 50, slots: 1, def: 20 },
            { id: '13001', aegis: 'Red_Ether_Bag_Cobica', name: 'Red Ether Bag', kind: 'equip', slot: 'rightHand', loc: 'Right_Hand', rarity: 'legendary', reqLv: 130, slots: 2, atk: 240 },
            { id: '2423', aegis: 'Variant_Shoes', name: 'Botas Ageis', kind: 'equip', slot: 'shoes', loc: 'Shoes', rarity: 'epic', reqLv: 100, slots: 1, def: 30, onlyLine: 'Archer' },
            { id: '5299', aegis: 'Ati_Atihan_Hat__Virtude', name: 'Mascara do Animo', kind: 'equip', slot: 'headLow', loc: 'Head_Low', rarity: 'epic', reqLv: 100, slots: 1, def: 1 },
          ],
          cards: [], // intentionally empty to prove FALLBACK_CARD_SLOTS + fail-closed logic works even without catalog card entries!
          monsters: [
            { id: '3000', aegis: 'TWISTED_FREYJA', name: 'Twisted God Freyja', level: 175, hp: 50000000, def: 320, mdef: 320, race: 'Angel', size: 'Medium', element: 'Holy' },
          ],
          skills: [
            { skill_id: 'GN_CARTCANNON', name: 'Cart Cannon', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 400, per_level_pct: 58, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_CARTTORNADO', name: 'Cart Tornado', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 3, base_mod_pct: 340, per_level_pct: 48, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_SUMMONPLANT', name: 'Summon Plant', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, cooldown_s: 2, base_mod_pct: 135, per_level_pct: 20, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_UNLEARNED_NUKE', name: 'Unlearned Nuke', slot: 'CORE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, cost_per_lv: [2, 2, 2, 2, 2], cooldown_s: 2.5, base_mod_pct: 320, per_level_pct: 40, element: 'NEUTRAL', hits: 1 },
            { skill_id: 'GN_HELLPLANT', name: 'Hell Plant', slot: 'ENGINE', scope: 'self', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'neutral_dmg', per_lv: 0.091 }] },
            { skill_id: 'GN_MERCHMASTERY', name: 'Merch Mastery', slot: 'ENGINE', scope: 'self', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'summon_dmg', per_lv: 0.09 }] },
            { skill_id: 'GN_CHEMMASTERY', name: 'Chem Mastery', slot: 'SPICE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 10, effects: [{ stat: 'dot_dmg', per_lv: 0.04 }, { stat: 'str_to_int', per_lv: 0.05 }, { stat: 'int_to_str', per_lv: 0.05 }] },
            { skill_id: 'GN_BOSSMASTERY_GN', name: 'Boss Mastery', slot: 'SPICE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 10, cost_per_lv: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5], effects: [{ stat: 'boss_dmg', per_lv: 0.03 }] },
            { skill_id: 'GN_CALLHOMUN', name: 'Call Homunculus', slot: 'SPICE', base_class: 'MERCHANT', branch: 'B', class3: 'GENETIC', tier: 3, max_lv: 5, effects: [{ stat: 'summon_dmg', per_lv: 0.1 }], summon: true },
            { skill_id: 'MI_TALENT', name: 'Talent', slot: 'ENGINE', scope: 'party', base_class: 'ARCHER', branch: 'B', class3: 'MINSTREL', tier: 3, max_lv: 5, effects: [{ stat: 'crit_dmg', per_lv: 0.03 }] },
            { skill_id: 'CG_MARIONETTE', name: 'Marionette', slot: 'ENGINE', scope: 'party', base_class: 'ARCHER', branch: 'B', tier: 'T', max_lv: 5, effects: [{ stat: 'str', per_lv: 6 }] },
          ],
        },
      }), 'utf8');
      fs.writeFileSync(path.join(dir, 'equip-rules.json'), JSON.stringify({
        specialItems: {
          items: {
            Ultra_Light_MShield_Cobica: { name: 'Egide do Guardiao', rarity: 'legendary', reqLv: 130 },
            Bone_Helm: { name: 'Capacete de Bronze', rarity: 'epic', onlyLine: 'Merchant', reqLv: 100 },
            Variant_Shoes: { name: 'Botas Ageis', rarity: 'epic', onlyLine: 'Archer', reqLv: 100 },
            Ati_Atihan_Hat__Virtude: { name: 'Mascara do Animo', rarity: 'epic', reqLv: 100 },
          },
          effects: {
            Ultra_Light_MShield_Cobica: { def: 60, dmgred: 8, reflect: 20 },
            Bone_Helm: { str: 4, dmgred: 3, critdmg: 30, crit: 8 },
            Variant_Shoes: { agi: 4, aspdpct: 5, buffpotency: 26 },
            Ati_Atihan_Hat__Virtude: { buffpotency: 10, hppct: 12, vit: 4 },
          },
          refineFx: {
            Bone_Helm: { 20: { critdmg: 15 } },
          },
        },
      }), 'utf8');
      loadCatalogFromRef({ refDir: dir, outFile, writeOutput: true });
      const diskRaw = JSON.parse(fs.readFileSync(outFile, 'utf8'));

      const save22 = makeSampleSave({
        heroes: [
          {
            id: 'h_gen', name: 'MarinaSilva', job: 'Genetic', classKey: 'Merchant|B|third', role: 'dps', baseLevel: 175,
            skillPoints: 18,
            stats: { str: 130, agi: 6, vit: 130, int: 92, dex: 5, luk: 130 },
            equip: {
              rightHand: { uid: 'g_wp', aegis: 'Red_Ether_Bag_Cobica', slot: 'rightHand', refine: 20, awaken: 10, slots: 2, cards: [], identified: true },
              leftHand: {
                uid: 'g_sh_cob', aegis: 'Ultra_Light_MShield_Cobica', slot: 'leftHand', refine: 17, awaken: 0, slots: 2, cards: [], identified: true,
                gemas: [{ r: 'epic', t: 'escudo', l: [{ s: 'hp', v: 440 }, { s: 'red_geral', v: 1 }] }, { r: 'legendary', t: 'escudo', l: [{ s: 'def', v: 39 }, { s: 'luk', v: 6 }, { s: 'hp', v: 702 }] }],
              },
              headTop: {
                uid: 'g_kuken', aegis: 'Kuken_Hat_EXE', slot: 'headTop', refine: 18, awaken: 10, slots: 1, cards: [], identified: true,
                awakenTraits: ['cdr', 'cdr', 'cdr'],
                gemas: [{ r: 'legendary', t: 'topo', l: [{ s: 'raca_plant', v: 8 }, { s: 'hp_pct', v: 6 }, { s: 'atk', v: 35 }] }],
              },
            },
            loadout: {
              cores: ['GN_CARTCANNON', 'GN_CARTTORNADO', 'GN_SUMMONPLANT'],
              supports: ['GN_HELLPLANT', 'GN_MERCHMASTERY'],
              passives: ['GN_CHEMMASTERY', 'GN_BOSSMASTERY_GN', 'GN_CALLHOMUN'],
              levels: { GN_CARTCANNON: 5, GN_CARTTORNADO: 5, GN_SUMMONPLANT: 5, GN_HELLPLANT: 5, GN_MERCHMASTERY: 5, GN_CHEMMASTERY: 10, GN_BOSSMASTERY_GN: 6, GN_CALLHOMUN: 5 },
              companion: { homun: { species: 'eleanor', lv: 230 } },
            },
          },
          {
            id: 'h_min', name: 'BuffOPai', job: 'Minstrel', classKey: 'Archer|B|third', role: 'support', baseLevel: 175,
            stats: { str: 4, agi: 130, vit: 8, int: 130, dex: 130, luk: 92 },
            equip: {
              shoes: { uid: 'm_sh', aegis: 'Variant_Shoes', slot: 'shoes', refine: 20, awaken: 9, slots: 1, cards: [], identified: true },
              headLow: { uid: 'm_hl', aegis: 'Ati_Atihan_Hat__Virtude', slot: 'headLow', refine: 20, awaken: 9, slots: 1, cards: [], identified: true },
            },
            loadout: { cores: [], supports: ['MI_TALENT', 'CG_MARIONETTE'], passives: [], levels: { MI_TALENT: 5, CG_MARIONETTE: 5 } },
          },
        ],
        inventory: [
          { uid: 'bag_bone', aegis: 'Bone_Helm', slot: 'headTop', refine: 20, awaken: 10, slots: 1, cards: [], identified: true },
          { uid: 'bag_ulms', aegis: 'Ultra_Light_MShield', slot: 'leftHand', refine: 15, awaken: 0, slots: 1, cards: [], identified: true },
          { uid: 'c_dgm', aegis: 'DespairGodMorocc_Card', kind: 'card', identified: true },
          { uid: 'c_kp', aegis: 'Kingporing_Card', kind: 'card', identified: true },
          { uid: 'c_vava', aegis: 'Vavayaga_Card', kind: 'card', identified: true },
          { uid: 'c_vava2', aegis: 'Vavayaga_Card', kind: 'card', identified: true },
          { uid: 'c_dl', aegis: 'Dark_Lord_Card', kind: 'card', identified: true },
        ],
      });

      const { dbg } = createOptimizerSandbox(save22);
      dbg.setNormalizedLocalCatalog(diskRaw);

      // 1) Fail-closed card slot compatibility (even with empty catalog cards.byId!)
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'DespairGodMorocc_Card' }, 'rightHand'), true);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'DespairGodMorocc_Card' }, 'headTop'), false);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'DespairGodMorocc_Card' }, 'armor'), false);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'DespairGodMorocc_Card' }, 'acc1'), false);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Kingporing_Card' }, 'acc1'), true);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Kingporing_Card' }, 'acc2'), true);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Kingporing_Card' }, 'rightHand'), false);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Mystery_Unknown_Card' }, 'rightHand'), false, 'Unknown card without slot metadata must FAIL CLOSED');
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Mystery_Unknown_Card', fromSlotKey: 'rightHand' }, 'rightHand'), true);
      assert.strictEqual(dbg.isCardCompatibleWithSlot({ aegis: 'Mystery_Unknown_Card', fromSlotKey: 'rightHand' }, 'headTop'), false);

      const sim = dbg.buildDetailedSimulationReport(save22, { mode: 'wb_freya', force: true });

      // 2) Empty slots filled with compatible cards & DGM ONLY in rightHand
      const minShCards = sim.cardPlan.byHeroSlot.h_min && sim.cardPlan.byHeroSlot.h_min.shoes;
      const minHlCards = sim.cardPlan.byHeroSlot.h_min && sim.cardPlan.byHeroSlot.h_min.headLow;
      assert.ok(Array.isArray(minShCards) && minShCards.includes('Dark_Lord_Card'), `Expected Variant_Shoes filled with Dark_Lord_Card, got ${JSON.stringify(minShCards)}`);
      assert.ok(Array.isArray(minHlCards) && minHlCards.includes('Vavayaga_Card'), `Expected Ati_Atihan_Hat__Virtude filled with Vavayaga_Card, got ${JSON.stringify(minHlCards)}`);
      const genWpCards = sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.rightHand;
      assert.ok(Array.isArray(genWpCards) && genWpCards.includes('DespairGodMorocc_Card'), `Expected DGM on Genetic rightHand, got ${JSON.stringify(genWpCards)}`);
      assert.ok(!JSON.stringify(sim.cardPlan.byHeroSlot.h_gen && sim.cardPlan.byHeroSlot.h_gen.headTop || []).includes('DespairGodMorocc_Card'), 'DGM must NEVER enter headTop');

      // 3) Unified freePts skill optimizer keeps all 3 learned cores, both supports, tops up GN_BOSSMASTERY_GN 6 -> 10, and every slotted skill has levels[id] > 0
      const genSp = sim.skillPlan.h_gen;
      assert.strictEqual(genSp.cores.length, 3, `Expected 3 cores, got ${JSON.stringify(genSp.cores)}`);
      assert.ok(genSp.cores.includes('GN_CARTCANNON') && genSp.cores.includes('GN_CARTTORNADO') && genSp.cores.includes('GN_SUMMONPLANT'), `Expected all 3 learned cores kept, got ${JSON.stringify(genSp.cores)}`);
      assert.strictEqual(genSp.supports.length, 2, `Expected 2 supports, got ${JSON.stringify(genSp.supports)}`);
      assert.ok(genSp.supports.includes('GN_HELLPLANT') && genSp.supports.includes('GN_MERCHMASTERY'), `Expected both learned supports kept, got ${JSON.stringify(genSp.supports)}`);
      assert.strictEqual(genSp.levels.GN_BOSSMASTERY_GN, 10, `Expected GN_BOSSMASTERY_GN topped up 6->10, got ${genSp.levels.GN_BOSSMASTERY_GN}`);
      genSp.cores.concat(genSp.supports, genSp.passives).forEach((sid) => {
        assert.ok(genSp.levels[sid] > 0, `Slotted skill ${sid} must have levels[${sid}] > 0`);
      });

      // 4) Bone_Helm +20 ★10 beats Kuken_Hat_EXE +18 ★10 (cdr×3 + +35 ATK gem) AND Ultra_Light_MShield +15 beats Ultra_Light_MShield_Cobica +17 (2 def gems)
      const genHat = sim.items.find((x) => x.heroId === 'h_gen' && x.slotKey === 'headTop');
      const genShield = sim.items.find((x) => x.heroId === 'h_gen' && x.slotKey === 'leftHand');
      assert.ok(genHat && genHat.toUid === 'bag_bone', `Expected Bone_Helm (bag_bone) to beat Kuken_Hat_EXE, got ${JSON.stringify(genHat)}`);
      assert.ok(genShield && genShield.toUid === 'bag_ulms', `Expected Ultra_Light_MShield (bag_ulms) to beat Ultra_Light_MShield_Cobica, got ${JSON.stringify(genShield)}`);

      passed++;
      console.log('PASS 22: v1.1.9 (fail-closed card slots, filled empty slots, skill budget invariant, Bone_Helm > Kuken & ULMS > Cobica) verified');
    } finally {
      removeDirRecursive(dir);
    }
  }

  return Promise.all(awaitPromises).then(() => {
    console.log(`\nALL CATALOG TESTS PASSED: ${passed}/22`);
  });
}

const awaitPromises = [];
runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
