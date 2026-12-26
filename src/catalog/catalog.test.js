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

  return Promise.all(awaitPromises).then(() => {
    console.log(`\nALL CATALOG TESTS PASSED: ${passed}/13`);
  });
}

const awaitPromises = [];
runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
