// ==UserScript==
// @name         RagnaIdle — Otimizador Local
// @namespace    ragnaidle-otimizador
// @version      1.0.10
// @description  Otimizador 100% local para RagnaIdle (read-only save v3, indice incremental de inventory, BALANCE_CONFIG 10 slots + par acc1/acc2, simulador de quartetos 4/16, Fila de Aprovacao atomica com Auto-equipar opt-in e detectSchemaDrift). Sem telemetria e sem servidores externos.
// @match        https://www.ragnaidle.com.br/play*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function rioMain() {
  'use strict';

  if (typeof window.__rioHotReloadTeardown === 'function') {
    try { window.__rioHotReloadTeardown('reinit'); } catch (_) { /* ignore */ }
  }

  // Fail-closed C# shell authorization guard: optimizer NEVER initializes without a valid
  // per-session 64-hex nonce injected exclusively by the C# host after Fluxo B RS256 verification.
  const __rioAuthNonce = typeof window.__rioHostAuthorized === 'string' ? window.__rioHostAuthorized : '';
  try { delete window.__rioHostAuthorized; } catch (_) { window.__rioHostAuthorized = ''; }
  const __rioHasWebViewBridge = !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
  if (!/^[0-9a-f]{64}$/i.test(__rioAuthNonce) || !__rioHasWebViewBridge) {
    try {
      const oldRoot = document.getElementById('rio-root');
      if (oldRoot) oldRoot.remove();
      const oldStyle = document.getElementById('rio-style');
      if (oldStyle) oldStyle.remove();
      delete window.__rioDebug;
    } catch (_) { /* ignore */ }
    window.__rioInjected = false;
    return;
  }

  // ------------------------------------------------------------ Core Constants
  const VERSION = '1.0.10';
  const LEGACY_AUTO = false; // MUST remain false by default: never runs automatically on load.
  const SAVE_PREFIX = 'idle-ragnarok-save-v3::';
  const HOST_SOURCE = 'rio';
  const HOST_EXPECTED_SOURCE = 'rio_host';
  const GAME_ORIGIN = 'https://www.ragnaidle.com.br';
  const PARTY_SIZE = 4;
  const MAX_ROSTER = 16;
  const INVENTORY_CHUNK_SIZE = 256;
  const INVENTORY_BUDGET_MS = 8;
  const QUARTET_CACHE_LIMIT = 32;
  const CALIBRATION_MAX_SAMPLES = 30;

  const STORAGE_KEYS = {
    lang: 'rio.lang',
    panelOpen: 'rio.panelOpen',
    panelPos: 'rio.panelPos',
    activeTab: 'rio.activeTab',
    wideMode: 'rio.wideMode',
    guideDismissed: 'rio.guideDismissed',
    driftLog: 'rio.driftLog',
    actionHistory: 'rio.actionHistory',
    combatTelemetryPrefix: 'rio.combatTelemetry::',
    dailyRotationPrefix: 'rio.dailyRotation::',
    guildBossOverridePrefix: 'rio.guildBossOverride::',
    lastExecLogPrefix: 'rio.lastExecLog::',
    saveBackupPrefix: 'rio.lastSaveBackup::',
    pendingReloadVerifyPrefix: 'rio.pendingReloadVerify::',
    profileConfigPrefix: 'rio.profileConfig::',
  };

  const RING_LIMITS = {
    errors: 40,
    drift: 40,
    history: 50,
    calibration: 30,
    executionLog: 20,
    combatTelemetry: 30,
  };

  const CANONICAL_EQUIP_SLOTS = [
    'rightHand',
    'leftHand',
    'armor',
    'garment',
    'shoes',
    'headTop',
    'headMid',
    'headLow',
    'acc1',
    'acc2',
  ];

  const VALID_TABS = ['optimize', 'abismo_tab', 'equip', 'skills_stats', 'queue', 'rules', 'diag'];
  function normalizeActiveTab(raw) {
    const t = String(raw || 'optimize').trim().toLowerCase();
    return VALID_TABS.indexOf(t) >= 0 ? t : 'optimize';
  }
  const VALID_ROLES = ['dps', 'tank', 'support'];

  function normalizeRole(raw) {
    const r = String(raw || '').trim().toLowerCase();
    if (r === 'tank' || r === 'support' || r === 'dps') return r;
    return 'dps';
  }

  // 16 distinct RagnaIdle classes catalog aligned to official Wiki Ramo A/B roles (zero names/bosses/formulas from other games).
  const RAGNAIDLE_CLASSES = [
    { id: 'rune_knight', builderKey: 'Swordman|A|third', pt: 'Cavaleiro Runico', en: 'Rune Knight', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'letalidade', aliases: ['rune knight', 'cavaleiro runico', 'lord knight', 'knight', 'rk'] },
    { id: 'royal_guard', builderKey: 'Swordman|B|third', pt: 'Guardiao Real', en: 'Royal Guard', defaultRole: 'tank', primaryStat: 'vit', nativeArchetype: 'sentinela', aliases: ['royal guard', 'guardiao real', 'crusader', 'paladin', 'rg'] },
    { id: 'ranger', builderKey: 'Archer|A|third', pt: 'Sentinela', en: 'Ranger', defaultRole: 'dps', primaryStat: 'dex', nativeArchetype: 'letalidade', aliases: ['ranger', 'sentinela', 'hunter', 'sniper'] },
    { id: 'minstrel_wanderer', builderKey: 'Archer|B|third', pt: 'Trovador / Musa', en: 'Minstrel / Wanderer', defaultRole: 'support', primaryStat: 'dex', nativeArchetype: 'regencia', aliases: ['minstrel', 'wanderer', 'trovador', 'musa', 'bard', 'dancer', 'clown', 'gypsy'] },
    { id: 'warlock', builderKey: 'Mage|A|third', pt: 'Arcano', en: 'Warlock', defaultRole: 'dps', primaryStat: 'int', nativeArchetype: 'harmonia', aliases: ['warlock', 'arcano', 'wizard', 'high wizard', 'wl'] },
    { id: 'sorcerer', builderKey: 'Mage|B|third', pt: 'Feiticeiro', en: 'Sorcerer', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['sorcerer', 'feiticeiro', 'sage', 'professor', 'scholar'] },
    { id: 'arch_bishop', builderKey: 'Acolyte|A|third', pt: 'Arcebispo', en: 'Arch Bishop', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['arch bishop', 'arcebispo', 'priest', 'high priest', 'ab'] },
    { id: 'sura', builderKey: 'Acolyte|B|third', pt: 'Shura', en: 'Sura', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'encadear', aliases: ['sura', 'shura', 'monk', 'champion'] },
    { id: 'mechanic', builderKey: 'Merchant|A|third', pt: 'Mecanico', en: 'Mechanic', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'alcateia', aliases: ['mechanic', 'mecanico', 'blacksmith', 'whitesmith', 'mastersmith'] },
    { id: 'geneticist', builderKey: 'Merchant|B|third', pt: 'Bioquimico', en: 'Geneticist', defaultRole: 'dps', primaryStat: 'int', nativeArchetype: 'alcateia', aliases: ['geneticist', 'genetic', 'genetico', 'bioquimico', 'alchemist', 'creator'] },
    { id: 'guillotine_cross', builderKey: 'Thief|A|third', pt: 'Sicario', en: 'Guillotine Cross', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['guillotine cross', 'sicario', 'assassin', 'sinx', 'gx'] },
    { id: 'shadow_chaser', builderKey: 'Thief|B|third', pt: 'Renegado', en: 'Shadow Chaser', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['shadow chaser', 'renegado', 'rogue', 'stalker', 'sc'] },
    { id: 'star_emperor', builderKey: 'Taekwon|A|third', pt: 'Mestre Taekwon', en: 'Star Emperor', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'encadear', aliases: ['star emperor', 'taekwon', 'star gladiator'] },
    { id: 'soul_reaper', builderKey: 'Taekwon|B|third', pt: 'Espiritualista', en: 'Soul Reaper', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['soul reaper', 'espiritualista', 'soul linker'] },
    { id: 'rebellion', builderKey: 'Gunslinger|A|third', pt: 'Justiceiro', en: 'Rebellion', defaultRole: 'dps', primaryStat: 'dex', nativeArchetype: 'encadear', aliases: ['rebellion', 'justiceiro', 'gunslinger'] },
    { id: 'kagerou_oboro', builderKey: 'Ninja|A|third', pt: 'Ninja (Kagerou/Oboro)', en: 'Ninja (Kagerou/Oboro)', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['kagerou', 'oboro', 'ninja'] },
  ];

  // Official weapon subType compatibility for all 16 RagnaIdle classes (matching ref/catalog.json subTypes).
  const CLASS_ALLOWED_WEAPON_SUBTYPES = {
    rune_knight: ['1hsword', '2hsword', '1hspear', '2hspear', '1haxe', 'mace', 'dagger'],
    royal_guard: ['1hsword', '2hsword', '1hspear', '2hspear', '1haxe', 'mace', 'dagger'],
    ranger: ['bow', 'dagger'],
    minstrel_wanderer: ['musical', 'whip', 'bow', 'dagger'],
    warlock: ['staff', '2hstaff', 'dagger'],
    sorcerer: ['book', 'staff', '2hstaff', 'dagger'],
    arch_bishop: ['staff', '2hstaff', 'mace', 'book'],
    sura: ['knuckle', 'mace'],
    mechanic: ['1haxe', '2haxe', 'mace', '1hsword', 'dagger'],
    geneticist: ['1haxe', '2haxe', 'mace', '1hsword', 'dagger'],
    guillotine_cross: ['katar', 'dagger', '1hsword', '1haxe'],
    shadow_chaser: ['dagger', 'bow', '1hsword'],
    star_emperor: ['caneleira', 'book'],
    soul_reaper: ['staff', '2hstaff', 'book', 'dagger'],
    rebellion: ['revolver', 'rifle', 'shotgun', 'gatling', 'grenade'],
    kagerou_oboro: ['huuma', 'dagger'],
  };

  const TWO_HANDED_WEAPON_SUBTYPES = new Set([
    '2hsword', '2hspear', '2haxe', '2hstaff', 'bow', 'katar', 'huuma', 'caneleira',
    'rifle', 'shotgun', 'gatling', 'grenade',
  ]);
  const NON_EQUIP_WEAPON_SUBTYPES = new Set(['arrow', 'kunai']);

  function inferWeaponSubTypeFromText(rawText) {
    const t = String(rawText || '').trim();
    if (!t) return { subType: '', loc: '' };
    if (/huuma|humma|shuriken/i.test(t)) return { subType: 'huuma', loc: 'Both_Hand' };
    if (/\b(katar|jamadhar|jur|cakram|kris)\b|_katar/i.test(t)) return { subType: 'katar', loc: 'Both_Hand' };
    if (/\b(caneleira|ss_b_book|ml_b_book)\b/i.test(t)) return { subType: 'caneleira', loc: 'Both_Hand' };
    if (/\b(revolver|pistol)\b/i.test(t)) return { subType: 'revolver', loc: '' };
    if (/\brifle\b/i.test(t)) return { subType: 'rifle', loc: 'Both_Hand' };
    if (/\bshotgun\b/i.test(t)) return { subType: 'shotgun', loc: 'Both_Hand' };
    if (/\bgatling\b/i.test(t)) return { subType: 'gatling', loc: 'Both_Hand' };
    if (/\bgrenade\b/i.test(t)) return { subType: 'grenade', loc: 'Both_Hand' };
    if (/\b(knuckle|claw|fist|waghnak)\b/i.test(t)) return { subType: 'knuckle', loc: '' };
    if (/\b(guitar|lute|harp|violin|cello|mandolin|musical|instrument)\b/i.test(t)) return { subType: 'musical', loc: '' };
    if (/\b(whip|rope|ribbon|lash)\b/i.test(t)) return { subType: 'whip', loc: '' };
    if (/\b(bow|balista|arbalest|rudra|gakkung)\b|_bow/i.test(t)) return { subType: 'bow', loc: 'Both_Hand' };
    if (/\b(2h_?spear|lance|halberd|glaive|partisan)\b/i.test(t)) return { subType: '2hspear', loc: 'Both_Hand' };
    if (/\b(spear|pike|trident)\b|_spear/i.test(t)) return { subType: '1hspear', loc: '' };
    if (/\b(2h_?sword|katana|claymore|zweihander|bastard|muramasa|executioner)\b/i.test(t)) return { subType: '2hsword', loc: 'Both_Hand' };
    if (/\b(sword|blade|saber|rapier|scimitar|falchion|cutlus|excalibur)\b|_sword/i.test(t)) return { subType: '1hsword', loc: '' };
    if (/\b(2h_?axe|battle_axe|hurricane_fury|guillotine)\b/i.test(t)) return { subType: '2haxe', loc: 'Both_Hand' };
    if (/\b(axe|cleaver|tomahawk|vecera)\b|_axe/i.test(t)) return { subType: '1haxe', loc: '' };
    if (/\b(2h_?staff|kronos|destruction_rod)\b/i.test(t)) return { subType: '2hstaff', loc: 'Both_Hand' };
    if (/\b(staff|rod|wand|thorn_staff)\b|_staff|_rod/i.test(t)) return { subType: 'staff', loc: '' };
    if (/\b(book|bible|tablet|encyclopedia|tome|diary|grimoire)\b|_book/i.test(t)) return { subType: 'book', loc: '' };
    if (/\b(mace|flail|hammer|morning_star|stunner|nemesis|quadrille)\b|_mace/i.test(t)) return { subType: 'mace', loc: '' };
    if (/\b(dagger|knife|main_gauche|stiletto|gladius|bazerald|ice_pick|scalpel)\b|_dagger/i.test(t)) return { subType: 'dagger', loc: '' };
    if (/\b(arrow|kunai)\b/i.test(t)) return { subType: 'arrow', loc: 'Ammo' };
    return { subType: '', loc: '' };
  }

  function resolveItemWeaponMeta(item) {
    if (!item || typeof item !== 'object') {
      return { subType: '', loc: '', locLow: '', reqLv: 0, jobs: null };
    }
    let subType = String(item.subType || item.weaponType || '').trim().toLowerCase();
    let loc = String(item.loc || '').trim();
    let reqLv = Math.max(0, Math.round(num(item.reqLv, 0)));
    const jobs = Array.isArray(item.jobs || item.allowedJobs || item.classReq)
      ? (item.jobs || item.allowedJobs || item.classReq).map((j) => String(j || '').trim().toLowerCase()).filter(Boolean)
      : null;

    const cat = STATE && STATE.normalizedCatalog;
    const catById = cat && cat.items && cat.items.byId ? cat.items.byId : null;
    if (catById && (!subType || !loc || reqLv === 0)) {
      const lookupKeys = [item.aegis, item.defId, item.id, item.name];
      for (let i = 0; i < lookupKeys.length; i++) {
        const raw = lookupKeys[i];
        if (!raw) continue;
        const low = String(raw).trim().toLowerCase();
        const hit = catById[low];
        if (hit && typeof hit === 'object') {
          if (!subType && hit.subType) subType = String(hit.subType).trim().toLowerCase();
          if (!loc && hit.loc) loc = String(hit.loc).trim();
          if (reqLv === 0 && num(hit.reqLv, 0) > 0) reqLv = Math.round(num(hit.reqLv, 0));
          break;
        }
      }
    }

    if (!subType) {
      const inferred = inferWeaponSubTypeFromText(`${item.aegis || ''} ${item.defId || ''} ${item.name || ''}`);
      if (inferred.subType) subType = inferred.subType;
      if (!loc && inferred.loc) loc = inferred.loc;
    }

    return { subType, loc, locLow: loc.toLowerCase(), reqLv, jobs };
  }

  function canHeroEquipItem(hero, item, canonicalSlot, invMap) {
    if (!hero || !item || typeof item !== 'object') return { ok: false, reason: 'missing_hero_or_item' };
    const slot = String(canonicalSlot || '');
    const meta = resolveItemWeaponMeta(item);

    const heroLv = Math.round(num(hero.baseLevel || hero.level || hero.lv, 0));
    if (meta.reqLv > 0 && heroLv > 0 && heroLv < meta.reqLv) {
      return { ok: false, reason: 'req_level_too_high' };
    }

    const clsId = matchHeroClassId(hero);
    if (meta.jobs && meta.jobs.length > 0) {
      const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
      const heroTokens = [clsId, String(hero.job || ''), String(hero.class || ''), clsObj ? clsObj.pt : '', clsObj ? clsObj.en : '']
        .map((x) => String(x || '').trim().toLowerCase())
        .filter(Boolean);
      const allowed = meta.jobs.some((req) => heroTokens.some((tok) => tok === req || tok.indexOf(req) >= 0 || req.indexOf(tok) >= 0));
      if (!allowed) return { ok: false, reason: 'job_restricted' };
    }

    if (slot === 'rightHand') {
      if (meta.subType && NON_EQUIP_WEAPON_SUBTYPES.has(meta.subType)) {
        return { ok: false, reason: 'ammo_not_weapon' };
      }
      if (clsId && CLASS_ALLOWED_WEAPON_SUBTYPES[clsId] && meta.subType) {
        if (CLASS_ALLOWED_WEAPON_SUBTYPES[clsId].indexOf(meta.subType) < 0) {
          return { ok: false, reason: 'class_weapon_incompatible' };
        }
      }
      const isTwoHand = meta.locLow === 'both_hand' || TWO_HANDED_WEAPON_SUBTYPES.has(meta.subType);
      if (isTwoHand) {
        const curOff = invMap ? resolveEquipEntry(hero, 'leftHand', invMap).item : null;
        if (curOff || clsId === 'royal_guard') {
          return { ok: false, reason: 'two_hand_conflicts_shield' };
        }
      }
    } else if (slot === 'leftHand') {
      const curMain = invMap ? resolveEquipEntry(hero, 'rightHand', invMap).item : null;
      if (curMain) {
        const mainMeta = resolveItemWeaponMeta(curMain);
        if (mainMeta.locLow === 'both_hand' || TWO_HANDED_WEAPON_SUBTYPES.has(mainMeta.subType)) {
          return { ok: false, reason: 'shield_conflicts_two_hand' };
        }
      }
    }

    return { ok: true, reason: 'ok' };
  }

  // Official Wiki Party Buff skills (single-target self-buffs do NOT activate Regencia!).
  const PARTY_BUFF_SKILLS = new Set([
    'PA_GOSPEL', 'RG3_KINGSGRACE', 'RG3_FAITH', 'PA_SACRIFICE',
    'AB_CLEMENTIA', 'AB_EXPIATIO', 'AB_SECRAMENT', 'AB_EPICLESIS', 'AB_OFFERTORIUM',
    'AB_HEALPARTY', 'AB_LAUDA', 'AL_INCAGI', 'PR_SANCTUARY', 'HP_BASILICA',
    'PR_BLESSING', 'PR_MAGNIFICAT', 'PR_IMPOSITIO', 'PR_GLORIA',
    'MI_WINDWALK_MI', 'MI_TALENT', 'MI_DONTFORGETME', 'MI_HARMONIZE', 'MI_RUSH_WINDMILL',
    'CG_MARIONETTE', 'CG_LONGINGFREEDOM', 'BA_POEMBRAGI', 'BA_APPLEIDUN',
    'DC_SERVICEFORYOU', 'DC_FORTUNEKISS', 'WA_SWING',
    'SO_STRIKING', 'SO_ELEMENTAL', 'SO_WARMER', 'SO_SPELLFIST',
    'SL_KAITE', 'SL_KAAHI', 'SL_KAUPE', 'SL_SKE', 'SR_SOULLINK', 'SR_CURSED',
  ]);

  function isPartyBuffSkillCode(code) {
    const k = String(code || '').trim().toUpperCase();
    if (!k) return false;
    if (PARTY_BUFF_SKILLS.has(k)) return true;
    return /^(AB_(CLEMENTIA|EXPIATIO|SECRAMENT|EPICLESIS|HEALPARTY|LAUDA|OFFERTORIUM)|PR_(BLESSING|MAGNIFICAT|IMPOSITIO|GLORIA|SANCTUARY)|PA_GOSPEL|MI_(WINDWALK|TALENT|DONTFORGETME|HARMONIZE)|SL_(KAITE|KAAHI|KAUPE|SKE)|SR_SOULLINK|SO_(STRIKING|ELEMENTAL|WARMER)|BA_(POEMBRAGI|APPLEIDUN)|DC_(SERVICEFORYOU|FORTUNEKISS))/.test(k);
  }

  // ------------------------------------------------------- Centralized BALANCE_CONFIG
  const BALANCE_CONFIG = {
    version: '2.0-ragnaidle-local',
    defaultPreset: 'balanced',
    defaultMode: 'covil',
    equipSlots: CANONICAL_EQUIP_SLOTS.slice(),
    slotWeights: {
      rightHand: 1.35,
      leftHand: 1.05,
      armor: 1.10,
      garment: 0.90,
      shoes: 0.90,
      headTop: 1.00,
      headMid: 0.72,
      headLow: 0.60,
      acc1: 0.95,
      acc2: 0.95,
    },
    slotAliases: {
      righthand: 'rightHand',
      right_hand: 'rightHand',
      both_hand: 'rightHand',
      weapon: 'rightHand',
      weapon1: 'rightHand',
      mainhand: 'rightHand',
      main_hand: 'rightHand',
      main: 'rightHand',
      hand_r: 'rightHand',
      rhand: 'rightHand',
      arma: 'rightHand',
      lefthand: 'leftHand',
      left_hand: 'leftHand',
      weapon2: 'leftHand',
      offhand: 'leftHand',
      off_hand: 'leftHand',
      off: 'leftHand',
      hand_l: 'leftHand',
      lhand: 'leftHand',
      shield: 'leftHand',
      escudo: 'leftHand',
      armor: 'armor',
      armour: 'armor',
      armadura: 'armor',
      body: 'armor',
      chest: 'armor',
      torso: 'armor',
      garment: 'garment',
      cloak: 'garment',
      mantle: 'garment',
      manteau: 'garment',
      manto: 'garment',
      cape: 'garment',
      capa: 'garment',
      robe: 'garment',
      back: 'garment',
      shoes: 'shoes',
      boots: 'shoes',
      foot: 'shoes',
      feet: 'shoes',
      footwear: 'shoes',
      footgear: 'shoes',
      bota: 'shoes',
      botas: 'shoes',
      sapatos: 'shoes',
      headtop: 'headTop',
      head_top: 'headTop',
      costume_head_top: 'headTop',
      headgear: 'headTop',
      head: 'headTop',
      helm: 'headTop',
      helmet: 'headTop',
      hat: 'headTop',
      upper: 'headTop',
      top: 'headTop',
      topo: 'headTop',
      cabeca_topo: 'headTop',
      headmid: 'headMid',
      head_mid: 'headMid',
      middle: 'headMid',
      mid: 'headMid',
      meio: 'headMid',
      cabeca_meio: 'headMid',
      headlow: 'headLow',
      head_low: 'headLow',
      lower: 'headLow',
      low: 'headLow',
      baixo: 'headLow',
      cabeca_baixo: 'headLow',
      acc1: 'acc1',
      acc_1: 'acc1',
      acc: 'acc1',
      accessory: 'acc1',
      accessory1: 'acc1',
      accessory_1: 'acc1',
      both_accessory: 'acc1',
      right_accessory: 'acc1',
      acessorio: 'acc1',
      acessorio1: 'acc1',
      ring: 'acc1',
      ring1: 'acc1',
      anel1: 'acc1',
      acc2: 'acc2',
      acc_2: 'acc2',
      accessory2: 'acc2',
      accessory_2: 'acc2',
      left_accessory: 'acc2',
      acessorio2: 'acc2',
      ring2: 'acc2',
      anel2: 'acc2',
    },
    caps: {
      crit: 100,
      aspd: 193,
      flee: 450,
      dmgRed: 0.80,
      cdr: 0.50,
    },
    hysteresis: {
      minDeltaThreshold: 0.025, // 2.5% minimum relative improvement to avoid micro-swap churn
      minAbsNetGainPerHour: 250,
    },
    protections: {
      hardVetoMatFav: true,
      defaultMinRefineProtect: 7,
      protectAegis: true,
      quarantineUnidentified: true,
    },
    presets: {
      dps: {
        combatWeight: 1.45,
        survivalWeight: 0.70,
        zenyWeight: 0.65,
        expWeight: 0.85,
        dropWeight: 0.75,
        potionBias: 1.15,
      },
      farm: {
        combatWeight: 0.90,
        survivalWeight: 0.90,
        zenyWeight: 1.60,
        expWeight: 1.25,
        dropWeight: 1.50,
        potionBias: 0.90,
      },
      balanced: {
        combatWeight: 1.05,
        survivalWeight: 1.00,
        zenyWeight: 1.05,
        expWeight: 1.05,
        dropWeight: 1.05,
        potionBias: 1.00,
      },
    },
    roleWeights: {
      tank: {
        atk: 0.55, matk: 0.15, def: 2.50, mdef: 2.10, hp: 0.16, sp: 0.04,
        crit: 0.45, critDmg: 0.50, aspd: 0.75, flee: 1.25, hit: 0.60,
        str: 1.10, agi: 0.90, vit: 3.90, int: 0.60, dex: 0.85, luk: 0.50,
        refinePerLevel: 6.2, cardValue: 22, gemValue: 14,
        zenyBonus: 95, expBonus: 65, dropBonus: 90,
      },
      support: {
        atk: 0.25, matk: 1.25, def: 1.20, mdef: 1.40, hp: 0.10, sp: 0.18,
        crit: 0.30, critDmg: 0.30, aspd: 0.70, flee: 0.85, hit: 0.35,
        str: 0.25, agi: 0.80, vit: 2.30, int: 3.20, dex: 2.00, luk: 0.85,
        refinePerLevel: 4.5, cardValue: 20, gemValue: 14,
        zenyBonus: 110, expBonus: 90, dropBonus: 100,
      },
      dps: {
        atk: 1.45, matk: 0.35, def: 0.35, mdef: 0.30, hp: 0.03, sp: 0.03,
        crit: 2.30, critDmg: 2.65, aspd: 2.35, flee: 0.45, hit: 1.00,
        str: 3.15, agi: 1.80, vit: 0.60, int: 0.80, dex: 2.15, luk: 1.45,
        refinePerLevel: 5.0, cardValue: 24, gemValue: 16,
        zenyBonus: 120, expBonus: 85, dropBonus: 115,
      },
    },
    ascensionWeights: {
      rcPrefixBonus: 16,
      szPrefixBonus: 14,
      might: 24,
      vigor: 20,
      aegis: 22,
      bulwark: 22,
      lethal: 26,
      packlord: 26,
      blight: 24,
      warden: 24,
      slayer: 24,
      attune: 24,
      rampart: 22,
      endure: 20,
      greed: 28,
      fortune: 26,
    },
    archetypes: {
      floorStat: 40,
      capStat: 130,
      awakeningPerStar: 0.08,
      channels: {
        alcateia: { pt: 'Alcateia', en: 'Pack', capPct: 630, statKeys: ['int', 'str'], ascNode: 'packlord' },
        harmonia: { pt: 'Harmonia', en: 'Harmony', capPct: 580, statKeys: ['int'], ascNode: 'attune' },
        regencia: { pt: 'Regencia', en: 'Regency', capPct: 520, statKeys: ['dex'], ascNode: 'buff_pot' },
        letalidade: { pt: 'Letalidade', en: 'Lethality', capPct: 930, statKeys: ['luk', 'agi', 'dex', 'str'], ascNode: 'lethal' },
        sentinela: { pt: 'Sentinela', en: 'Sentinel', capPct: 960, statKeys: ['vit'], ascNode: 'warden' },
        encadear: { pt: 'Encadear', en: 'Chain', capPct: 500, statKeys: ['str', 'dex'], ascNode: 'slayer' },
      },
    },
    pairSynergy: {
      sameSetBonus: 32,
      dualStatBonus: 14,
      overcapPenalty: 0.45,
    },
    modes: {
      torre: {
        labelPt: 'Torre de Thanatos',
        labelEn: 'Thanatos Tower',
        baseFloorThreat: 180,
        threatPerFloor: 32,
        survivalWeight: 1.35,
        clearSpeedWeight: 1.05,
        wipePenaltyWeight: 1.80,
      },
      wb: {
        labelPt: 'WB / Boss',
        labelEn: 'WB / Boss',
        burstWeight: 1.30,
        sustainedWeight: 1.25,
        ascensionBonusWeight: 1.45,
        supportUptimeBonus: 1.45,
        supportStackOnDps: [1.00, 1.55, 2.35, 3.55],
        hybridTankBuffWeight: 0.35,
        uniqueSupportBonus: 0.10,
        hypercarryFunnelBonus: 1.18,
        dpsShareFactors: [0.00, 1.00, 0.78, 0.64, 0.56],
        supportPersonalDpsFactor: 0.55,
        tankPersonalDpsFactor: 0.40,
      },
      wb_freya: {
        labelPt: 'WB: Freya',
        labelEn: 'WB: Freya',
        burstWeight: 1.32,
        sustainedWeight: 1.22,
        ascensionBonusWeight: 1.45,
        supportUptimeBonus: 1.48,
        supportStackOnDps: [1.00, 1.55, 2.35, 3.55],
        hybridTankBuffWeight: 0.35,
        uniqueSupportBonus: 0.10,
        hypercarryFunnelBonus: 1.18,
        dpsShareFactors: [0.00, 1.00, 0.78, 0.64, 0.56],
        supportPersonalDpsFactor: 0.55,
        tankPersonalDpsFactor: 0.40,
      },
      wb_morroc: {
        labelPt: 'WB: Morroc',
        labelEn: 'WB: Morroc',
        burstWeight: 1.28,
        sustainedWeight: 1.30,
        ascensionBonusWeight: 1.45,
        supportUptimeBonus: 1.42,
        supportStackOnDps: [1.00, 1.55, 2.35, 3.55],
        hybridTankBuffWeight: 0.35,
        uniqueSupportBonus: 0.10,
        hypercarryFunnelBonus: 1.18,
        dpsShareFactors: [0.00, 1.00, 0.78, 0.64, 0.56],
        supportPersonalDpsFactor: 0.55,
        tankPersonalDpsFactor: 0.40,
      },
      guild_boss: {
        labelPt: 'Boss do Cla',
        labelEn: 'Guild Boss',
        burstWeight: 1.26,
        sustainedWeight: 1.28,
        ascensionBonusWeight: 1.40,
        supportUptimeBonus: 1.40,
        supportStackOnDps: [1.00, 1.55, 2.35, 3.55],
        hybridTankBuffWeight: 0.35,
        uniqueSupportBonus: 0.10,
        hypercarryFunnelBonus: 1.16,
        dpsShareFactors: [0.00, 1.00, 0.78, 0.64, 0.56],
        supportPersonalDpsFactor: 0.55,
        tankPersonalDpsFactor: 0.40,
      },
      covil: {
        labelPt: 'Covil',
        labelEn: 'Lair',
        baseKillsPerHour: 190,
        scoreToKillsFactor: 0.42,
        zenyPerKill: 130,
        expValuePerKill: 45,
        materialValuePerKill: 75,
        potionCostPerHour: 3600,
        afkCompraCostPerHour: 2100,
      },
      abismo: {
        labelPt: 'Abismo',
        labelEn: 'Abyss',
        baseDepthThreat: 260,
        threatPerDepth: 48,
        mitigationWeight: 1.40,
        sustainedDpsWeight: 1.15,
        depthPenaltyPerLevel: 0.015,
        wipePenaltyWeight: 2.00,
      },
    },
    // Explicit provenance table: documents what comes from save v3 vs official Wiki/Builder vs simulation approximation.
    formulaProvenance: [
      {
        key: 'awakening',
        source: 'wiki_official',
        confidence: 'high',
        pt: 'Despertar ☆0-☆10 (+8%/estrela) multiplicando atributos base, afixos aninhados e carga dos arquetipos.',
        en: 'Awakening ☆0-☆10 (+8%/star) scaling base stats, nested affixes, and archetype channel fill.',
      },
      {
        key: 'nestedAffixes',
        source: 'save_v3',
        confidence: 'high',
        pt: 'Afixos aninhados lidos do save v3 (dot_mastery, buff_pot, guard_mastery, ele_mastery, combo_mastery, red_geral, dmg_red, ele_*, crit, critdmg, atk_pct, matk_pct, hp_pct, cdr).',
        en: 'Nested affixes read directly from v3 save (dot_mastery, buff_pot, guard_mastery, ele_mastery, combo_mastery, red_geral, dmg_red, ele_*, crit, critdmg, atk_pct, matk_pct, hp_pct, cdr).',
      },
      {
        key: 'equip10Slots',
        source: 'save_v3',
        confidence: 'high',
        pt: '10 slots canonicos (rightHand..acc2) + avaliacao em par acc1/acc2 com hard veto em matFav (item e raiz save.matFav), minRefineProtect e quarentena. Slot/categoria inferidos via aegis/kind quando ausentes (confianca media sem stats embutidos).',
        en: '10 canonical slots (rightHand..acc2) + pairwise acc1/acc2 evaluation with matFav veto (item and save.matFav), minRefineProtect, and quarantine. Slot/category inferred via aegis/kind when absent (medium confidence without inline stats).',
      },
      {
        key: 'gemsAndCards',
        source: 'save_v3',
        confidence: 'medium',
        pt: 'Gemas e cartas lidas do save v3 (equipadas + inventario em chunks de 256); custo de remocao/troca usa aproximacao quando ausente no save.',
        en: 'Gems and cards read from v3 save (equipped + 256-chunk inventory); removal/swap costs use simulation approximation when absent from save.',
      },
      {
        key: 'ascensionNodes',
        source: 'save_v3',
        confidence: 'high',
        pt: 'Nos de ascensao da conta (save.ascension) e do heroi (rc_*, sz_*, lethal, slayer, bulwark, endure, greed, fortune, packlord, attune, regency, sentinel) somados fora do teto do arquetipo.',
        en: 'Account-level (save.ascension) and hero ascension nodes (rc_*, sz_*, lethal, slayer, bulwark, endure, greed, fortune, packlord, attune, regency, sentinel) applied outside archetype channel cap.',
      },
      {
        key: 'sixArchetypes',
        source: 'wiki_official',
        confidence: 'high',
        pt: 'Os 6 Arquetipos oficiais (Alcateia 630%, Harmonia 580%, Regencia 520%, Letalidade 930%, Sentinela 960%, Encadear 500%) com piso 40 / teto 130 nos atributos distribuidos. Apenas arquetipos ofensivos escalam DPS; Sentinela escala apenas EHP/sobrevivencia; Regencia escala amplificacao de buffs.',
        en: 'Official 6 Archetypes (Pack 630%, Harmony 580%, Regency 520%, Lethality 930%, Sentinel 960%, Chain 500%) with floor 40 / cap 130 on distributed stats. Only offensive archetypes scale DPS; Sentinel scales EHP/survival only; Regency scales party buff amplification.',
      },
      {
        key: 'partyVsSelfBuffs',
        source: 'wiki_official',
        confidence: 'medium',
        pt: 'No WB/Boss, suportes dedicados tem peso 1.0 no empilhamento de buffs (com bonus de Regencia); Tank com buff hibrido (ex.: PA_GOSPEL) tem peso fracionado (0.35) e menor DPS base. Self-buffs ficam individuais.',
        en: 'In WB/Boss, dedicated supports carry 1.0 buff-stack weight (plus Regency amplification); hybrid-buff Tanks (e.g., PA_GOSPEL) carry fractional weight (0.35) and lower base DPS. Self-buffs remain individual.',
      },
      {
        key: 'liveContentAndBossRotation',
        source: 'wiki_official',
        confidence: 'medium',
        pt: 'Boss do dia (WB Freya vs. WB Morroc vs. Boss do Cla), andar travado da Torre de Thanatos e camada do Abismo lidos do save v3/DOM (prioridade) com GET publico anonimo somente-leitura em /wiki (credentials: omit, cache diario, sem cookies/auth/UUID) e fallback local com flag stale.',
        en: 'Daily boss (WB Freya vs. WB Morroc vs. Guild Boss), stuck Thanatos Tower floor, and Abyss depth read from save v3/DOM (priority) with anonymous read-only public GET to /wiki (credentials: omit, daily cache, no cookies/auth/UUID) and stale-flagged local fallback.',
      },
      {
        key: 'targetAndModeScaling',
        source: 'simulation_approx',
        confidence: 'medium',
        pt: 'Ranking dps_first sem vies artificial de Tank nos 6 conteudos (wb_freya, wb_morroc, guild_boss, torre, abismo, covil). Escalonamento por elemento/raca/tamanho do chefe, alvos (1..50), ameaca da Torre, custo/h do Covil e mitigacao do Abismo.',
        en: 'dps_first ranking without artificial Tank bias across all 6 contents (wb_freya, wb_morroc, guild_boss, torre, abismo, covil). Boss element/race/size scaling, target count (1..50), Tower threat, Lair net/h, and Abyss mitigation.',
      },
      {
        key: 'ehpAndWipeModel',
        source: 'simulation_approx',
        confidence: 'medium',
        pt: 'Modelo de EHP/risco de wipe combinando HP, DEF, MDEF, red_geral, dmg_red, guard_mastery, res. elemental, bulwark/endure, Sentinela e telemetria local de mortes/wipes.',
        en: 'EHP/wipe risk model combining HP, DEF, MDEF, red_geral, dmg_red, guard_mastery, elemental res, bulwark/endure, Sentinel, and local death/wipe telemetry.',
      },
      {
        key: 'abyssAndPesadeloGuideRules',
        source: 'wiki_official',
        confidence: 'high',
        pt: 'Regras oficiais de Abismo e Pesadelo (4 mapas x 3 dificuldades: normal, pesadelo, abismo). Regra especial vale SOMENTE no Abismo (Sem Pocoes em magma_3, Enxame em varmundt_1, Nevoa em rudus_3, Couraca Arcana em verus_3), com Provas no Pesadelo, requisitos (4x175 + 30 MVPs no Normal + 3a classe), Vigor 1h/dia (00:00 BRT) e deteccao do veredito oficial do DOM.',
        en: 'Official Abyss & Nightmare rules (4 maps x 3 difficulties: normal, pesadelo, abismo). Special map rule applies ONLY in Abyss (No Potions in magma_3, Swarm in varmundt_1, Mist in rudus_3, Arcane Shell in verus_3), Nightmare trials, unlock gates (4x175 + 30 Normal MVP wins + 3rd class), 1h/day Vigor (00:00 BRT), and live DOM verdict detection.',
      },
      {
        key: 'guildBossFourTypes',
        source: 'wiki_official',
        confidence: 'medium',
        pt: 'Os 4 tipos dinamicos de Boss do Cla (Igneo/Bruto, Sombrio/Morto-Vivo, Celestial/Anjo, Arcano/Dragao) com deteccao ao vivo via save v3/DOM, fallback de GET publico anonimo em /wiki (credentials: omit, cache diario) e seletor manual de contingencia por perfil.',
        en: '4 dynamic Guild Boss types (Infernal/Brute, Umbral/Undead, Celestial/Angel, Arcane/Dragon) detected live via save v3/DOM, anonymous public GET fallback on /wiki (credentials: omit, daily cache), and per-profile manual fallback selector.',
      },
      {
        key: 'survivalHardGate',
        source: 'wiki_official',
        confidence: 'high',
        pt: 'Hard-gate de sobrevivencia antes do ranking DPS-first: preserva Tank elegivel em risco de wipe, frontlineBreak ou gap de EHP/mitigacao; survivalVerdict unico alimenta topo, GAP, Por que este time? e Matriz sem contradicoes.',
        en: 'Survival hard-gate before DPS-first ranking: preserves an eligible Tank on wipe risk, frontlineBreak, or EHP/mitigation gap; single survivalVerdict feeds top strip, GAP, Why this team?, and Matrix without contradictions.',
      },
    ],
  };

  const CONTENT_MODE_ORDER = ['wb_freya', 'wb_morroc', 'guild_boss', 'torre', 'abismo', 'covil'];

  const ABYSS_DIFFICULTIES = ['normal', 'pesadelo', 'abismo'];
  const ABYSS_MAP_ORDER = ['magma_3', 'varmundt_1', 'rudus_3', 'verus_3'];
  const ABYSS_GLOBAL_RULES = {
    unlockMinHeroes175: 4,
    unlockMvpKillsNormal: 30,
    pesadeloLevelMin: 150,
    pesadeloLevelMax: 175,
    abismoRequiredLevel: 175,
    abismoRequiredHeroes: 4,
    requiresThirdClass: true,
    liveCombatOnly: true,
    reviveDelaySec: 30,
    reviveHpFraction: 0.5,
    vigorFreeMinutesPerDay: 60,
    vigorResetLabelPt: '00:00 (Brasilia)',
    vigorResetLabelEn: '00:00 (Brasilia)',
    vigorMaxBuyZeny: 2,
    vigorMaxBuyCoupons: 1,
    vigorExtraMinutesPerBuy: 60,
    achievementsTotal: 18,
    verifyingTextPattern: /verificando a sua party/i,
    failingTextPattern: /a sua party ainda n[aã]o aguenta esta dificuldade/i,
  };

  const ABYSS_MAP_CATALOG = {
    magma_3: {
      id: 'magma_3',
      officialMapId: 'mag_dun03',
      labelPt: 'Magma 3 (mag_dun03)',
      labelEn: 'Magma 3 (mag_dun03)',
      mvpPt: 'Despair God Morroc',
      mvpEn: 'Despair God Morroc',
      saveMapAliases: ['magma_3', 'magma3', 'mag_dun03', 'magmadun03'],
      commonMobs: ['Rigid Sky Deleter', 'Rigid Earth Deleter', 'Rigid Kaho', 'Rigid Explosion'],
      specialRuleNamePt: 'Sem Pocoes',
      specialRuleNameEn: 'No Potions',
      specialRulePt: 'Pocoes (0%) e roubo de vida reduzidos (10%); cura do suporte (75%) segura a party.',
      specialRuleEn: 'Potions (0%) and lifesteal reduced (10%); Support heal (75%) keeps the party alive.',
      trialNamePt: 'Prova da Chama',
      trialNameEn: 'Trial of Flame',
      trialDescPt: 'Gastar 55 min de Vigor sem a party inteira cair (pausar/trocar dia nao zera; wipe zera).',
      trialDescEn: 'Spend 55 min of Vigor without a full party wipe (pausing/day change keeps progress; wipe resets).',
      trialGoal: 55,
      trialUnitPt: 'min',
      trialUnitEn: 'min',
      focusTag: 'sustain_ab',
      recPt: 'Exige Suporte/Arcebispo com cura para segurar a party sem depender de pocoes.',
      recEn: 'Requires Support/Arch Bishop healing to hold the party without relying on potions.',
    },
    varmundt_1: {
      id: 'varmundt_1',
      officialMapId: 'ba_2whs01',
      labelPt: 'Varmundt 1 (ba_2whs01)',
      labelEn: 'Varmundt 1 (ba_2whs01)',
      mvpPt: 'Ifrit',
      mvpEn: 'Ifrit',
      saveMapAliases: ['varmundt_1', 'varmundt1', 'ba_2whs01', 'var_01', 'var01'],
      commonMobs: ['Broken Cleaning Robot Ω', 'Mutant Dolor', 'Mutant Twin Caput', 'Ashen Goat'],
      specialRuleNamePt: 'Enxame',
      specialRuleNameEn: 'Swarm',
      specialRulePt: 'Hordas de monstros pequenos; exige tanque forte.',
      specialRuleEn: 'Hordes of small monsters; requires a strong tank.',
      trialNamePt: 'Prova da Horda',
      trialNameEn: 'Trial of the Horde',
      trialDescPt: 'Derrotar 50.000 monstros.',
      trialDescEn: 'Defeat 50,000 monsters.',
      trialGoal: 50000,
      trialUnitPt: 'monstros',
      trialUnitEn: 'monsters',
      focusTag: 'tank_swarm',
      recPt: 'Inclua Tank forte (ex.: Guardiao Real) + DPS em area para segurar o enxame.',
      recEn: 'Include a strong Tank (e.g., Royal Guard) + AoE DPS to hold the swarm.',
    },
    rudus_3: {
      id: 'rudus_3',
      officialMapId: 'sp_rudus3',
      labelPt: 'Rudus 3 (sp_rudus3)',
      labelEn: 'Rudus 3 (sp_rudus3)',
      mvpPt: 'Faceworm Queen',
      mvpEn: 'Faceworm Queen',
      saveMapAliases: ['rudus_3', 'rudus3', 'sp_rudus3', 'rud_03', 'rud03'],
      commonMobs: ['Mutant Twin Caput', 'Mutant Dolor', 'Ashen Goat', 'Exploration Rover'],
      specialRuleNamePt: 'Nevoa',
      specialRuleNameEn: 'Mist',
      specialRulePt: 'Engole muitos golpes fisicos e criticos; magia sempre acerta.',
      specialRuleEn: 'Swallows many physical hits and crits; magic always hits.',
      trialNamePt: 'Prova da Nevoa',
      trialNameEn: 'Trial of Mist',
      trialDescPt: 'Derrotar 300 MVPs.',
      trialDescEn: 'Defeat 300 MVPs.',
      trialGoal: 300,
      trialUnitPt: 'MVPs',
      trialUnitEn: 'MVPs',
      focusTag: 'magic_dps',
      recPt: 'Priorize dano magico (Arcano, Feiticeiro, INT) — golpes fisicos/criticos perdem muito dano.',
      recEn: 'Prioritize magic DPS (Warlock, Sorcerer, INT-based) — physical/crit hits lose heavy damage.',
    },
    verus_3: {
      id: 'verus_3',
      officialMapId: 'verus03',
      labelPt: 'Verus 3 (verus03)',
      labelEn: 'Verus 3 (verus03)',
      mvpPt: 'Detardeurus',
      mvpEn: 'Detardeurus',
      saveMapAliases: ['verus_3', 'verus3', 'verus03', 'ver_03', 'ver03'],
      commonMobs: ['Exploration Rover', 'Mutant Dolor', 'Mutant Twin Caput', 'Ashen Goat'],
      specialRuleNamePt: 'Couraca Arcana',
      specialRuleNameEn: 'Arcane Shell',
      specialRulePt: 'Tudo Grande e blindado contra magia; pede dano fisico.',
      specialRuleEn: 'Everything is Large and shielded against magic; requires physical damage.',
      trialNamePt: 'Prova da Couraca',
      trialNameEn: 'Trial of the Shell',
      trialDescPt: 'Derrotar 1.500 monstros numa so investida sem a party inteira cair.',
      trialDescEn: 'Defeat 1,500 monsters in a single run without a full party wipe.',
      trialGoal: 1500,
      trialUnitPt: 'monstros',
      trialUnitEn: 'monsters',
      focusTag: 'physical_dps',
      recPt: 'Priorize dano fisico (Cavaleiro Runico, Sentinela, Sicario, Shura, Mecanico) e bonus Grande.',
      recEn: 'Prioritize physical DPS (Rune Knight, Ranger, GX, Sura, Mechanic) and Large bonus.',
    },
  };

  const COVIL_BOSS_ORDER = ['covil_baphomet', 'covil_beelzebub', 'covil_gopinich', 'covil_abyss_knight'];
  const COVIL_BOSS_CATALOG = {
    covil_baphomet: { id: 'covil_baphomet', labelPt: 'Covil do Baphomet', labelEn: 'Baphomet Lair', element: 'shadow', race: 'demon', size: 'large' },
    covil_beelzebub: { id: 'covil_beelzebub', labelPt: 'Covil do Belzebu', labelEn: 'Beelzebub Lair', element: 'ghost', race: 'demon', size: 'large' },
    covil_gopinich: { id: 'covil_gopinich', labelPt: 'Covil do Gopinich', labelEn: 'Gopinich Lair', element: 'earth', race: 'brute', size: 'large' },
    covil_abyss_knight: { id: 'covil_abyss_knight', labelPt: 'Covil do Cavaleiro do Abismo', labelEn: 'Abysmal Knight Lair', element: 'shadow', race: 'demihuman', size: 'large' },
  };

  const IN_GAME_DECK_MAX = 10;
  const IN_GAME_DECK_CATALOG = [
    { deckId: 'wb_morroc', mode: 'wb_morroc', deckName: 'Oti Morroc', labelPt: 'SATAN MOROCC', labelEn: 'SATAN MOROCC', subPt: 'Chefe Mundial', subEn: 'World Boss' },
    { deckId: 'wb_freya', mode: 'wb_freya', deckName: 'Oti Freyja', labelPt: 'TWISTED GOD FREYJA', labelEn: 'TWISTED GOD FREYJA', subPt: 'Chefe Mundial', subEn: 'World Boss' },
    { deckId: 'gb_fire_brute', mode: 'guild_boss', guildBossTypeId: 'gb_fire_brute', deckName: 'Oti Pyuriel', labelPt: 'PYURIEL, O ESTUDANTE FURIOSO', labelEn: 'PYURIEL, FURIOUS STUDENT', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_holy_angel', mode: 'guild_boss', guildBossTypeId: 'gb_holy_angel', deckName: 'Oti Daehyun', labelPt: 'DAEHYUN, O GENERAL', labelEn: 'DAEHYUN, THE GENERAL', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_undead_shadow', mode: 'guild_boss', guildBossTypeId: 'gb_undead_shadow', deckName: 'Oti Kades', labelPt: 'KADES, O GUARDIAO SOMBRIO', labelEn: 'KADES, SHADOW GUARDIAN', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_arcane_dragon', mode: 'guild_boss', guildBossTypeId: 'gb_arcane_dragon', deckName: 'Oti Gioia', labelPt: 'GIOIA', labelEn: 'GIOIA', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'torre', mode: 'torre', deckName: 'Oti Torre', labelPt: 'Torre de Thanatos', labelEn: 'Thanatos Tower', subPt: 'andares mais altos', subEn: 'highest floors' },
    { deckId: 'covil_baphomet', mode: 'covil', covilId: 'covil_baphomet', deckName: 'Oti Baphomet', labelPt: 'Covil do Baphomet', labelEn: 'Baphomet Lair', subPt: '1 deck: time da fase 3', subEn: '1 deck: phase 3 team' },
    { deckId: 'covil_beelzebub', mode: 'covil', covilId: 'covil_beelzebub', deckName: 'Oti Belzebu', labelPt: 'Covil do Belzebu', labelEn: 'Beelzebub Lair', subPt: '1 deck: time da fase 3', subEn: '1 deck: phase 3 team' },
    { deckId: 'covil_gopinich', mode: 'covil', covilId: 'covil_gopinich', deckName: 'Oti Gopinich', labelPt: 'Covil do Gopinich', labelEn: 'Gopinich Lair', subPt: '1 deck: time da fase 3', subEn: '1 deck: phase 3 team' },
    { deckId: 'covil_abyss_knight', mode: 'covil', covilId: 'covil_abyss_knight', deckName: 'Oti Cav. Abismo', labelPt: 'Covil do Cavaleiro do Abismo', labelEn: 'Abysmal Knight Lair', subPt: '1 deck: time da fase 3', subEn: '1 deck: phase 3 team' },
  ];

  const WHO_GOES_MODES = ['current_party', 'pick_heroes', 'best_comp'];

  const GUILD_BOSS_TYPE_ORDER = ['gb_fire_brute', 'gb_undead_shadow', 'gb_holy_angel', 'gb_arcane_dragon'];

  const GUILD_BOSS_TYPES = {
    gb_fire_brute: {
      typeId: 'gb_fire_brute',
      labelPt: 'Pyuriel (Fogo)',
      labelEn: 'Pyuriel (Fire)',
      namePt: 'Pyuriel, o Estudante Furioso',
      nameEn: 'Pyuriel, the Furious Student',
      element: 'fire',
      elementLabelPt: 'Fogo',
      elementLabelEn: 'Fire',
      race: 'brute',
      raceLabelPt: 'Bruto',
      raceLabelEn: 'Brute',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['water'],
      weakLabelPt: 'Agua (175%)',
      weakLabelEn: 'Water (175%)',
      resists: ['fire'],
      defaultTargets: 1,
      mechanicsPt: 'Dano de Fogo contra o grupo — priorize 1 DPS + 3 Suportes, dano Agua/Bruto/Grande e resistencia a Fogo.',
      mechanicsEn: 'Fire bursts against the party — prioritize 1 DPS + 3 Supports, Water/Brute/Large bonuses, and Fire resist.',
      raceKeys: ['raca_bruto', 'raca_brute', 'rc_brute'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_agua', 'ele_water'],
      resistKeys: ['ele_fogo', 'ele_fire'],
      aliases: ['pyuriel', 'ifrit', 'eddga', 'edgga', 'kasa', 'igneo', 'fogo', 'bruto', 'fire', 'brute'],
    },
    gb_undead_shadow: {
      typeId: 'gb_undead_shadow',
      labelPt: 'Kades (Sombrio)',
      labelEn: 'Kades (Shadow)',
      namePt: 'Kades, o Guardiao Sombrio',
      nameEn: 'Kades, the Shadow Guardian',
      element: 'undead',
      elementLabelPt: 'Morto-Vivo / Sombra',
      elementLabelEn: 'Undead / Shadow',
      race: 'undead',
      raceLabelPt: 'Morto-Vivo',
      raceLabelEn: 'Undead',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['holy', 'fire'],
      weakLabelPt: 'Sagrado / Fogo (175%)',
      weakLabelEn: 'Holy / Fire (175%)',
      resists: ['shadow', 'poison', 'undead'],
      defaultTargets: 1,
      mechanicsPt: 'Ataques de Sombra/Morto-Vivo — priorize 1 DPS + 3 Suportes, dano Sagrado/Fogo, Morto-Vivo/Grande.',
      mechanicsEn: 'Shadow/Undead attacks — prioritize 1 DPS + 3 Supports, Holy/Fire damage, Undead/Large bonuses.',
      raceKeys: ['raca_morto', 'raca_undead', 'rc_undead', 'raca_demonio', 'rc_demon'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_sagrado', 'ele_holy', 'ele_fogo', 'ele_fire'],
      resistKeys: ['ele_sombra', 'ele_shadow', 'ele_veneno', 'ele_poison'],
      aliases: ['kades', 'dracula', 'dark lord', 'osiris', 'baphomet', 'sombrio', 'morto-vivo', 'undead', 'shadow'],
    },
    gb_holy_angel: {
      typeId: 'gb_holy_angel',
      labelPt: 'Daehyun (General)',
      labelEn: 'Daehyun (General)',
      namePt: 'Daehyun, o General',
      nameEn: 'Daehyun, the General',
      element: 'holy',
      elementLabelPt: 'Sagrado',
      elementLabelEn: 'Holy',
      race: 'angel',
      raceLabelPt: 'Anjo',
      raceLabelEn: 'Angel',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['shadow'],
      weakLabelPt: 'Sombra (175%)',
      weakLabelEn: 'Shadow (175%)',
      resists: ['holy'],
      defaultTargets: 1,
      mechanicsPt: 'Rajadas Sagradas em chefe Grande — priorize 1 DPS + 3 Suportes, dano Sombra e bonus Anjo/Grande.',
      mechanicsEn: 'Holy bursts on a Large boss — prioritize 1 DPS + 3 Supports, Shadow damage, and Angel/Large bonuses.',
      raceKeys: ['raca_anjo', 'raca_angel', 'rc_angel'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_sombra', 'ele_shadow', 'ele_dark'],
      resistKeys: ['ele_sagrado', 'ele_holy'],
      aliases: ['daehyun', 'valkyrie', 'randgris', 'celestial', 'anjo', 'sagrado', 'angel', 'holy'],
    },
    gb_arcane_dragon: {
      typeId: 'gb_arcane_dragon',
      labelPt: 'Gioia (Arcano)',
      labelEn: 'Gioia (Arcane)',
      namePt: 'Gioia',
      nameEn: 'Gioia',
      element: 'ghost',
      elementLabelPt: 'Fantasma',
      elementLabelEn: 'Ghost',
      race: 'dragon',
      raceLabelPt: 'Dragao',
      raceLabelEn: 'Dragon',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['ghost', 'water', 'earth'],
      weakLabelPt: 'Fantasma / Elemental (150%+)',
      weakLabelEn: 'Ghost / Elemental (150%+)',
      resists: ['neutral'],
      defaultTargets: 1,
      mechanicsPt: 'Resiste a dano Neutro — priorize 1 DPS + 3 Suportes, dano Fantasma/Elemental e bonus Dragao/Grande.',
      mechanicsEn: 'Resists Neutral damage — prioritize 1 DPS + 3 Supports, Ghost/Elemental damage, and Dragon/Large bonuses.',
      raceKeys: ['raca_dragao', 'raca_dragon', 'rc_dragon'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_fantasma', 'ele_ghost', 'ele_agua', 'ele_water'],
      resistKeys: ['ele_neutro', 'ele_neutral'],
      aliases: ['gioia', 'detardeurus', 'nidhogg', 'ktullanux', 'beelzebub', 'dragao', 'dragon', 'arcano', 'fantasma', 'ghost'],
    },
  };

  function detectGuildBossTypeFromText(rawText) {
    const txt = String(rawText || '').trim().toLowerCase();
    if (!txt) return '';
    for (let i = 0; i < GUILD_BOSS_TYPE_ORDER.length; i++) {
      const id = GUILD_BOSS_TYPE_ORDER[i];
      if (txt.includes(id)) return id;
    }
    for (let i = 0; i < GUILD_BOSS_TYPE_ORDER.length; i++) {
      const id = GUILD_BOSS_TYPE_ORDER[i];
      const spec = GUILD_BOSS_TYPES[id];
      for (let j = 0; j < spec.aliases.length; j++) {
        if (txt.includes(spec.aliases[j])) return id;
      }
    }
    return '';
  }

  function getGuildBossOverrideStorageKey() {
    return `${STORAGE_KEYS.guildBossOverridePrefix}${getProfileId()}`;
  }

  function getGuildBossOverride() {
    const fromCfg = typeof PROFILE_CONFIG !== 'undefined' && PROFILE_CONFIG && PROFILE_CONFIG.guildBossOverride;
    const raw = String(fromCfg || lsGet(getGuildBossOverrideStorageKey(), 'auto') || 'auto').trim().toLowerCase();
    return GUILD_BOSS_TYPES[raw] ? raw : 'auto';
  }

  function setGuildBossOverride(typeId) {
    const raw = String(typeId || 'auto').trim().toLowerCase();
    const norm = GUILD_BOSS_TYPES[raw] ? raw : 'auto';
    if (typeof PROFILE_CONFIG !== 'undefined' && PROFILE_CONFIG) {
      PROFILE_CONFIG.guildBossOverride = norm;
      lsSet(getProfileConfigStorageKey(), PROFILE_CONFIG);
    }
    lsSet(getGuildBossOverrideStorageKey(), norm);
    invalidateSimCaches();
    if (STATE.save) {
      readLiveContentState(STATE.save);
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
      recordRefreshSnapshot(STATE.lastSimulation, STATE.lastContentMatrix, true);
    }
    scheduleRender();
    return norm;
  }

  const BOSS_PROFILES = {
    wb_freya: {
      id: 'wb_freya',
      namePt: 'Twisted God Freyja',
      nameEn: 'Twisted God Freyja',
      element: 'holy',
      elementLabelPt: 'Sagrado',
      elementLabelEn: 'Holy',
      race: 'angel',
      raceLabelPt: 'Anjo',
      raceLabelEn: 'Angel',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['shadow'],
      weakLabelPt: 'Sombra (175%)',
      weakLabelEn: 'Shadow (175%)',
      resists: ['holy'],
      defaultTargets: 1,
      mechanicsPt: 'Dano Sagrado em alvo unico com picos altos — favorece Hypercarry (1 DPS + 3 Suportes) e bonus vs. Anjo/Grande/Sombra.',
      mechanicsEn: 'Single-target heavy Holy bursts — favors Hypercarry (1 DPS + 3 Supports) and vs. Angel/Large/Shadow bonuses.',
      raceKeys: ['raca_anjo', 'raca_angel', 'rc_angel'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_sombra', 'ele_shadow', 'ele_dark'],
      resistKeys: ['ele_sagrado', 'ele_holy'],
      source: 'wiki_official',
    },
    wb_morroc: {
      id: 'wb_morroc',
      namePt: 'Satan Morocc',
      nameEn: 'Satan Morocc',
      element: 'shadow',
      elementLabelPt: 'Sombra',
      elementLabelEn: 'Shadow',
      race: 'demon',
      raceLabelPt: 'Demonio',
      raceLabelEn: 'Demon',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['holy'],
      weakLabelPt: 'Sagrado (175%)',
      weakLabelEn: 'Holy (175%)',
      resists: ['shadow', 'poison'],
      defaultTargets: 3,
      mechanicsPt: 'Invoca servos (Encarnacoes) e lanca Fogo/Sombra/Terra — recebe 175% Sagrado; priorize Sagrado/Demonio/Grande e cleave.',
      mechanicsEn: 'Summons Incarnations and casts Fire/Shadow/Earth — takes 175% Holy; prioritize Holy/Demon/Large and cleave.',
      raceKeys: ['raca_demonio', 'raca_demon', 'rc_demon'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_sagrado', 'ele_holy'],
      resistKeys: ['ele_sombra', 'ele_shadow', 'ele_veneno', 'ele_poison'],
      source: 'wiki_official',
    },
    guild_boss: {
      id: 'guild_boss',
      namePt: 'Boss do Cla (Diario)',
      nameEn: 'Guild Boss (Daily)',
      element: 'neutral',
      elementLabelPt: 'Neutro',
      elementLabelEn: 'Neutral',
      race: 'boss',
      raceLabelPt: 'Chefe',
      raceLabelEn: 'Boss',
      size: 'large',
      sizeLabelPt: 'Grande',
      sizeLabelEn: 'Large',
      weakTo: ['holy', 'fire'],
      weakLabelPt: 'Variavel (cheque rotacao)',
      weakLabelEn: 'Varies (check rotation)',
      resists: [],
      defaultTargets: 1,
      mechanicsPt: 'Chefe diario do cla — priorize 1 DPS + 3 Suportes, dano em Chefe (chefe), tamanho Grande e resistencia ao elemento do dia.',
      mechanicsEn: 'Daily guild boss — prioritize 1 DPS + 3 Supports, Boss affix (chefe), Large size, and today’s elemental resist.',
      raceKeys: ['raca_demonio', 'raca_bruto', 'raca_morto', 'rc_demon', 'rc_brute', 'rc_undead'],
      sizeKeys: ['tam_grande', 'tam_large', 'sz_large'],
      weakKeys: ['ele_sagrado', 'ele_holy', 'ele_fogo', 'ele_fire'],
      resistKeys: [],
      source: 'preset',
    },
  };

  function isWbLikeMode(mode) {
    const m = String(mode || '').toLowerCase();
    return m === 'wb' || m === 'wb_freya' || m === 'wb_morroc' || m === 'guild_boss';
  }

  function getActiveContentBossProfile(mode, targetNumOpt) {
    const m = String(mode || '').toLowerCase();
    let base = null;
    if (m === 'wb_freya') base = Object.assign({}, BOSS_PROFILES.wb_freya);
    else if (m === 'wb_morroc') base = Object.assign({}, BOSS_PROFILES.wb_morroc);
    else if (m === 'guild_boss') {
      const liveGb = STATE && STATE.liveContentState && STATE.liveContentState.guildBoss;
      const fallbackTypeId = (liveGb && liveGb.typeId && GUILD_BOSS_TYPES[liveGb.typeId])
        ? liveGb.typeId
        : GUILD_BOSS_TYPE_ORDER[new Date().getUTCDate() % GUILD_BOSS_TYPE_ORDER.length];
      const baseType = GUILD_BOSS_TYPES[fallbackTypeId] || GUILD_BOSS_TYPES.gb_fire_brute;
      base = liveGb && liveGb.namePt
        ? Object.assign({}, BOSS_PROFILES.guild_boss, baseType, liveGb)
        : Object.assign({}, BOSS_PROFILES.guild_boss, baseType, { detectionMode: 'pending_detection', source: 'preset' });
    } else if (m === 'wb') {
      const activeWb = (STATE && STATE.liveContentState && STATE.liveContentState.activeWorldBoss) || 'wb_morroc';
      base = Object.assign({}, BOSS_PROFILES[activeWb] || BOSS_PROFILES.wb_morroc);
    }

    const catTarget = resolveCatalogTargetProfile(m, targetNumOpt !== undefined ? targetNumOpt : getTarget());
    if (catTarget) {
      if (!base) {
        return Object.assign({}, catTarget, {
          namePt: catTarget.name,
          nameEn: catTarget.name,
          raceKeys: catTarget.race ? [`raca_${catTarget.race}`] : [],
          sizeKeys: catTarget.size ? [`tam_${catTarget.size}`] : [],
          weakKeys: catTarget.weakKeys || [],
          resistKeys: catTarget.resistKeys || [],
        });
      }
      const overlaid = Object.assign({}, base, {
        hp: catTarget.hp || base.hp,
        def: catTarget.def !== undefined ? catTarget.def : base.def,
        mdef: catTarget.mdef !== undefined ? catTarget.mdef : base.mdef,
        element: catTarget.element || base.element,
        race: catTarget.race || base.race,
        size: catTarget.size || base.size,
        catalogSource: 'normalized_catalog',
        catalogTargetId: catTarget.id,
      });
      if (catTarget.race && (!Array.isArray(overlaid.raceKeys) || overlaid.raceKeys.length === 0)) {
        overlaid.raceKeys = [`raca_${catTarget.race}`];
      }
      if (catTarget.size && (!Array.isArray(overlaid.sizeKeys) || overlaid.sizeKeys.length === 0)) {
        overlaid.sizeKeys = [`tam_${catTarget.size}`];
      }
      return overlaid;
    }
    return base;
  }

  const FORMULA_PROVENANCE = BALANCE_CONFIG.formulaProvenance;

  // ------------------------------------------------------- Bounded Ring Buffer
  function createRingBuffer(maxSize, initialItems) {
    const cap = Math.max(1, Number(maxSize) || 32);
    const items = Array.isArray(initialItems) ? initialItems.slice(-cap) : [];
    return {
      push(entry) {
        items.push(entry);
        while (items.length > cap) items.shift();
      },
      getAll() {
        return items.slice();
      },
      clear() {
        items.length = 0;
      },
      size() {
        return items.length;
      },
      capacity() {
        return cap;
      },
    };
  }

  // --------------------------------------------------------- Lifecycle & Utils
  const ACTIVE_INTERVALS = new Set();
  const ACTIVE_TIMEOUTS = new Set();
  const CLEANUP_FNS = [];

  function lsGet(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function lsSet(key, value) {
    try {
      // Hard read-only boundary: NEVER write to the game's save keys.
      if (String(key || '').startsWith(SAVE_PREFIX)) return false;
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  const ERROR_RING = createRingBuffer(RING_LIMITS.errors);
  const DRIFT_RING = createRingBuffer(RING_LIMITS.drift, lsGet(STORAGE_KEYS.driftLog, []));
  const ACTION_HISTORY_RING = createRingBuffer(RING_LIMITS.history, lsGet(STORAGE_KEYS.actionHistory, []));
  const EXECUTION_LOG_RING = createRingBuffer(RING_LIMITS.executionLog);
  const COMBAT_TELEMETRY_RING = createRingBuffer(RING_LIMITS.combatTelemetry);
  let combatTelemetryHydratedProfile = '';

  function getCombatTelemetryStorageKey() {
    return `${STORAGE_KEYS.combatTelemetryPrefix}${getProfileId()}`;
  }

  function getDailyRotationStorageKey() {
    return `${STORAGE_KEYS.dailyRotationPrefix}${getProfileId()}`;
  }

  function getUtcDateKey() {
    const d = new Date();
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function readLiveContentState(save) {
    const dateKey = getUtcDateKey();
    const cachedRot = lsGet(getDailyRotationStorageKey(), null);
    const cacheValidToday = !!(cachedRot && cachedRot.dateKey === dateKey);
    const dayParity = new Date().getUTCDate() % 2 === 0;

    let activeWorldBoss = (cacheValidToday && (cachedRot.activeWorldBoss === 'wb_freya' || cachedRot.activeWorldBoss === 'wb_morroc'))
      ? cachedRot.activeWorldBoss
      : (dayParity ? 'wb_freya' : 'wb_morroc');
    let worldBossSource = cacheValidToday ? (cachedRot.source || 'cache') : 'preset';

    const gbOverride = getGuildBossOverride();
    const defaultGbTypeId = GUILD_BOSS_TYPE_ORDER[new Date().getUTCDate() % GUILD_BOSS_TYPE_ORDER.length];
    let guildBossTypeId = (cacheValidToday && cachedRot.guildBoss && GUILD_BOSS_TYPES[cachedRot.guildBoss.typeId])
      ? cachedRot.guildBoss.typeId
      : defaultGbTypeId;
    let guildBossDetectionMode = (cacheValidToday && cachedRot.guildBoss && GUILD_BOSS_TYPES[cachedRot.guildBoss.typeId])
      ? (cachedRot.guildBoss.detectionMode === 'dynamic' ? 'dynamic' : 'cached')
      : 'pending_detection';
    let guildBossSource = (cacheValidToday && cachedRot.guildBoss && cachedRot.guildBoss.source)
      ? cachedRot.guildBoss.source
      : 'preset';
    let guildBoss = Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[guildBossTypeId], {
      typeId: guildBossTypeId,
      detectionMode: guildBossDetectionMode,
      source: guildBossSource,
    });
    if (cacheValidToday && isPlainObject(cachedRot.guildBoss)) {
      guildBoss = Object.assign({}, guildBoss, cachedRot.guildBoss, {
        typeId: guildBossTypeId,
        detectionMode: guildBossDetectionMode,
        source: guildBossSource,
      });
    }

    let torreCur = 0;
    let torreStuck = 0;
    let torreSource = 'preset';
    let abismoCur = 0;
    let abismoStuck = 0;
    let abismoSource = 'preset';
    let covilLevel = 1;
    let covilSource = 'preset';

    // 1) Read-only save v3 inspection
    if (save && typeof save === 'object') {
      const twObj = isPlainObject(save.tower) ? save.tower
        : (isPlainObject(save.thanatosTower) ? save.thanatosTower
          : (isPlainObject(save.torre) ? save.torre : null));
      const twFloor = num(
        (twObj && (twObj.currentFloor || twObj.floor || twObj.maxFloor || twObj.stuckFloor))
        || save.towerFloor || save.maxTowerFloor,
        0
      );
      if (twFloor > 0) {
        torreCur = Math.round(twFloor);
        torreStuck = Math.round(num(twObj && twObj.stuckFloor, twFloor));
        torreSource = 'save_v3';
      }

      const abObj = isPlainObject(save.abyss) ? save.abyss
        : (isPlainObject(save.abismo) ? save.abismo : null);
      let abDepth = num(
        (abObj && (abObj.currentDepth || abObj.depth || abObj.level || abObj.stuckDepth))
        || save.abyssDepth || save.abyssLevel,
        0
      );
      const mapStr = String(save.currentMap || '');
      if (abDepth <= 0) {
        const abM = mapStr.match(/(?:abismo|abyss)[_\s-]*(\d+)/i);
        if (abM) abDepth = num(abM[1], 0);
      }
      if (abDepth > 0) {
        abismoCur = Math.round(abDepth);
        abismoStuck = Math.round(num(abObj && abObj.stuckDepth, abDepth));
        abismoSource = 'save_v3';
      }

      const cvObj = isPlainObject(save.covil) ? save.covil : (isPlainObject(save.lair) ? save.lair : null);
      const cvLv = num((cvObj && (cvObj.level || cvObj.stage)) || save.covilLevel, 0);
      if (cvLv > 0) {
        covilLevel = Math.round(cvLv);
        covilSource = 'save_v3';
      } else if (mapStr) {
        covilSource = 'save_v3';
      }

      const wbObj = isPlainObject(save.worldBoss) ? save.worldBoss : (isPlainObject(save.wb) ? save.wb : null);
      const wbName = String((wbObj && (wbObj.name || wbObj.id || wbObj.boss)) || save.activeWorldBoss || '').toLowerCase();
      if (wbName.includes('frey')) { activeWorldBoss = 'wb_freya'; worldBossSource = 'save_v3'; }
      else if (wbName.includes('moroc')) { activeWorldBoss = 'wb_morroc'; worldBossSource = 'save_v3'; }

      const gbObj = isPlainObject(save.guildBoss) ? save.guildBoss : (isPlainObject(save.clanBoss) ? save.clanBoss : null);
      if (gbObj && (gbObj.name || gbObj.boss || gbObj.type || gbObj.id || gbObj.element || gbObj.race)) {
        const probe = `${gbObj.type || ''} ${gbObj.id || ''} ${gbObj.name || ''} ${gbObj.boss || ''} ${gbObj.element || ''} ${gbObj.race || ''}`;
        const detectedGbType = detectGuildBossTypeFromText(probe);
        if (detectedGbType && GUILD_BOSS_TYPES[detectedGbType]) {
          guildBossTypeId = detectedGbType;
          guildBoss = Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[detectedGbType]);
        }
        if (gbObj.name || gbObj.boss) {
          guildBoss.namePt = String(gbObj.name || gbObj.boss);
          guildBoss.nameEn = String(gbObj.name || gbObj.boss);
        }
        if (gbObj.element) { guildBoss.element = String(gbObj.element).toLowerCase(); guildBoss.elementLabelPt = String(gbObj.element); guildBoss.elementLabelEn = String(gbObj.element); }
        if (gbObj.race) { guildBoss.race = String(gbObj.race).toLowerCase(); guildBoss.raceLabelPt = String(gbObj.race); guildBoss.raceLabelEn = String(gbObj.race); }
        if (gbObj.size) { guildBoss.size = String(gbObj.size).toLowerCase(); guildBoss.sizeLabelPt = String(gbObj.size); guildBoss.sizeLabelEn = String(gbObj.size); }
        guildBoss.typeId = guildBossTypeId;
        guildBoss.detectionMode = 'dynamic';
        guildBoss.source = 'save_v3';
      }
    }

    // 2) Lightweight read-only DOM scan (excludes #rio-root, zero mutation, bounded text)
    safeSection('domLiveScan', () => {
      if (!document || !document.body || typeof document.querySelectorAll !== 'function') return;
      const nodes = document.querySelectorAll('h1,h2,h3,h4,[data-boss],[data-mode],[class*="boss"],[class*="tower"],[class*="abyss"]');
      const chunks = [];
      for (let i = 0; i < Math.min(nodes.length, 40); i++) {
        const el = nodes[i];
        if (!el || (el.closest && el.closest('#' + ROOT_ID))) continue;
        const txt = String(el.textContent || '').trim();
        if (txt && txt.length <= 220) chunks.push(txt);
      }
      const joined = chunks.join(' | ');
      if (!joined) return;
      if (/(twisted god freyja|deusa freya|\bfreyja\b|\bfreya\b)/i.test(joined)) {
        activeWorldBoss = 'wb_freya';
        worldBossSource = 'dom';
      } else if (/(satan morocc|\bmorocc\b|\bmorroc\b)/i.test(joined)) {
        activeWorldBoss = 'wb_morroc';
        worldBossSource = 'dom';
      }
      const twMatch = joined.match(/(?:torre de thanatos|thanatos tower)[^0-9]{0,24}(?:andar|floor)?\s*(\d{1,4})/i);
      if (twMatch && torreCur <= 0) {
        torreCur = num(twMatch[1], 0);
        torreStuck = torreCur;
        torreSource = 'dom';
      }
      const abMatch = joined.match(/(?:abismo|abyss)[^0-9]{0,24}(?:camada|depth|nivel|lv)?\s*(\d{1,4})/i);
      if (abMatch && abismoCur <= 0) {
        abismoCur = num(abMatch[1], 0);
        abismoStuck = abismoCur;
        abismoSource = 'dom';
      }
      const gbMatch = joined.match(/(?:boss do cl[aã]|chefe da guilda|guild boss)[:\s-]{1,6}([A-Za-z0-9 _'-]{3,40})/i);
      if (gbMatch && gbMatch[1]) {
        const nm = gbMatch[1].trim();
        const detectedGbType = detectGuildBossTypeFromText(nm);
        if (detectedGbType && GUILD_BOSS_TYPES[detectedGbType]) {
          guildBossTypeId = detectedGbType;
          guildBoss = Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[detectedGbType]);
        }
        guildBoss.namePt = nm;
        guildBoss.nameEn = nm;
        guildBoss.typeId = guildBossTypeId;
        guildBoss.detectionMode = 'dynamic';
        guildBoss.source = 'dom';
      }
    });

    // Apply explicit manual fallback override if user picked one of the 4 Guild Boss types
    if (gbOverride !== 'auto' && GUILD_BOSS_TYPES[gbOverride]) {
      guildBossTypeId = gbOverride;
      guildBoss = Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[gbOverride], {
        typeId: gbOverride,
        detectionMode: 'manual_fallback',
        source: 'manual',
      });
    }

    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const anyHeroDead = heroes.some((h) => h && (h.alive === false || (isPlainObject(h.stats) && num(h.stats.maxHp, 0) > 0 && h.stats.hp === 0)));
    const abTelemetry = getCombatTelemetry('abismo').filter((e) => e && e.outcome !== 'clear');
    const hasWipeOrDeadHero = anyHeroDead || abTelemetry.length > 0;

    const liveState = {
      dateKey,
      activeWorldBoss,
      worldBossSource,
      guildBoss,
      torre: {
        currentFloor: torreCur,
        stuckFloor: torreStuck,
        statusLabelPt: torreStuck > 0 ? `Torre de Thanatos: travado no Andar ${torreStuck}` : 'Torre de Thanatos: informe ou abra o andar no jogo',
        statusLabelEn: torreStuck > 0 ? `Thanatos Tower: stuck on Floor ${torreStuck}` : 'Thanatos Tower: enter or open floor in game',
        source: torreSource,
      },
      abismo: {
        currentDepth: abismoCur,
        stuckDepth: abismoStuck,
        hasWipeOrDeadHero,
        statusLabelPt: abismoStuck > 0
          ? `Abismo: ${hasWipeOrDeadHero ? 'travado com wipe/morte' : 'camada atual'} na Camada ${abismoStuck}`
          : `Abismo: ${hasWipeOrDeadHero ? 'wipe/morte registrada' : 'monitorando camada'}`,
        statusLabelEn: abismoStuck > 0
          ? `Abyss: ${hasWipeOrDeadHero ? 'stuck with wipe/death' : 'current depth'} at Depth ${abismoStuck}`
          : `Abyss: ${hasWipeOrDeadHero ? 'wipe/death logged' : 'monitoring depth'}`,
        source: abismoSource,
      },
      covil: {
        currentLevel: covilLevel,
        mapName: String((save && save.currentMap) || ''),
        targetCount: Math.max(1, num(getTarget(), 1)),
        statusLabelPt: `Covil: nivel ${covilLevel}${save && save.currentMap ? ` · mapa ${save.currentMap}` : ''}`,
        statusLabelEn: `Lair: level ${covilLevel}${save && save.currentMap ? ` · map ${save.currentMap}` : ''}`,
        source: covilSource,
      },
      publicRotationMeta: {
        source: cacheValidToday ? (cachedRot.source || 'cache') : (cachedRot ? 'cache' : worldBossSource),
        stale: !cacheValidToday && !!cachedRot,
        fetchedAt: cachedRot ? (cachedRot.fetchedAt || '') : '',
        lastError: cachedRot ? (cachedRot.lastError || '') : '',
      },
    };
    STATE.liveContentState = liveState;
    return liveState;
  }

  function getLiveContentSig() {
    const ls = STATE.liveContentState;
    if (!ls) return 'none';
    const gb = ls.guildBoss || {};
    return fastHash(`${ls.dateKey}|${ls.activeWorldBoss}|${gb.typeId || ''}|${gb.detectionMode || ''}|${gb.namePt || ''}|${ls.torre.stuckFloor}|${ls.abismo.stuckDepth}|${ls.abismo.hasWipeOrDeadHero}`);
  }

  // Strictly ANONYMOUS public GET to GAME_ORIGIN/wiki (zero cookies, zero headers, zero auth, zero UUID/save/telemetry).
  async function fetchPublicDailyRotationAsync(force) {
    const dateKey = getUtcDateKey();
    const cached = lsGet(getDailyRotationStorageKey(), null);
    if (!force && cached && cached.dateKey === dateKey) {
      return { ok: true, source: 'cache', stale: false, data: cached };
    }
    if (typeof fetch !== 'function') {
      return { ok: false, source: cached ? 'cache' : 'preset', stale: true, error: 'fetch_unavailable', data: cached };
    }

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) { /* ignore */ } }, 3500) : null;
    try {
      const resp = await fetch(`${GAME_ORIGIN}/wiki`, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!resp || !resp.ok) {
        const statusErr = `http_${resp ? resp.status : 0}`;
        if (STATE.liveContentState && STATE.liveContentState.publicRotationMeta) {
          STATE.liveContentState.publicRotationMeta.stale = true;
          STATE.liveContentState.publicRotationMeta.lastError = statusErr;
        }
        return { ok: false, source: cached ? 'cache' : 'preset', stale: true, error: statusErr, data: cached };
      }
      const html = await resp.text();
      let detectedWb = (STATE.liveContentState && STATE.liveContentState.activeWorldBoss) || (new Date().getUTCDate() % 2 === 0 ? 'wb_freya' : 'wb_morroc');
      let srcTag = 'public_get';
      if (/(twisted god freyja|carta da deusa freya)/i.test(html) && !/(satan morocc)/i.test(html)) {
        detectedWb = 'wb_freya';
      } else if (/(satan morocc)/i.test(html) && !/(twisted god freyja)/i.test(html)) {
        detectedWb = 'wb_morroc';
      } else if (cached && cached.activeWorldBoss) {
        detectedWb = cached.activeWorldBoss;
        srcTag = 'cache';
      } else {
        srcTag = 'preset';
      }
      const gbSnippetMatch = html.match(/(?:boss do cl[aã]|chefe da guilda|guild boss)[^<]{0,90}/i);
      let nextGuildBoss = (STATE.liveContentState && STATE.liveContentState.guildBoss)
        ? Object.assign({}, STATE.liveContentState.guildBoss)
        : Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[GUILD_BOSS_TYPE_ORDER[new Date().getUTCDate() % GUILD_BOSS_TYPE_ORDER.length]]);
      if (gbSnippetMatch && gbSnippetMatch[0]) {
        const detectedGbType = detectGuildBossTypeFromText(gbSnippetMatch[0]);
        if (detectedGbType && GUILD_BOSS_TYPES[detectedGbType]) {
          nextGuildBoss = Object.assign({}, BOSS_PROFILES.guild_boss, GUILD_BOSS_TYPES[detectedGbType], {
            typeId: detectedGbType,
            detectionMode: 'dynamic',
            source: 'public_get',
          });
        }
      }
      const entry = {
        dateKey,
        activeWorldBoss: detectedWb,
        guildBoss: nextGuildBoss,
        source: srcTag,
        fetchedAt: new Date().toISOString(),
        lastError: '',
      };
      lsSet(getDailyRotationStorageKey(), entry);
      if (STATE.save) readLiveContentState(STATE.save);
      if (STATE.liveContentState && STATE.liveContentState.publicRotationMeta) {
        STATE.liveContentState.publicRotationMeta = { source: srcTag, stale: false, fetchedAt: entry.fetchedAt, lastError: '' };
      }
      return { ok: true, source: srcTag, stale: false, data: entry };
    } catch (_) {
      const errTag = 'network_or_timeout';
      if (STATE.liveContentState && STATE.liveContentState.publicRotationMeta) {
        STATE.liveContentState.publicRotationMeta.stale = true;
        STATE.liveContentState.publicRotationMeta.lastError = errTag;
      }
      return { ok: false, source: cached ? 'cache' : 'preset', stale: true, error: errTag, data: cached };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  function hydrateCombatTelemetryIfNeeded() {
    const pid = getProfileId();
    if (combatTelemetryHydratedProfile === pid) return;
    combatTelemetryHydratedProfile = pid;
    COMBAT_TELEMETRY_RING.clear();
    const saved = lsGet(getCombatTelemetryStorageKey(), []);
    if (Array.isArray(saved)) {
      saved.slice(-RING_LIMITS.combatTelemetry).forEach((ev) => {
        if (ev && typeof ev === 'object') COMBAT_TELEMETRY_RING.push(ev);
      });
    }
  }

  const DEATH_CAUSE_CODES = ['burst_physical', 'magic_elemental', 'dot_bleed', 'sustain_heal_gap', 'frontline_break'];

  function getCombatTelemetry(modeOpt) {
    hydrateCombatTelemetryIfNeeded();
    const all = COMBAT_TELEMETRY_RING.getAll();
    if (!modeOpt) return all;
    const m = String(modeOpt).toLowerCase();
    return all.filter((e) => e && String(e.mode || '').toLowerCase() === m);
  }

  function getCombatTelemetrySig() {
    hydrateCombatTelemetryIfNeeded();
    const all = COMBAT_TELEMETRY_RING.getAll();
    if (!all.length) return 'none';
    const compact = all.slice(-12).map((e) => `${e.mode}:${e.target}:${e.outcome}:${e.causeHint || 'auto'}:${e.source || 'u'}`).join(',');
    return fastHash(`${all.length}|${compact}`);
  }

  function invalidateSimCaches() {
    quartetCache.clear();
    if (typeof contentMatrixCache !== 'undefined' && contentMatrixCache) {
      contentMatrixCache.clear();
    }
  }

  function recordCombatEvent(evt) {
    hydrateCombatTelemetryIfNeeded();
    const e = evt && typeof evt === 'object' ? evt : {};
    const mode = BALANCE_CONFIG.modes[String(e.mode || '').toLowerCase()]
      ? String(e.mode).toLowerCase()
      : getMode();
    const rawOutcome = String(e.outcome || 'wipe').toLowerCase();
    const outcome = (rawOutcome === 'death' || rawOutcome === 'wipe' || rawOutcome === 'timeout' || rawOutcome === 'clear')
      ? rawOutcome
      : 'wipe';
    const rawCause = String(e.causeHint || 'auto').toLowerCase();
    const causeHint = (rawCause === 'auto' || DEATH_CAUSE_CODES.indexOf(rawCause) >= 0) ? rawCause : 'auto';
    const source = e.source === 'save_v3' ? 'save_v3' : 'user_logged';
    const target = String(e.target !== undefined ? e.target : getTarget()).trim().slice(0, 32) || '1';
    const entry = {
      id: `${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      ts: new Date().toISOString(),
      mode,
      target,
      map: String(e.map || STATE.currentMap || '').slice(0, 64),
      outcome,
      causeHint,
      source,
      saveSeq: STATE.saveSeq,
      worldEpoch: STATE.worldEpoch,
    };
    COMBAT_TELEMETRY_RING.push(entry);
    lsSet(getCombatTelemetryStorageKey(), COMBAT_TELEMETRY_RING.getAll());
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget(), force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    if (source === 'user_logged') {
      showToast(
        L(
          `Morte/wipe registrada localmente (${BALANCE_CONFIG.modes[mode].labelPt}). Plano de Sobrevivencia calculado.`,
          `Death/wipe logged locally (${BALANCE_CONFIG.modes[mode].labelEn}). Survival Plan calculated.`
        ),
        'warn'
      );
    }
    scheduleRender();
    return entry;
  }

  function clearCombatEvents(modeOpt) {
    hydrateCombatTelemetryIfNeeded();
    if (!modeOpt) {
      COMBAT_TELEMETRY_RING.clear();
    } else {
      const m = String(modeOpt).toLowerCase();
      const kept = COMBAT_TELEMETRY_RING.getAll().filter((e) => e && String(e.mode || '').toLowerCase() !== m);
      COMBAT_TELEMETRY_RING.clear();
      kept.forEach((k) => COMBAT_TELEMETRY_RING.push(k));
    }
    lsSet(getCombatTelemetryStorageKey(), COMBAT_TELEMETRY_RING.getAll());
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget(), force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    showToast(L('Registros locais de morte/wipe limpos.', 'Local death/wipe logs cleared.'), 'ok');
    scheduleRender();
    return COMBAT_TELEMETRY_RING.size();
  }

  let lastObservedSaveWipeSig = '';
  function observeCombatTelemetryFromSave(save) {
    if (!save || typeof save !== 'object') return false;
    hydrateCombatTelemetryIfNeeded();
    const meta = extractSaveMeta(save);
    const sigParts = [];
    const lc = isPlainObject(save.lastCombat) ? save.lastCombat : null;
    if (lc && (lc.wiped || lc.defeat || lc.outcome === 'wipe' || lc.outcome === 'death' || lc.outcome === 'timeout')) {
      sigParts.push(`lc:${lc.mode || getMode()}:${lc.outcome || 'wipe'}:${lc.cause || 'auto'}:${lc.ts || meta.saveSeq || ''}`);
    }
    const abyss = isPlainObject(save.abyss) ? save.abyss : null;
    if (abyss && (num(abyss.wipes, 0) > 0 || num(abyss.deaths, 0) > 0 || num(abyss.timeouts, 0) > 0)) {
      sigParts.push(`ab:${num(abyss.wipes, 0)}:${num(abyss.deaths, 0)}:${num(abyss.timeouts, 0)}`);
    }
    const tower = isPlainObject(save.tower) ? save.tower : null;
    if (tower && (num(tower.wipes, 0) > 0 || num(tower.deaths, 0) > 0)) {
      sigParts.push(`tw:${num(tower.wipes, 0)}:${num(tower.deaths, 0)}`);
    }
    if (num(save.wipeCount, 0) > 0 || num(save.deaths, 0) > 0) {
      sigParts.push(`wc:${num(save.wipeCount, 0)}:${num(save.deaths, 0)}`);
    }
    const heroes = Array.isArray(save.heroes) ? save.heroes : [];
    const deadHeroes = heroes.filter((h) => h && (h.alive === false || (isPlainObject(h.stats) && num(h.stats.maxHp, 0) > 0 && h.stats.hp === 0)));
    if (deadHeroes.length > 0) {
      sigParts.push(`dead:${deadHeroes.length}:${meta.saveSeq || ''}`);
    }
    if (!sigParts.length) return false;
    const sig = sigParts.join('|');
    if (sig === lastObservedSaveWipeSig) return false;
    lastObservedSaveWipeSig = sig;

    const detectedMode = (lc && BALANCE_CONFIG.modes[String(lc.mode || '').toLowerCase()])
      ? String(lc.mode).toLowerCase()
      : (abyss && (num(abyss.wipes, 0) > 0 || num(abyss.deaths, 0) > 0 || num(abyss.timeouts, 0) > 0)
        ? 'abismo'
        : (tower && (num(tower.wipes, 0) > 0 || num(tower.deaths, 0) > 0) ? 'torre' : getMode()));
    const detectedOutcome = (lc && lc.outcome) ? String(lc.outcome).toLowerCase()
      : (abyss && num(abyss.timeouts, 0) > 0 ? 'timeout' : 'wipe');
    const detectedCause = (lc && lc.cause && DEATH_CAUSE_CODES.indexOf(String(lc.cause).toLowerCase()) >= 0)
      ? String(lc.cause).toLowerCase()
      : 'auto';

    recordCombatEvent({
      mode: detectedMode,
      target: getTarget(),
      map: meta.currentMap,
      outcome: detectedOutcome,
      causeHint: detectedCause,
      source: 'save_v3',
    });
    return true;
  }

  function recordError(section, err, extra) {
    // Strictly isolated: never calls console.error or leaks to game Sentry.
    const msg = err && err.message ? String(err.message) : String(err || 'unknown_error');
    const entry = {
      ts: new Date().toISOString(),
      section: String(section || 'core'),
      message: msg.slice(0, 260),
      extra: extra ? String(extra).slice(0, 120) : '',
    };
    const all = ERROR_RING.getAll();
    const last = all.length ? all[all.length - 1] : null;
    if (!last || last.section !== entry.section || last.message !== entry.message) {
      ERROR_RING.push(entry);
    }
  }

  function pushDriftEntry(entry) {
    const all = DRIFT_RING.getAll();
    const sig = `${entry.code}|${(entry.modules || []).join(',')}|${entry.detail}`;
    if (!all.some((x) => x.sig === sig)) {
      DRIFT_RING.push(Object.assign({ sig }, entry));
      lsSet(STORAGE_KEYS.driftLog, DRIFT_RING.getAll());
    }
  }

  function pushHistory(entry) {
    ACTION_HISTORY_RING.push(Object.assign({ ts: new Date().toISOString() }, entry));
    lsSet(STORAGE_KEYS.actionHistory, ACTION_HISTORY_RING.getAll());
  }

  function safeSection(sectionName, fn, fallback) {
    try {
      return fn();
    } catch (err) {
      recordError(sectionName, err);
      if (typeof fallback === 'function') {
        try { return fallback(err); } catch (_) { return ''; }
      }
      return fallback !== undefined ? fallback : '';
    }
  }

  function debounce(fn, delayMs) {
    let timer = null;
    const wrapped = function debounced() {
      const ctx = this;
      const args = arguments;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        try { fn.apply(ctx, args); } catch (err) { recordError('debounce', err); }
      }, delayMs);
    };
    wrapped.cancel = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    return wrapped;
  }

  function rioInterval(fn, ms) {
    const id = setInterval(() => {
      if (document.hidden === true || STATE.disposed) return;
      try { fn(); } catch (err) { recordError('interval', err); }
    }, ms);
    ACTIVE_INTERVALS.add(id);
    return id;
  }

  function rioTimeout(fn, ms) {
    const id = setTimeout(() => {
      ACTIVE_TIMEOUTS.delete(id);
      if (document.hidden === true || STATE.disposed) return;
      try { fn(); } catch (err) { recordError('timeout', err); }
    }, ms);
    ACTIVE_TIMEOUTS.add(id);
    return id;
  }

  function addTrackedListener(target, eventName, handler, options) {
    target.addEventListener(eventName, handler, options);
    CLEANUP_FNS.push(() => {
      try { target.removeEventListener(eventName, handler, options); } catch (_) { /* ignore */ }
    });
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : (fallback !== undefined ? fallback : 0);
  }

  function fmtInt(value) {
    const n = Math.round(num(value, 0));
    try { return n.toLocaleString(getLang() === 'en' ? 'en-US' : 'pt-BR'); } catch (_) { return String(n); }
  }

  function fmtSigned(value, decimals) {
    const n = num(value, 0);
    const d = decimals !== undefined ? decimals : 0;
    const abs = Math.abs(n);
    const str = d > 0 ? abs.toFixed(d) : fmtInt(abs);
    if (n > 0) return `+${str}`;
    if (n < 0) return `-${str}`;
    return d > 0 ? (0).toFixed(d) : '0';
  }

  function fastHash(text) {
    const s = String(text || '');
    let h = 2166136261;
    const step = s.length > 8192 ? Math.floor(s.length / 4096) : 1;
    for (let i = 0; i < s.length; i += step) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= s.length;
    return (h >>> 0).toString(16);
  }

  function maskSensitiveText(text) {
    return String(text || '')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[uuid]')
      .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[jwt]')
      .replace(/(bearer\s+)[A-Za-z0-9._-]{12,}/gi, '$1[token]')
      .replace(/sb-[A-Za-z0-9_-]*auth-token/gi, '[redacted-auth-key]');
  }

  function maskUuid(uuid) {
    const s = String(uuid || '').trim();
    if (!s) return '(none)';
    if (s.length <= 8) return `${s.slice(0, 2)}***${s.slice(-2)}`;
    return `${s.slice(0, 4)}...${s.slice(-4)}`;
  }

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function deepMerge(base, override) {
    const out = isPlainObject(base) ? Object.assign({}, base) : {};
    if (!isPlainObject(override)) return out;
    const keys = Object.keys(override);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (isPlainObject(out[k]) && isPlainObject(override[k])) {
        out[k] = deepMerge(out[k], override[k]);
      } else {
        out[k] = override[k];
      }
    }
    return out;
  }

  // --------------------------------------------------- Centralized Profile Config
  function getProfileId() {
    return String(window.__rioProfile || 'default');
  }

  function getProfileConfigStorageKey() {
    return STORAGE_KEYS.profileConfigPrefix + getProfileId();
  }

  function createDefaultProfileConfig() {
    return {
      schemaVersion: 1,
      profileId: getProfileId(),
      revision: 1,
      updatedAt: new Date().toISOString(),
      lang: 'pt-BR',
      autoUpdate: true,
      allowAutoApply: false,
      manualChecklistMode: false,
      preset: BALANCE_CONFIG.defaultPreset,
      mode: BALANCE_CONFIG.defaultMode,
      target: '1',
      abyssMap: 'magma_3',
      abyssDifficulty: 'abismo',
      minRefineProtect: BALANCE_CONFIG.protections.defaultMinRefineProtect,
      roleLocks: {},
      balanceOverrides: {},
      schemaFingerprint: {},
      calibration: { samples: [] },
    };
  }

  let PROFILE_CONFIG = (function initProfileConfig() {
    const base = createDefaultProfileConfig();
    const fromHost = isPlainObject(window.__rioProfileConfig) ? window.__rioProfileConfig : null;
    const fromLs = lsGet(getProfileConfigStorageKey(), null);
    let picked = base;
    if (fromHost && fromLs) {
      picked = num(fromHost.revision, 0) >= num(fromLs.revision, 0)
        ? deepMerge(base, fromHost)
        : deepMerge(base, fromLs);
    } else if (fromHost) {
      picked = deepMerge(base, fromHost);
    } else if (fromLs) {
      picked = deepMerge(base, fromLs);
    }
    if (!isPlainObject(picked.roleLocks)) picked.roleLocks = {};
    if (!isPlainObject(picked.balanceOverrides)) picked.balanceOverrides = {};
    if (!isPlainObject(picked.schemaFingerprint)) picked.schemaFingerprint = {};
    if (!isPlainObject(picked.calibration) || !Array.isArray(picked.calibration.samples)) {
      picked.calibration = { samples: [] };
    }
    picked.calibration.samples = picked.calibration.samples.slice(-CALIBRATION_MAX_SAMPLES);
    return picked;
  })();

  function getEffectiveBalanceConfig() {
    return deepMerge(BALANCE_CONFIG, PROFILE_CONFIG.balanceOverrides || {});
  }

  function normalizeLang(value) {
    return /^en/i.test(String(value || '')) ? 'en' : 'pt-BR';
  }

  function getLang() {
    return normalizeLang(PROFILE_CONFIG.lang || window.__rioLang || lsGet(STORAGE_KEYS.lang, 'pt-BR'));
  }

  function L(pt, en) {
    return getLang() === 'en' ? en : pt;
  }

  function postDesktop(type, payload) {
    try {
      const wv = window.chrome && window.chrome.webview;
      if (wv && typeof wv.postMessage === 'function') {
        wv.postMessage(JSON.stringify(Object.assign({ source: HOST_SOURCE, type }, payload || {})));
      }
    } catch (_) {
      /* standalone browser mode */
    }
  }

  let pendingConfigPatch = {};
  const flushConfigPatchDebounced = debounce(() => {
    const keys = Object.keys(pendingConfigPatch);
    if (!keys.length) return;
    const patch = pendingConfigPatch;
    pendingConfigPatch = {};
    postDesktop('profile_config_patch', { patch });
  }, 180);

  function patchProfileConfig(patch) {
    if (!isPlainObject(patch)) return;
    const keys = Object.keys(patch);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      PROFILE_CONFIG[k] = patch[k];
      pendingConfigPatch[k] = patch[k];
    }
    PROFILE_CONFIG.revision = num(PROFILE_CONFIG.revision, 1) + 1;
    PROFILE_CONFIG.updatedAt = new Date().toISOString();
    lsSet(getProfileConfigStorageKey(), PROFILE_CONFIG);
    flushConfigPatchDebounced();
  }

  function applyIncomingProfileConfig(incoming) {
    if (!isPlainObject(incoming)) return false;
    if (num(incoming.revision, 0) < num(PROFILE_CONFIG.revision, 0)) return false;
    const prevGb = getGuildBossOverride();
    PROFILE_CONFIG = deepMerge(createDefaultProfileConfig(), incoming);
    if (!incoming.guildBossOverride) {
      PROFILE_CONFIG.guildBossOverride = prevGb;
    }
    window.__rioLang = normalizeLang(PROFILE_CONFIG.lang);
    lsSet(getProfileConfigStorageKey(), PROFILE_CONFIG);
    invalidateSimCaches();
    scheduleRender();
    return true;
  }

  function setLang(nextLang, fromHost) {
    const norm = normalizeLang(nextLang);
    PROFILE_CONFIG.lang = norm;
    window.__rioLang = norm;
    lsSet(STORAGE_KEYS.lang, norm);
    if (!fromHost) {
      patchProfileConfig({ lang: norm });
    } else {
      lsSet(getProfileConfigStorageKey(), PROFILE_CONFIG);
    }
    scheduleRender();
    return norm;
  }

  function getAllowAutoApply() {
    return PROFILE_CONFIG.allowAutoApply === true;
  }

  function getManualChecklistMode() {
    return PROFILE_CONFIG.manualChecklistMode === true;
  }

  function isAutoApplyActive() {
    return getAllowAutoApply() && !getManualChecklistMode();
  }

  function setAllowAutoApply(enabled, opts) {
    const flag = !!enabled;
    const wasEnabled = getAllowAutoApply();
    const patch = { allowAutoApply: flag };
    if (flag) patch.manualChecklistMode = false;
    patchProfileConfig(patch);
    const shouldImmediateApply = flag && !wasEnabled && !(opts && opts.skipImmediateApply) && !!STATE.save && !STATE.disposed;
    if (shouldImmediateApply) {
      applyPartyAtomicAndAutoEquip({ trigger: 'toggle_allow_auto' });
      return flag;
    }
    showToast(
      flag
        ? L('Auto-equipar / aplicar ativado (reexecute quando quiser pelos botoes).', 'Auto-equip / apply enabled (re-run anytime via tab buttons).')
        : L('Auto-equipar / aplicar desativado.', 'Auto-equip / apply disabled.'),
      flag ? 'ok' : 'warn'
    );
    scheduleRender();
    return flag;
  }

  function setManualChecklistMode(enabled) {
    const flag = !!enabled;
    const patch = { manualChecklistMode: flag };
    if (flag) patch.allowAutoApply = false;
    patchProfileConfig(patch);
    showToast(
      flag
        ? L('Modo manual (checklist) ativado — nada sera aplicado automaticamente.', 'Manual checklist mode enabled — nothing will be applied automatically.')
        : L('Modo manual (checklist) desativado.', 'Manual checklist mode disabled.'),
      flag ? 'warn' : 'ok'
    );
    scheduleRender();
    return flag;
  }

  function getSaveBackupStorageKey() {
    return `${STORAGE_KEYS.saveBackupPrefix}${getProfileId()}`;
  }

  function getActionAutoApplySupport(action, saveOpt, invMapOpt) {
    const save = saveOpt || STATE.save;
    const invMap = invMapOpt || INVENTORY_INDEX.map;
    const esmMod = getCachedGameEsmModule();
    const cat = String((action && action.category) || 'equip');
    if (esmMod && (cat === 'cards' || cat === 'gems')) {
      const fnName = cat === 'cards' ? 'inv_socket_card' : 'gema_engastar';
      if (typeof esmMod[fnName] === 'function' || (esmMod.actions && typeof esmMod.actions[fnName] === 'function')) {
        return { supported: true, channel: 'esm_store', reasonPt: 'Acao ESM permitida', reasonEn: 'Allowed ESM action' };
      }
    }
    if (!save || !STATE.saveKey || !STATE.saveKey.startsWith(SAVE_PREFIX) || STATE.saveKey.endsWith('::guest')) {
      return { supported: false, channel: 'manual_only', reasonPt: 'Sem save v3 valido', reasonEn: 'No valid v3 save' };
    }
    const heroes = Array.isArray(save.heroes) ? save.heroes : [];
    const hero = heroes[action && action.heroIndex];
    if (cat === 'characters') {
      return { supported: true, channel: 'save_v3', reasonPt: 'Formacao no save v3', reasonEn: 'Party in save v3' };
    }
    if (cat === 'equip') {
      if (!hero || !isHeroCreated(hero)) {
        return { supported: false, channel: 'manual_only', reasonPt: 'Heroi indisponivel', reasonEn: 'Hero unavailable' };
      }
      return { supported: true, channel: 'save_v3', reasonPt: 'Equip no save v3', reasonEn: 'Equip in save v3' };
    }
    if (cat === 'gems') {
      const cur = hero ? resolveEquipEntry(hero, action.slotKey, invMap).item : null;
      const hasSocket = !!(cur && (Array.isArray(cur.gems) || num(cur.gemSlots !== undefined ? cur.gemSlots : cur.sockets, 0) > 0));
      return hasSocket
        ? { supported: true, channel: 'save_v3', reasonPt: 'Gema no save v3', reasonEn: 'Gem in save v3' }
        : { supported: false, channel: 'manual_only', reasonPt: 'Slot de gema ausente no save', reasonEn: 'Gem socket missing in save' };
    }
    if (cat === 'cards') {
      const cur = hero ? resolveEquipEntry(hero, action.slotKey, invMap).item : null;
      const hasSocket = !!(cur && (Array.isArray(cur.cards) || num(cur.cardSlots !== undefined ? cur.cardSlots : cur.slots, 0) > 0));
      return hasSocket
        ? { supported: true, channel: 'save_v3', reasonPt: 'Carta no save v3', reasonEn: 'Card in save v3' }
        : { supported: false, channel: 'manual_only', reasonPt: 'Slot de carta ausente no save', reasonEn: 'Card socket missing in save' };
    }
    if (cat === 'stats') {
      const freePts = hero ? num(hero.statPoints !== undefined ? hero.statPoints : (hero.attributePoints !== undefined ? hero.attributePoints : (hero.freeStats !== undefined ? hero.freeStats : (hero.stats && hero.stats.unspent))), 0) : 0;
      return freePts > 0
        ? { supported: true, channel: 'save_v3', reasonPt: `${freePts} pts livres no save v3`, reasonEn: `${freePts} free pts in save v3` }
        : { supported: false, channel: 'manual_only', reasonPt: 'Exige respec manual no jogo', reasonEn: 'Requires manual respec in game' };
    }
    if (cat === 'skills') {
      const freeSk = hero ? num(hero.skillPoints !== undefined ? hero.skillPoints : (hero.unspentSkillPoints !== undefined ? hero.unspentSkillPoints : (hero.loadout && hero.loadout.unspentPoints)), 0) : 0;
      const hasLo = !!(hero && isPlainObject(hero.loadout));
      const hasSkMap = !!(hero && isPlainObject(hero.skills) && Object.keys(hero.skills).length > 0);
      return (hasLo || (freeSk > 0 && hasSkMap))
        ? { supported: true, channel: 'save_v3', reasonPt: 'Skills/loadout no save v3', reasonEn: 'Skills/loadout in save v3' }
        : { supported: false, channel: 'manual_only', reasonPt: 'Arvore de skills exige ajuste manual', reasonEn: 'Skill tree requires manual change' };
    }
    return { supported: false, channel: 'manual_only', reasonPt: 'Sem mutacao segura', reasonEn: 'No safe mutation' };
  }

  function findItemInSaveClone(saveClone, uid) {
    if (!uid || !saveClone) return null;
    const sUid = String(uid);
    const inv = saveClone.inventory;
    const scanArr = (arr) => {
      if (!Array.isArray(arr)) return null;
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (it && typeof it === 'object' && String(it.uid || it.id || '') === sUid) return it;
      }
      return null;
    };
    const scanObj = (obj) => {
      if (!isPlainObject(obj)) return null;
      if (isPlainObject(obj[sUid])) return obj[sUid];
      const ks = Object.keys(obj);
      for (let i = 0; i < ks.length; i++) {
        const it = obj[ks[i]];
        if (it && typeof it === 'object' && String(it.uid || it.id || '') === sUid) return it;
      }
      return null;
    };
    if (Array.isArray(inv)) {
      const f = scanArr(inv); if (f) return f;
    } else if (isPlainObject(inv)) {
      const f = scanObj(inv) || scanArr(inv.items) || scanArr(inv.equip) || scanArr(inv.equipment) || scanArr(inv.gear) || scanArr(inv.bag) || scanArr(inv.gems) || scanArr(inv.cards);
      if (f) return f;
    }
    return scanArr(saveClone.gems) || scanArr(saveClone.cards) || scanArr(saveClone.bag) || scanArr(saveClone.items);
  }

  function removeItemFromSaveInventory(saveClone, uid) {
    if (!uid || !saveClone) return null;
    const sUid = String(uid);
    const takeFromArr = (arr) => {
      if (!Array.isArray(arr)) return null;
      for (let i = 0; i < arr.length; i++) {
        const it = arr[i];
        if (it && typeof it === 'object' && String(it.uid || it.id || '') === sUid) {
          arr.splice(i, 1);
          return it;
        }
      }
      return null;
    };
    const takeFromObj = (obj) => {
      if (!isPlainObject(obj)) return null;
      if (isPlainObject(obj[sUid])) {
        const found = obj[sUid];
        delete obj[sUid];
        return found;
      }
      const ks = Object.keys(obj);
      for (let i = 0; i < ks.length; i++) {
        const it = obj[ks[i]];
        if (it && typeof it === 'object' && String(it.uid || it.id || '') === sUid) {
          delete obj[ks[i]];
          return it;
        }
      }
      return null;
    };
    const inv = saveClone.inventory;
    if (Array.isArray(inv)) {
      const f = takeFromArr(inv); if (f) return f;
    } else if (isPlainObject(inv)) {
      const f = takeFromObj(inv) || takeFromArr(inv.items) || takeFromArr(inv.equip) || takeFromArr(inv.equipment) || takeFromArr(inv.gear) || takeFromArr(inv.bag) || takeFromArr(inv.gems) || takeFromArr(inv.cards);
      if (f) return f;
    }
    return takeFromArr(saveClone.gems) || takeFromArr(saveClone.cards) || takeFromArr(saveClone.bag) || takeFromArr(saveClone.items);
  }

  function returnItemToSaveInventory(saveClone, itemObj) {
    if (!saveClone || !itemObj || typeof itemObj !== 'object') return false;
    if (Object.prototype.hasOwnProperty.call(itemObj, 'equipped')) itemObj.equipped = false;
    const uid = String(itemObj.uid || itemObj.id || '');
    if (uid && findItemInSaveClone(saveClone, uid)) return true; // avoid duplicate copy
    if (Array.isArray(saveClone.inventory)) {
      saveClone.inventory.push(itemObj);
      return true;
    }
    if (isPlainObject(saveClone.inventory)) {
      if (Array.isArray(saveClone.inventory.items)) { saveClone.inventory.items.push(itemObj); return true; }
      if (uid) { saveClone.inventory[uid] = itemObj; return true; }
    }
    if (Array.isArray(saveClone.items)) {
      saveClone.items.push(itemObj);
      return true;
    }
    return false;
  }

  const CARD_SLOT_CATALOG = {
    // armor
    steel_chonchon_card: 'armor',
    peco_peco_card: 'armor',
    marc_card: 'armor',
    bathory_card: 'armor',
    evil_druid_card: 'armor',
    ghostring_card: 'armor',
    angeling_card: 'armor',
    tao_gunka_card: 'armor',
    // rightHand (weapon)
    hydra_card: 'rightHand',
    abysmal_knight_card: 'rightHand',
    skeleton_worker_card: 'rightHand',
    minorous_card: 'rightHand',
    drake_card: 'rightHand',
    phreeoni_card: 'rightHand',
    turtle_general_card: 'rightHand',
    white_knight_card: 'rightHand',
    hunter_fly_card: 'rightHand',
    // leftHand (shield)
    alice_card: 'leftHand',
    thara_frog_card: 'leftHand',
    khalitzburg_card: 'leftHand',
    hodremlin_card: 'leftHand',
    golden_thief_bug_card: 'leftHand',
    maya_card: 'leftHand',
    medusa_card: 'leftHand',
    horn_card: 'leftHand',
    // garment
    raydric_card: 'garment',
    deviling_card: 'garment',
    noxious_card: 'garment',
    giant_whisper_card: 'garment',
    menblatt_card: 'garment',
    wakwak_card: 'garment',
    // shoes
    verit_card: 'shoes',
    matyr_card: 'shoes',
    firelock_soldier_card: 'shoes',
    fallen_bishop_card: 'shoes',
    green_ferus_card: 'shoes',
    // head
    marduk_card: 'headTop',
    nightmare_card: 'headTop',
    kiel_card: 'headTop',
    orc_hero_card: 'headTop',
    mistress_card: 'headTop',
    vesper_card: 'headTop',
    // accessory
    mantis_card: 'acc',
    zerom_card: 'acc',
    smokie_card: 'acc',
    phen_card: 'acc',
    gold_scarab_card: 'acc',
    imp_card: 'acc',
    siroma_card: 'acc',
  };

  function normalizeCardSlotGroup(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s === 'armor' || s === 'armour' || s === 'body') return 'armor';
    if (s === 'righthand' || s === 'right_hand' || s === 'both_hand' || s === 'weapon' || s === 'mainhand') return 'rightHand';
    if (s === 'lefthand' || s === 'left_hand' || s === 'shield' || s === 'offhand') return 'leftHand';
    if (s === 'garment' || s === 'robe' || s === 'cloak' || s === 'manteau') return 'garment';
    if (s === 'shoes' || s === 'footgear' || s === 'boots') return 'shoes';
    if (s === 'head' || s === 'headtop' || s === 'head_top' || s === 'costume_head_top' || s === 'headmid' || s === 'head_mid' || s === 'headlow' || s === 'head_low' || s === 'headgear' || s === 'helm') return 'headTop';
    if (s === 'acc' || s === 'acc1' || s === 'acc2' || s === 'accessory' || s === 'accessories' || s === 'both_accessory' || s === 'right_accessory' || s === 'left_accessory') return 'acc';
    return '';
  }

  function getCardTargetSlotGroup(cardItem) {
    if (!cardItem || typeof cardItem !== 'object') return '';
    // 1) Authoritative normalized local catalog (src/catalog/ / ref/)
    const catCards = STATE && STATE.normalizedCatalog && STATE.normalizedCatalog.cardsById;
    if (catCards) {
      const rec = lookupCatalogRecord(catCards, [cardItem.id, cardItem.aegis, cardItem.defId, cardItem.itemId, cardItem.name]);
      if (rec && rec.slotGroup) {
        const grp = normalizeCardSlotGroup(rec.slotGroup);
        if (grp) return grp;
      }
    }
    // 2) Explicit metadata on the card item itself
    const metaKeys = ['slot', 'equipSlot', 'targetSlot', 'compoundOn', 'location'];
    for (let i = 0; i < metaKeys.length; i++) {
      const grp = normalizeCardSlotGroup(cardItem[metaKeys[i]]);
      if (grp) return grp;
    }
    // 3) Inline fallback table
    const rawName = String(cardItem.aegis || cardItem.defId || cardItem.itemId || cardItem.name || '').trim().toLowerCase();
    if (rawName && Object.prototype.hasOwnProperty.call(CARD_SLOT_CATALOG, rawName)) {
      return CARD_SLOT_CATALOG[rawName];
    }
    const norm = rawName.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (norm && Object.prototype.hasOwnProperty.call(CARD_SLOT_CATALOG, norm)) {
      return CARD_SLOT_CATALOG[norm];
    }
    return '';
  }

  function isCardCompatibleWithSlot(cardItem, slotKey) {
    const targetGrp = getCardTargetSlotGroup(cardItem);
    if (!targetGrp) return true; // unknown card without explicit slot metadata stays allowed
    const slotGrp = normalizeCardSlotGroup(slotKey);
    if (!slotGrp) return true;
    return targetGrp === slotGrp;
  }

  function isNoOpSimulationItem(it) {
    if (!it || typeof it !== 'object') return true;
    if (it.kind === 'acc_pair') {
      const same1 = it.toUid && it.fromUid && String(it.toUid) === String(it.fromUid);
      const same2 = it.toUid2 && it.fromUid2 && String(it.toUid2) === String(it.fromUid2);
      if (same1 && same2) return true;
    } else if (it.toUid && it.fromUid && String(it.toUid) === String(it.fromUid)) {
      return true;
    }
    const fLbl = String(it.fromLabel || '').trim().toLowerCase();
    const tLbl = String(it.toLabel || '').trim().toLowerCase();
    if (fLbl && tLbl && fLbl === tLbl) return true;
    return false;
  }

  function applyActionToSaveV3Clone(saveClone, action, invMap, minRefine) {
    if (!saveClone || typeof saveClone !== 'object') {
      return { executed: false, reason: 'invalid_save_clone' };
    }
    const cat = String((action && action.category) || 'equip');
    const heroes = Array.isArray(saveClone.heroes) ? saveClone.heroes : [];

    if (cat === 'characters') {
      const targetNames = Array.isArray(action.toPartyNames) ? action.toPartyNames.slice(0, PARTY_SIZE) : [];
      if (!targetNames.length) return { executed: false, reason: 'empty_target_party' };
      const pickedIndices = [];
      const pickedIds = [];
      for (let i = 0; i < targetNames.length; i++) {
        const idx = heroes.findIndex((h, hi) => h && isHeroCreated(h) && String(h.name || h.job || `Hero #${hi + 1}`) === String(targetNames[i]) && pickedIndices.indexOf(hi) < 0);
        if (idx >= 0) {
          pickedIndices.push(idx);
          pickedIds.push(getHeroId(heroes[idx], idx));
        }
      }
      if (!pickedIndices.length) return { executed: false, reason: 'party_heroes_not_found' };
      const existingParty = Array.isArray(saveClone.party) ? saveClone.party : [];
      const firstRef = existingParty.length > 0 ? existingParty[0] : null;
      let formattedParty;
      if (typeof firstRef === 'number') {
        formattedParty = pickedIndices;
      } else if (firstRef && typeof firstRef === 'object') {
        formattedParty = pickedIds.map((id, pi) => ({ id, heroId: id, index: pickedIndices[pi] }));
      } else {
        formattedParty = pickedIds;
      }
      saveClone.party = formattedParty;
      const partyAliasKeys = ['activeParty', 'team', 'activeTeam', 'formation'];
      for (let ak = 0; ak < partyAliasKeys.length; ak++) {
        const key = partyAliasKeys[ak];
        if (!Array.isArray(saveClone[key])) continue;
        const aFirst = saveClone[key].length > 0 ? saveClone[key][0] : null;
        if (typeof aFirst === 'number') saveClone[key] = pickedIndices.slice();
        else if (aFirst && typeof aFirst === 'object') saveClone[key] = pickedIds.map((id, pi) => ({ id, heroId: id, index: pickedIndices[pi] }));
        else saveClone[key] = pickedIds.slice();
      }
      if (typeof saveClone.leaderId === 'string' && pickedIds.length > 0 && pickedIds.indexOf(saveClone.leaderId) < 0) {
        saveClone.leaderId = String(pickedIds[0]);
      }
      for (let hi = 0; hi < heroes.length; hi++) {
        if (!heroes[hi] || typeof heroes[hi] !== 'object') continue;
        const active = pickedIndices.indexOf(hi) >= 0;
        if (Object.prototype.hasOwnProperty.call(heroes[hi], 'inParty')) heroes[hi].inParty = active;
        if (Object.prototype.hasOwnProperty.call(heroes[hi], 'active')) heroes[hi].active = active;
        if (Object.prototype.hasOwnProperty.call(heroes[hi], 'selected')) heroes[hi].selected = active;
      }
      return { executed: true, reason: 'save_v3_party_ok', channel: 'save_v3' };
    }

    const hero = heroes[action.heroIndex];
    if (!hero || !isHeroCreated(hero)) return { executed: false, reason: 'hero_unavailable' };

    if (cat === 'equip') {
      if (!isPlainObject(hero.equip)) hero.equip = {};
      const slotsToApply = action.kind === 'acc_pair'
        ? [{ slot: 'acc1', from: action.fromUid, to: action.toUid }, { slot: 'acc2', from: action.fromUid2, to: action.toUid2 }]
        : [{ slot: action.slotKey, from: action.fromUid, to: action.toUid }];
      let changedSlots = 0;
      for (let k = 0; k < slotsToApply.length; k++) {
        const sc = slotsToApply[k];
        if (!sc.to) return { executed: false, reason: 'missing_target_uid' };
        const existingCur = resolveEquipEntry(hero, sc.slot, invMap);
        const curUid = existingCur.uid ? String(existingCur.uid) : '';
        if (curUid && curUid === String(sc.to)) {
          continue; // genuine no-op for this slot
        }
        if (existingCur.item && !classifyItemSafety(existingCur.item, minRefine).eligible) {
          return { executed: false, reason: 'equipped_veto' };
        }
        // Locate target item in clone inventory or benched heroes
        let candItem = findItemInSaveClone(saveClone, sc.to);
        let removedFromBench = null;
        for (let bh = 0; bh < heroes.length; bh++) {
          const bHero = heroes[bh];
          if (!bHero || !isPlainObject(bHero.equip)) continue;
          const bKeys = Object.keys(bHero.equip);
          for (let bi = 0; bi < bKeys.length; bi++) {
            const bk = bKeys[bi];
            const val = bHero.equip[bk];
            const vUid = (val && typeof val === 'object') ? String(val.uid || val.id || '') : (val !== null && val !== undefined ? String(val) : '');
            if (vUid === String(sc.to)) {
              if (!candItem) candItem = (val && typeof val === 'object') ? val : null;
              removedFromBench = { bHero, bk };
            }
          }
        }
        if (!candItem && invMap.get(sc.to)) candItem = JSON.parse(JSON.stringify(invMap.get(sc.to).item));
        if (!candItem) return { executed: false, reason: 'cand_missing' };
        if (!classifyItemSafety(candItem, minRefine).eligible) return { executed: false, reason: 'cand_veto' };
        if (!canHeroEquipItem(hero, candItem, sc.slot, invMap).ok) return { executed: false, reason: 'class_cannot_equip' };
        const nativeKey = existingCur.nativeKey || sc.slot;
        const prevRaw = hero.equip[nativeKey];
        const useUidString = (typeof prevRaw === 'string' || typeof prevRaw === 'number')
          || (prevRaw == null && Object.keys(hero.equip).some((ek) => typeof hero.equip[ek] === 'string'));
        if (removedFromBench) {
          removedFromBench.bHero.equip[removedFromBench.bk] = null;
        }
        if (useUidString) {
          if (prevRaw !== null && prevRaw !== undefined && String(prevRaw) !== '') {
            const prevInv = findItemInSaveClone(saveClone, prevRaw);
            if (prevInv && Object.prototype.hasOwnProperty.call(prevInv, 'equipped')) prevInv.equipped = false;
          }
          hero.equip[nativeKey] = String(sc.to);
          if (candItem && typeof candItem === 'object' && Object.prototype.hasOwnProperty.call(candItem, 'equipped')) {
            candItem.equipped = true;
          }
        } else {
          // Atomic inline object move: remove from inventory source, return replaced item back to inventory
          if (!removedFromBench) {
            const extracted = removeItemFromSaveInventory(saveClone, sc.to);
            if (extracted) candItem = extracted;
          }
          if (prevRaw && typeof prevRaw === 'object' && prevRaw !== candItem) {
            returnItemToSaveInventory(saveClone, prevRaw);
          }
          hero.equip[nativeKey] = candItem;
          if (candItem && typeof candItem === 'object' && Object.prototype.hasOwnProperty.call(candItem, 'equipped')) {
            candItem.equipped = true;
          }
        }
        changedSlots++;
      }
      if (changedSlots === 0) {
        return { executed: false, reason: 'no_op_same_uid', isNoOp: true };
      }
      return { executed: true, reason: 'save_v3_equip_ok', channel: 'save_v3' };
    }

    if (cat === 'gems') {
      const cur = resolveEquipEntry(hero, action.slotKey, invMap);
      const eqRaw = isPlainObject(hero.equip) ? hero.equip[cur.nativeKey || action.slotKey] : null;
      const targetEq = (eqRaw && typeof eqRaw === 'object') ? eqRaw : (eqRaw !== null && eqRaw !== undefined ? findItemInSaveClone(saveClone, eqRaw) : null);
      if (!targetEq) return { executed: false, reason: 'manual_gem_socket_missing' };
      const hasSocket = Array.isArray(targetEq.gems) || num(targetEq.gemSlots !== undefined ? targetEq.gemSlots : targetEq.sockets, 0) > 0;
      if (!hasSocket) return { executed: false, reason: 'manual_gem_socket_missing' };
      if (!classifyItemSafety(targetEq, minRefine).eligible) return { executed: false, reason: 'equipped_veto' };
      if (!Array.isArray(targetEq.gems)) targetEq.gems = [];
      const alreadyHas = targetEq.gems.some((gm) => gm && String(typeof gm === 'string' ? gm : (gm.uid || gm.id || '')) === String(action.toUid));
      if (alreadyHas) return { executed: false, reason: 'no_op_same_uid', isNoOp: true };
      const useStr = targetEq.gems.length > 0 && typeof targetEq.gems[0] === 'string';
      let gemItem = useStr ? findItemInSaveClone(saveClone, action.toUid) : removeItemFromSaveInventory(saveClone, action.toUid);
      if (!gemItem && invMap.get(action.toUid)) gemItem = JSON.parse(JSON.stringify(invMap.get(action.toUid).item));
      if (!gemItem) return { executed: false, reason: 'gem_missing' };
      if (!classifyItemSafety(gemItem, minRefine).eligible) return { executed: false, reason: 'cand_veto' };
      const prevGem = targetEq.gems[0];
      if (!useStr && prevGem && typeof prevGem === 'object' && prevGem !== gemItem) {
        returnItemToSaveInventory(saveClone, prevGem);
      }
      targetEq.gems[0] = useStr ? String(action.toUid) : gemItem;
      if (Object.prototype.hasOwnProperty.call(gemItem, 'equipped')) gemItem.equipped = true;
      return { executed: true, reason: 'save_v3_gem_ok', channel: 'save_v3' };
    }

    if (cat === 'cards') {
      const cur = resolveEquipEntry(hero, action.slotKey, invMap);
      const eqRaw = isPlainObject(hero.equip) ? hero.equip[cur.nativeKey || action.slotKey] : null;
      const targetEq = (eqRaw && typeof eqRaw === 'object') ? eqRaw : (eqRaw !== null && eqRaw !== undefined ? findItemInSaveClone(saveClone, eqRaw) : null);
      if (!targetEq) return { executed: false, reason: 'manual_card_socket_missing' };
      const hasSocket = Array.isArray(targetEq.cards) || num(targetEq.cardSlots !== undefined ? targetEq.cardSlots : targetEq.slots, 0) > 0;
      if (!hasSocket) return { executed: false, reason: 'manual_card_socket_missing' };
      if (!classifyItemSafety(targetEq, minRefine).eligible) return { executed: false, reason: 'equipped_veto' };
      const probeCard = findItemInSaveClone(saveClone, action.toUid) || (invMap.get(action.toUid) && invMap.get(action.toUid).item);
      if (!probeCard) return { executed: false, reason: 'card_missing' };
      if (!classifyItemSafety(probeCard, minRefine).eligible) return { executed: false, reason: 'cand_veto' };
      if (!isCardCompatibleWithSlot(probeCard, action.slotKey)) return { executed: false, reason: 'card_slot_incompatible' };
      if (!Array.isArray(targetEq.cards)) targetEq.cards = [];
      const alreadyHas = targetEq.cards.some((cd) => cd && String(typeof cd === 'string' ? cd : (cd.uid || cd.id || '')) === String(action.toUid));
      if (alreadyHas) return { executed: false, reason: 'no_op_same_uid', isNoOp: true };
      const emptyIdx = targetEq.cards.findIndex((c) => !c);
      const slotIdx = emptyIdx >= 0 ? emptyIdx : 0;
      const useStr = targetEq.cards.some((c) => typeof c === 'string');
      let cardItem = useStr ? probeCard : (removeItemFromSaveInventory(saveClone, action.toUid) || JSON.parse(JSON.stringify(probeCard)));
      const prevCard = targetEq.cards[slotIdx];
      if (!useStr && prevCard && typeof prevCard === 'object' && prevCard !== cardItem) {
        returnItemToSaveInventory(saveClone, prevCard);
      }
      targetEq.cards[slotIdx] = useStr ? getItemDefId(cardItem) || String(action.toUid) : cardItem;
      if (Object.prototype.hasOwnProperty.call(cardItem, 'equipped')) cardItem.equipped = true;
      return { executed: true, reason: 'save_v3_card_ok', channel: 'save_v3' };
    }

    if (cat === 'stats') {
      const statField = Object.prototype.hasOwnProperty.call(hero, 'statPoints') ? 'statPoints'
        : (Object.prototype.hasOwnProperty.call(hero, 'attributePoints') ? 'attributePoints'
          : (Object.prototype.hasOwnProperty.call(hero, 'freeStats') ? 'freeStats' : ''));
      const freePts = statField ? num(hero[statField], 0) : (isPlainObject(hero.stats) ? num(hero.stats.unspent, 0) : 0);
      if (freePts <= 0) return { executed: false, reason: 'manual_respec_required' };
      const role = normalizeRole(resolveEffectiveHeroRole(hero, action.heroIndex));
      const targetStat = role === 'tank' ? 'vit' : (role === 'support' ? 'int' : 'str');
      if (!isPlainObject(hero.stats)) hero.stats = {};
      const curVal = num(hero.stats[targetStat], 0);
      const addPts = Math.min(freePts, Math.max(1, 130 - curVal));
      hero.stats[targetStat] = curVal + addPts;
      if (Array.isArray(hero.s) && hero.s.length >= 6) {
        const idxMap = { str: 0, agi: 1, vit: 2, int: 3, dex: 4, luk: 5 };
        hero.s[idxMap[targetStat]] = Math.min(130, num(hero.s[idxMap[targetStat]], 0) + addPts);
      }
      if (statField) hero[statField] = freePts - addPts;
      else hero.stats.unspent = freePts - addPts;
      return { executed: true, reason: 'save_v3_stats_ok', channel: 'save_v3' };
    }

    if (cat === 'skills') {
      const desiredMatch = String(action.toLabel || '').match(/^([a-z]+)/i);
      const desiredBranch = desiredMatch ? desiredMatch[1].toLowerCase() : '';
      let applied = false;
      if (isPlainObject(hero.loadout) && desiredBranch && ['defense', 'support', 'burst', 'farm', 'sustained'].indexOf(desiredBranch) >= 0) {
        hero.loadout.branch = desiredBranch;
        applied = true;
      }
      const skField = Object.prototype.hasOwnProperty.call(hero, 'skillPoints') ? 'skillPoints'
        : (Object.prototype.hasOwnProperty.call(hero, 'unspentSkillPoints') ? 'unspentSkillPoints' : '');
      let freeSk = skField ? num(hero[skField], 0) : 0;
      if (freeSk > 0 && isPlainObject(hero.skills)) {
        const skKeys = Object.keys(hero.skills);
        for (let i = 0; i < skKeys.length && freeSk > 0; i++) {
          const sk = skKeys[i];
          const curLv = num(hero.skills[sk], 0);
          if (typeof hero.skills[sk] === 'number' && curLv < 10) {
            const add = Math.min(freeSk, 10 - curLv);
            hero.skills[sk] = curLv + add;
            freeSk -= add;
            applied = true;
          }
        }
        if (skField) hero[skField] = freeSk;
      }
      return applied
        ? { executed: true, reason: 'save_v3_skills_ok', channel: 'save_v3' }
        : { executed: false, reason: 'manual_skill_tree_required' };
    }

    return { executed: false, reason: 'unsupported_category' };
  }

  function isSaveLikeObject(obj) {
    return !!(obj && typeof obj === 'object' && (
      Array.isArray(obj.heroes)
      || Array.isArray(obj.party)
      || Object.prototype.hasOwnProperty.call(obj, 'saveSeq')
    ));
  }

  function applyMutatedSaveFields(target, mutatedSave) {
    if (!target || typeof target !== 'object' || !mutatedSave || typeof mutatedSave !== 'object') return false;
    let touched = false;
    const keys = ['saveSeq', 'worldEpoch', 'party', 'heroes', 'inventory', 'gems', 'cards', 'bag', 'items', 'ascension', 'currentMap'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!Object.prototype.hasOwnProperty.call(mutatedSave, k)) continue;
      if (k === 'saveSeq' || k === 'worldEpoch' || k === 'party' || k === 'heroes' || Object.prototype.hasOwnProperty.call(target, k)) {
        try {
          target[k] = mutatedSave[k];
          touched = true;
        } catch (_) { /* ignore frozen/read-only property */ }
      }
    }
    return touched;
  }

  function checkPartyEqual(liveParty, targetParty) {
    if (!Array.isArray(targetParty)) return true;
    if (!Array.isArray(liveParty)) return true; // store tracks saveSeq only
    if (liveParty.length !== targetParty.length) return false;
    for (let i = 0; i < targetParty.length; i++) {
      if (String(liveParty[i]) !== String(targetParty[i])) return false;
    }
    return true;
  }

  function detectActiveCombatOrInstanceLock(save) {
    const s = save && typeof save === 'object' ? save : null;
    if (s) {
      const flagDefs = [
        ['inCombat', 'em combate ativo', 'active combat'],
        ['inBattle', 'em batalha ativa', 'active battle'],
        ['inInstance', 'em instancia ativa', 'active instance'],
        ['instanceActive', 'instancia ativa', 'active instance'],
        ['activeInstance', 'instancia ativa', 'active instance'],
        ['towerRunning', 'Torre em execucao', 'Tower run active'],
        ['covilRunning', 'Covil em execucao', 'Lair run active'],
        ['covilActive', 'Covil ativo', 'Lair active'],
        ['lairRunning', 'Covil em execucao', 'Lair run active'],
        ['abyssRunning', 'Abismo em execucao', 'Abyss run active'],
        ['wbActive', 'World Boss em andamento', 'World Boss active'],
        ['guildBossActive', 'Boss do Cla em andamento', 'Guild Boss active'],
        ['combatLocked', 'troca bloqueada por combate', 'swap locked by combat'],
        ['partyLocked', 'formacao bloqueada pelo jogo', 'party locked by game'],
      ];
      for (let i = 0; i < flagDefs.length; i++) {
        const key = flagDefs[i][0];
        if (s[key] === true) {
          return {
            locked: true,
            reasonCode: `save_flag:${key}`,
            source: 'save_v3',
            detailPt: `Jogo bloqueou troca: ${flagDefs[i][1]} (${key}=true).`,
            detailEn: `Game blocked swap: ${flagDefs[i][2]} (${key}=true).`,
          };
        }
      }
      const runState = String(s.runState || '').trim().toLowerCase();
      if (runState === 'active' || runState === 'running' || runState === 'fighting') {
        return {
          locked: true,
          reasonCode: `save_runState:${runState}`,
          source: 'save_v3',
          detailPt: `Jogo bloqueou troca: instancia/luta em estado "${runState}".`,
          detailEn: `Game blocked swap: instance/fight in state "${runState}".`,
        };
      }
    }

    try {
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        const nodes = document.querySelectorAll('div, span, p, section, dialog, [role="alert"], [role="status"], [role="dialog"]');
        const maxScan = Math.min(nodes.length || 0, 120);
        const patterns = [
          { re: /em combate|luta em andamento/i, code: 'dom_in_combat', pt: 'Luta/combate em andamento na tela do jogo.', en: 'Active combat detected on game screen.' },
          { re: /inst[aâ]ncia ativa/i, code: 'dom_active_instance', pt: 'Instancia ativa detectada na tela do jogo.', en: 'Active instance detected on game screen.' },
          { re: /n[aã]o [eé] poss[ií]vel trocar durante|troca bloqueada/i, code: 'dom_swap_blocked', pt: 'O jogo exibiu aviso de troca bloqueada durante luta/instancia.', en: 'Game displayed swap blocked notice during fight/instance.' },
          { re: /cannot swap during combat|in battle/i, code: 'dom_in_combat_en', pt: 'Combate ativo detectado (aviso do jogo).', en: 'Cannot swap during active combat (game notice).' },
          { re: /verificando a sua party/i, code: 'dom_verifying_party', pt: 'O jogo esta verificando a party no momento.', en: 'Game is currently verifying the party.' },
        ];
        for (let i = 0; i < maxScan; i++) {
          const el = nodes[i];
          if (!el) continue;
          if (el.id === ROOT_ID) continue;
          if (typeof el.closest === 'function' && el.closest('#' + ROOT_ID)) continue;
          if (el.children && el.children.length > 4) continue;
          const txt = String(el.textContent || '').trim();
          if (!txt || txt.length > 260) continue;
          for (let p = 0; p < patterns.length; p++) {
            if (patterns[p].re.test(txt)) {
              return {
                locked: true,
                reasonCode: patterns[p].code,
                source: 'dom',
                detailPt: patterns[p].pt,
                detailEn: patterns[p].en,
              };
            }
          }
        }
      }
    } catch (_) { /* ignore */ }

    return {
      locked: false,
      reasonCode: 'none',
      source: 'none',
      detailPt: 'Sem bloqueio de combate/instancia detectado.',
      detailEn: 'No active combat/instance lock detected.',
    };
  }

  function tryNativeDomRehydrateFallback(mutatedSave) {
    try {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
        return { clicked: false, label: '', selector: '' };
      }
      const btns = document.querySelectorAll('button, [role="button"]');
      const maxScan = Math.min(btns.length || 0, 80);
      const destructiveRe = /vender|excluir|deletar|apagar|reset|abandona|sell|delete|destroy|discard|buy|comprar/i;
      const safeTextRe = /^(sincronizar|aplicar time|confirmar time|salvar formacao|apply party|sync save)$/i;
      const safeActions = ['sync', 'reload-save', 'apply-party'];

      for (let i = 0; i < maxScan; i++) {
        const el = btns[i];
        if (!el || el.id === ROOT_ID) continue;
        if (typeof el.closest === 'function' && el.closest('#' + ROOT_ID)) continue;
        if (el.disabled === true) continue;
        const label = String(el.textContent || '').trim();
        const ariaLabel = typeof el.getAttribute === 'function' ? String(el.getAttribute('aria-label') || '').trim() : '';
        const combined = `${label} ${ariaLabel}`.trim();
        if (combined && destructiveRe.test(combined)) continue;

        const rioSyncAttr = typeof el.getAttribute === 'function' ? el.getAttribute('data-rio-sync') : null;
        const dataAct = typeof el.getAttribute === 'function' ? String(el.getAttribute('data-action') || '').trim().toLowerCase() : '';
        const matchedAttr = (rioSyncAttr !== null && rioSyncAttr !== '' && rioSyncAttr !== 'false')
          || safeActions.indexOf(dataAct) >= 0;
        const matchedText = label && safeTextRe.test(label);
        if (!matchedAttr && !matchedText) continue;
        if (typeof el.click === 'function') {
          try {
            el.click();
            return {
              clicked: true,
              label: label || ariaLabel || dataAct || 'data-rio-sync',
              selector: rioSyncAttr !== null && rioSyncAttr !== '' ? '[data-rio-sync]' : (dataAct ? `[data-action="${dataAct}"]` : 'button:text'),
              saveSeq: mutatedSave && mutatedSave.saveSeq !== undefined ? mutatedSave.saveSeq : null,
            };
          } catch (_) { /* ignore click error */ }
        }
      }
    } catch (_) { /* ignore */ }
    return { clicked: false, label: '', selector: '' };
  }

  const NATIVE_LS_SET = (typeof Storage === 'function' && Storage.prototype && typeof Storage.prototype.setItem === 'function')
    ? Storage.prototype.setItem
    : null;
  const NATIVE_LS_GET = (typeof Storage === 'function' && Storage.prototype && typeof Storage.prototype.getItem === 'function')
    ? Storage.prototype.getItem
    : null;

  function nativeLocalStorageSet(key, val) {
    if (NATIVE_LS_SET) {
      try { NATIVE_LS_SET.call(window.localStorage, key, val); return; } catch (_) { /* fall back */ }
    }
    window.localStorage.setItem(key, val);
  }

  function nativeLocalStorageGet(key) {
    if (NATIVE_LS_GET) {
      try { return NATIVE_LS_GET.call(window.localStorage, key); } catch (_) { /* fall back */ }
    }
    return window.localStorage.getItem(key);
  }

  function unwrapSaveContainer(val) {
    if (!val || typeof val !== 'object') return null;
    if (isSaveLikeObject(val)) return val;
    if (val.current && typeof val.current === 'object') {
      const fromRef = isSaveLikeObject(val.current) ? val.current : (val.current.save || val.current.state || val.current.game || val.current.data);
      if (isSaveLikeObject(fromRef)) return fromRef;
    }
    if (isSaveLikeObject(val.save)) return val.save;
    if (isSaveLikeObject(val.state)) return val.state;
    if (isSaveLikeObject(val.game)) return val.game;
    if (isSaveLikeObject(val.data)) return val.data;
    return null;
  }

  function collectFiberProbeRoots() {
    const out = [];
    const seen = new Set();
    const pushEl = (el) => {
      if (!el || typeof el !== 'object' || el.id === ROOT_ID || seen.has(el)) return;
      seen.add(el);
      out.push(el);
    };
    try {
      if (typeof document !== 'undefined') {
        if (typeof document.querySelector === 'function') {
          ['#root', '#app', '#game'].forEach((sel) => {
            const el = document.querySelector(sel);
            pushEl(el);
            if (el && el.firstElementChild) pushEl(el.firstElementChild);
          });
        }
        if (document.body && document.body.children) {
          const kids = document.body.children;
          const lim = Math.min(kids.length || 0, 12);
          for (let i = 0; i < lim; i++) {
            const k = kids[i];
            pushEl(k);
            if (k && k.firstElementChild) pushEl(k.firstElementChild);
          }
        }
      }
    } catch (_) { /* ignore */ }
    return out;
  }

  function maskStorageKeyName(key) {
    const s = String(key || '');
    if (s.startsWith(SAVE_PREFIX)) {
      const uuid = s.slice(SAVE_PREFIX.length);
      return `${SAVE_PREFIX}${uuid.length > 10 ? uuid.slice(0, 4) + '...' + uuid.slice(-4) : uuid}`;
    }
    return s;
  }

  function auditGameStorageKeys(activeSaveKey) {
    const denyRe = /^(sb-|rio\.)|auth|token|cookie|session|jwt|secret/i;
    const gameMatchRe = /idle-ragnarok|ragnaidle|save|party|deck/i;
    const localKeys = [];
    const fallbackLocalKeys = [];
    const sessionKeys = [];
    let activeSummary = null;

    try {
      const len = window.localStorage.length;
      for (let i = 0; i < len; i++) {
        const k = window.localStorage.key(i);
        if (!k || denyRe.test(k)) continue;
        const masked = maskStorageKeyName(k);
        if (gameMatchRe.test(k)) localKeys.push(masked);
        else fallbackLocalKeys.push(masked);
      }
    } catch (_) { /* ignore */ }
    if (activeSaveKey && !denyRe.test(activeSaveKey)) {
      const maskedActive = maskStorageKeyName(activeSaveKey);
      if (localKeys.indexOf(maskedActive) < 0) localKeys.unshift(maskedActive);
    }
    if (!localKeys.length && fallbackLocalKeys.length) {
      fallbackLocalKeys.slice(0, 12).forEach((k) => localKeys.push(k));
    }
    try {
      if (typeof window.sessionStorage === 'object' && window.sessionStorage) {
        const slen = window.sessionStorage.length;
        for (let i = 0; i < slen; i++) {
          const k = window.sessionStorage.key(i);
          if (!k || denyRe.test(k)) continue;
          if (gameMatchRe.test(k)) sessionKeys.push(maskStorageKeyName(k));
        }
      }
    } catch (_) { /* ignore */ }
    if (activeSaveKey) {
      try {
        const raw = nativeLocalStorageGet(activeSaveKey);
        if (raw) {
          const p = JSON.parse(raw);
          activeSummary = {
            saveKeyMasked: maskStorageKeyName(activeSaveKey),
            rawLength: raw.length,
            saveSeq: p.saveSeq !== undefined ? p.saveSeq : null,
            worldEpoch: p.worldEpoch !== undefined ? String(p.worldEpoch) : null,
            lastTick: p.lastTick !== undefined ? p.lastTick : null,
            leaderId: p.leaderId !== undefined ? String(p.leaderId) : null,
            party: Array.isArray(p.party) ? p.party.slice(0, PARTY_SIZE) : [],
          };
        }
      } catch (_) { /* ignore */ }
    }
    const audit = {
      auditedAt: new Date().toISOString(),
      localGameKeys: localKeys.slice(0, 24),
      localKeys: localKeys.slice(0, 24),
      localKeysCount: localKeys.length,
      sessionGameKeys: sessionKeys.slice(0, 16),
      sessionKeys: sessionKeys.slice(0, 16),
      indexedDbNames: (STATE.lastStorageAudit && Array.isArray(STATE.lastStorageAudit.indexedDbNames))
        ? STATE.lastStorageAudit.indexedDbNames
        : [],
      activeSummary,
    };
    STATE.lastStorageAudit = audit;
    try {
      if (typeof indexedDB !== 'undefined' && indexedDB && typeof indexedDB.databases === 'function') {
        indexedDB.databases().then((dbs) => {
          if (STATE.disposed || !Array.isArray(dbs)) return;
          const names = dbs.map((d) => d && d.name ? String(d.name) : '').filter((n) => n && !denyRe.test(n)).slice(0, 16);
          if (STATE.lastStorageAudit) STATE.lastStorageAudit.indexedDbNames = names;
        }).catch(() => {});
      }
    } catch (_) { /* ignore */ }
    return audit;
  }

  // ----------------------------- Inline ESM Store (/assets/jogo-*.js), Allowlist & Catalog Resilience
  const PERMITIDAS = Object.freeze(new Set([
    'equipItem',
    'unequipSlot',
    'setLoadout',
    'levelTreeSkill',
    'setCompanionSpecies',
    'hydrateInventoryFromServer',
    'persistNow',
    'allocStatMany',
    'setParty',
    'salvarDeck',
    'inv_socket_card',
    'inv_unsocket_card',
    'gema_engastar',
    'equip_swap',
    'party_swap',
    'skills_apply',
    'stats_apply',
  ]));

  function resolveNativeGameStore(modOpt) {
    const mod = modOpt || getCachedGameEsmModule();
    if (!mod || typeof mod !== 'object') return null;
    const vals = Object.values(mod);
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (!v || (typeof v !== 'object' && typeof v !== 'function')) continue;
      try {
        if (typeof v.getState === 'function' && v.getState() && typeof v.getState().equipItem === 'function') {
          return v;
        }
      } catch (_) { /* ignore */ }
    }
    if (mod.actions && typeof mod.actions === 'object') {
      return { getState: () => mod.actions };
    }
    return null;
  }

  function resolveExactGameRpc(modOpt, rpcName) {
    if (!PERMITIDAS.has(rpcName)) return null;
    const mod = modOpt || getCachedGameEsmModule();
    if (!mod || typeof mod !== 'object') return null;
    const vals = Object.values(mod);
    for (let i = 0; i < vals.length; i++) {
      const fn = vals[i];
      if (typeof fn !== 'function') continue;
      try {
        const src = String(fn);
        const matches = src.match(/"[a-z][a-z0-9_]*_[a-z0-9_]+"/g) || [];
        if (src.length < 240 && matches.length === 1 && matches[0] === `"${rpcName}"`) {
          return fn;
        }
      } catch (_) { /* ignore */ }
    }
    if (mod.actions && typeof mod.actions[rpcName] === 'function') return mod.actions[rpcName].bind(mod.actions);
    if (typeof mod[rpcName] === 'function') return mod[rpcName].bind(mod);
    return null;
  }

  function captureAccountInventorySnapshot(accountState) {
    const c = accountState && typeof accountState === 'object' ? accountState : {};
    const itemUids = new Set();
    const cardTotals = Object.create(null);
    let gemTotal = 0;
    const seen = new Set();
    const visit = (x) => {
      if (!x || typeof x !== 'object' || !x.uid || seen.has(String(x.uid))) return;
      seen.add(String(x.uid));
      const gArr = Array.isArray(x.gemas) ? x.gemas : (Array.isArray(x.gems) ? x.gems : []);
      gemTotal += gArr.filter(Boolean).length;
      const kindStr = String(x.kind || x.type || '').toLowerCase();
      if (kindStr === 'gema' || kindStr === 'gem') {
        gemTotal++;
        return;
      }
      const aegis = String(x.aegis || x.defId || '');
      const hasSlots = (Array.isArray(x.cards) && x.cards.length > 0) || num(x.slots, 0) > 0;
      if (/(?:_Card$|^Card_|_Card_)/i.test(aegis) && !hasSlots) {
        cardTotals[aegis] = (cardTotals[aegis] || 0) + 1;
      } else {
        itemUids.add(String(x.uid));
      }
      const cArr = Array.isArray(x.cards) ? x.cards : [];
      for (let ci = 0; ci < cArr.length; ci++) {
        const ck = cArr[ci];
        if (!ck) continue;
        const cName = typeof ck === 'string' ? ck : String(ck.aegis || ck.defId || ck.id || '');
        if (cName) cardTotals[cName] = (cardTotals[cName] || 0) + 1;
      }
    };
    const inv = Array.isArray(c.inventory) ? c.inventory : [];
    for (let i = 0; i < inv.length; i++) visit(inv[i]);
    const heroes = Array.isArray(c.heroes) ? c.heroes : [];
    for (let hi = 0; hi < heroes.length; hi++) {
      const eq = heroes[hi] && isPlainObject(heroes[hi].equip) ? heroes[hi].equip : {};
      Object.values(eq).forEach(visit);
    }
    return { itemUids, cardTotals, gemTotal };
  }

  function verifyAccountInventorySnapshot(beforeSnap, afterSnap) {
    if (!beforeSnap || !afterSnap) {
      return { ok: false, missingItemUids: [], cardCountDiffs: [], gemTotalBefore: 0, gemTotalAfter: 0, totalItemsAfter: 0 };
    }
    const missingItemUids = [];
    beforeSnap.itemUids.forEach((uid) => {
      if (!afterSnap.itemUids.has(uid)) missingItemUids.push(uid);
    });
    const allCardKeys = new Set(Object.keys(beforeSnap.cardTotals).concat(Object.keys(afterSnap.cardTotals)));
    const cardCountDiffs = [];
    allCardKeys.forEach((k) => {
      const b = beforeSnap.cardTotals[k] || 0;
      const a = afterSnap.cardTotals[k] || 0;
      if (b !== a) cardCountDiffs.push({ card: k, before: b, after: a });
    });
    const gemOk = afterSnap.gemTotal === beforeSnap.gemTotal;
    return {
      ok: missingItemUids.length === 0 && cardCountDiffs.length === 0 && gemOk,
      missingItemUids,
      cardCountDiffs,
      gemTotalBefore: beforeSnap.gemTotal,
      gemTotalAfter: afterSnap.gemTotal,
      totalItemsAfter: afterSnap.itemUids.size,
      checkedAt: new Date().toISOString(),
    };
  }

  function fmtCompactNumber(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n === 0) return '0';
    const abs = Math.abs(n);
    const fmt = (x, dec) => x.toFixed(dec).replace('.', ',');
    if (abs >= 1e12) return `${fmt(n / 1e12, 2)} tri`;
    if (abs >= 1e9) return `${fmt(n / 1e9, 2)} bi`;
    if (abs >= 1e6) return `${fmt(n / 1e6, 1)} mi`;
    if (abs >= 1e3) return `${fmt(n / 1e3, abs >= 1e4 ? 0 : 1)} mil`;
    return String(Math.round(n));
  }

  function getWhoGoesMode() {
    const raw = String((typeof PROFILE_CONFIG !== 'undefined' && PROFILE_CONFIG && PROFILE_CONFIG.whoGoesMode) || 'best_comp').trim().toLowerCase();
    return WHO_GOES_MODES.indexOf(raw) >= 0 ? raw : 'best_comp';
  }

  function setWhoGoesMode(nextMode) {
    const m = WHO_GOES_MODES.indexOf(String(nextMode || '').toLowerCase()) >= 0 ? String(nextMode).toLowerCase() : 'best_comp';
    PROFILE_CONFIG.whoGoesMode = m;
    try { quartetCache.clear(); contentMatrixCache.clear(); } catch (_) { /* ignore */ }
    STATE.lastSimulation = null;
    scheduleRender();
    return m;
  }

  function getPickedHeroIds() {
    const arr = PROFILE_CONFIG && Array.isArray(PROFILE_CONFIG.pickedHeroIds) ? PROFILE_CONFIG.pickedHeroIds : [];
    return arr.map((x) => String(x)).filter(Boolean).slice(0, PARTY_SIZE);
  }

  function togglePickedHeroId(heroId) {
    const id = String(heroId || '').trim();
    if (!id) return getPickedHeroIds();
    const cur = getPickedHeroIds();
    const idx = cur.indexOf(id);
    if (idx >= 0) cur.splice(idx, 1);
    else if (cur.length < PARTY_SIZE) cur.push(id);
    PROFILE_CONFIG.pickedHeroIds = cur;
    try { quartetCache.clear(); contentMatrixCache.clear(); } catch (_) { /* ignore */ }
    STATE.lastSimulation = null;
    scheduleRender();
    return cur;
  }

  function getSelectedCovilId() {
    const raw = String((PROFILE_CONFIG && PROFILE_CONFIG.selectedCovilId) || 'covil_baphomet').trim().toLowerCase();
    return COVIL_BOSS_CATALOG[raw] ? raw : 'covil_baphomet';
  }

  function setSelectedCovilId(covilId) {
    const id = COVIL_BOSS_CATALOG[String(covilId || '').toLowerCase()] ? String(covilId).toLowerCase() : 'covil_baphomet';
    PROFILE_CONFIG.selectedCovilId = id;
    try { quartetCache.clear(); contentMatrixCache.clear(); } catch (_) { /* ignore */ }
    STATE.lastSimulation = null;
    scheduleRender();
    return id;
  }

  function getSelectedDeckIds() {
    const arr = PROFILE_CONFIG && Array.isArray(PROFILE_CONFIG.selectedDeckIds) ? PROFILE_CONFIG.selectedDeckIds : [];
    const valid = new Set(IN_GAME_DECK_CATALOG.map((d) => d.deckId));
    return arr.map((x) => String(x)).filter((id) => valid.has(id)).slice(0, IN_GAME_DECK_MAX);
  }

  function toggleSelectedDeckId(deckId) {
    const id = String(deckId || '').trim();
    if (!IN_GAME_DECK_CATALOG.some((d) => d.deckId === id)) return getSelectedDeckIds();
    const cur = getSelectedDeckIds();
    const idx = cur.indexOf(id);
    if (idx >= 0) cur.splice(idx, 1);
    else if (cur.length < IN_GAME_DECK_MAX) cur.push(id);
    PROFILE_CONFIG.selectedDeckIds = cur;
    scheduleRender();
    return cur;
  }

  async function executeNativeGamePlanAsync(plan, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const mod = o.esmMod || getCachedGameEsmModule();
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock && lock.locked) {
      return { ok: false, reason: 'combat_locked', appliedSteps: [], skippedSteps: [], snapshotAudit: null, savedDecks: [] };
    }
    const store = resolveNativeGameStore(mod);
    if (!store || typeof store.getState !== 'function') {
      return { ok: false, reason: 'esm_store_unavailable', appliedSteps: [], skippedSteps: [], snapshotAudit: null, savedDecks: [] };
    }
    const getSt = () => store.getState() || {};
    const runAction = (name, args) => {
      if (!PERMITIDAS.has(name)) throw new Error(`action_not_allowed:${name}`);
      const fn = getSt()[name];
      if (typeof fn !== 'function') return { ok: false, skipped: true, reason: `missing_action:${name}` };
      return fn.apply(getSt(), Array.isArray(args) ? args : (args !== undefined ? [args] : []));
    };

    const readAccount = () => {
      const s = getSt();
      return { account: s.account || {}, heroes: Array.isArray(s.heroes) ? s.heroes : [], inventory: Array.isArray(s.inventory) ? s.inventory : [] };
    };
    const bazarSet = extractActiveBazarUidSet(STATE.save, mod);
    const minRefine = o.minRefineProtect !== undefined ? num(o.minRefineProtect, getMinRefineProtect()) : getMinRefineProtect();
    const beforeSnap = captureAccountInventorySnapshot(readAccount());
    const appliedSteps = [];
    const skippedSteps = [];
    const savedDecks = [];
    const p = plan && typeof plan === 'object' ? plan : {};

    const findInvItem = (uid) => readAccount().inventory.find((x) => x && String(x.uid) === String(uid));
    const findHero = (hid) => readAccount().heroes.find((h) => h && String(h.id) === String(hid));
    const findAnyItem = (uid) => {
      const invIt = findInvItem(uid);
      if (invIt) return invIt;
      const hs = readAccount().heroes;
      for (let hi = 0; hi < hs.length; hi++) {
        const vals = Object.values(hs[hi] && isPlainObject(hs[hi].equip) ? hs[hi].equip : {});
        for (let vi = 0; vi < vals.length; vi++) {
          if (vals[vi] && String(vals[vi].uid) === String(uid)) return vals[vi];
        }
      }
      return null;
    };

    const rpcUnsocket = resolveExactGameRpc(mod, 'inv_unsocket_card');
    const rpcSocket = resolveExactGameRpc(mod, 'inv_socket_card');

    // 1) Release cards (liberar[])
    const liberarList = Array.isArray(p.liberar) ? p.liberar : [];
    for (let i = 0; i < liberarList.length; i++) {
      const lb = liberarList[i];
      const uid = lb.uid || lb.fromEquipUid;
      const cardAegis = lb.carta || lb.cardAegis;
      if (!uid || !cardAegis || !rpcUnsocket) { skippedSteps.push({ step: 'liberar', uid, reason: 'rpc_unavailable' }); continue; }
      const srcItem = findAnyItem(uid);
      if (!srcItem || !classifyItemSafety(srcItem, minRefine, bazarSet).eligible) {
        skippedSteps.push({ step: 'liberar', uid, reason: 'safety_veto' });
        continue;
      }
      const cardsArr = Array.isArray(srcItem.cards) ? srcItem.cards : [];
      const pos = cardsArr.indexOf(cardAegis);
      if (pos < 0) { skippedSteps.push({ step: 'liberar', uid, reason: 'card_absent' }); continue; }
      const res = await rpcUnsocket(uid, pos + 1);
      if (res && res.ok === false) { skippedSteps.push({ step: 'liberar', uid, reason: String(res.error || 'rpc_rejected') }); continue; }
      appliedSteps.push({ step: 'inv_unsocket_card', uid, card: cardAegis });
      if (typeof getSt().hydrateInventoryFromServer === 'function') await runAction('hydrateInventoryFromServer');
    }

    // 2) Set party (optional, e.g. for decks)
    if (Array.isArray(p.party) && p.party.length > 0 && typeof getSt().setParty === 'function') {
      runAction('setParty', [p.party.slice(0, PARTY_SIZE)]);
      appliedSteps.push({ step: 'setParty', count: Math.min(PARTY_SIZE, p.party.length) });
    }

    // 3) Equip/unequip slots with readback
    const heroPlans = Array.isArray(p.herois) ? p.herois : [];
    for (let hi = 0; hi < heroPlans.length; hi++) {
      const hp = heroPlans[hi];
      const hObj = findHero(hp.id);
      if (!hObj) { skippedSteps.push({ step: 'hero', heroId: hp.id, reason: 'hero_missing' }); continue; }
      const eqMap = isPlainObject(hp.equip) ? hp.equip : {};
      const slotKeys = Object.keys(eqMap);
      for (let si = 0; si < slotKeys.length; si++) {
        const slot = slotKeys[si];
        const targetUid = eqMap[slot] || null;
        const curUid = (hObj.equip && hObj.equip[slot] && hObj.equip[slot].uid) || null;
        if (curUid === targetUid) continue;
        if (targetUid) {
          const it = findInvItem(targetUid);
          if (!it) { skippedSteps.push({ step: 'equip', heroId: hp.id, slot, uid: targetUid, reason: 'not_in_inventory' }); continue; }
          const safe = classifyItemSafety(it, minRefine, bazarSet);
          if (!safe.eligible) { skippedSteps.push({ step: 'equip', heroId: hp.id, slot, uid: targetUid, reason: safe.vetoReason }); continue; }
          runAction('equipItem', [hp.id, targetUid, slot, true]);
          const afterUid = (findHero(hp.id).equip && findHero(hp.id).equip[slot] && findHero(hp.id).equip[slot].uid) || null;
          if (afterUid === targetUid) appliedSteps.push({ step: 'equipItem', heroId: hp.id, slot, uid: targetUid });
          else skippedSteps.push({ step: 'equip', heroId: hp.id, slot, uid: targetUid, reason: 'rejected_by_host' });
        } else {
          runAction('unequipSlot', [hp.id, slot]);
          appliedSteps.push({ step: 'unequipSlot', heroId: hp.id, slot });
        }
      }
    }

    // 4) Socket planned cards
    if (rpcSocket) {
      for (let hi = 0; hi < heroPlans.length; hi++) {
        const hp = heroPlans[hi];
        const cardPlanMap = isPlainObject(hp.cartas) ? hp.cartas : {};
        const itemUids = Object.keys(cardPlanMap);
        for (let ui = 0; ui < itemUids.length; ui++) {
          const itemUid = itemUids[ui];
          const wanted = Array.isArray(cardPlanMap[itemUid]) ? cardPlanMap[itemUid] : [];
          const tgtItem = findAnyItem(itemUid);
          if (!tgtItem || !classifyItemSafety(tgtItem, minRefine, bazarSet).eligible) continue;
          const curCards = Array.isArray(tgtItem.cards) ? tgtItem.cards.filter(Boolean) : [];
          for (let wi = 0; wi < wanted.length; wi++) {
            const cAegis = wanted[wi];
            if (curCards.indexOf(cAegis) >= 0) continue;
            const looseCard = readAccount().inventory.find((x) => x && x.aegis === cAegis && classifyItemSafety(x, minRefine, bazarSet).eligible);
            if (!looseCard) { skippedSteps.push({ step: 'socket_card', itemUid, card: cAegis, reason: 'card_not_free' }); continue; }
            const r = await rpcSocket(itemUid, looseCard.uid);
            if (r && r.ok === false) { skippedSteps.push({ step: 'socket_card', itemUid, card: cAegis, reason: String(r.error || 'rpc_rejected') }); continue; }
            appliedSteps.push({ step: 'inv_socket_card', itemUid, cardUid: looseCard.uid, card: cAegis });
            if (typeof getSt().hydrateInventoryFromServer === 'function') await runAction('hydrateInventoryFromServer');
          }
        }
      }
    }

    // 5) Skills (levelTreeSkill prerequisite loop + setLoadout) + homunculus + free stat points
    for (let hi = 0; hi < heroPlans.length; hi++) {
      const hp = heroPlans[hi];
      const learnList = Array.isArray(hp.aprender) ? hp.aprender : [];
      if (learnList.length > 0 && typeof getSt().levelTreeSkill === 'function') {
        for (let pass = 0; pass < 6; pass++) {
          let progressed = false;
          for (let li = 0; li < learnList.length; li++) {
            const a = learnList[li];
            let lv = (findHero(hp.id) && findHero(hp.id).loadout && findHero(hp.id).loadout.levels && findHero(hp.id).loadout.levels[a.skill]) || 0;
            while (lv < num(a.para, 0)) {
              runAction('levelTreeSkill', [hp.id, a.skill]);
              const nextLv = (findHero(hp.id) && findHero(hp.id).loadout && findHero(hp.id).loadout.levels && findHero(hp.id).loadout.levels[a.skill]) || 0;
              if (nextLv === lv) break;
              lv = nextLv;
              progressed = true;
              appliedSteps.push({ step: 'levelTreeSkill', heroId: hp.id, skill: a.skill, level: lv });
            }
          }
          if (!progressed) break;
        }
      }
      if (isPlainObject(hp.loadout) && typeof getSt().setLoadout === 'function') {
        ['core', 'support', 'passive'].forEach((slotType) => {
          if (Array.isArray(hp.loadout[slotType]) && hp.loadout[slotType].length > 0) {
            runAction('setLoadout', [hp.id, slotType, hp.loadout[slotType]]);
            appliedSteps.push({ step: 'setLoadout', heroId: hp.id, slotType });
          }
        });
      }
      if (hp.especie && typeof getSt().setCompanionSpecies === 'function') {
        runAction('setCompanionSpecies', [hp.id, hp.especie]);
        appliedSteps.push({ step: 'setCompanionSpecies', heroId: hp.id, species: hp.especie });
      }
      if (isPlainObject(hp.atributos) && typeof getSt().allocStatMany === 'function') {
        const curStats = (findHero(hp.id) && findHero(hp.id).stats) || {};
        Object.keys(hp.atributos).forEach((statKey) => {
          const delta = Math.round(num(hp.atributos[statKey], 0) - num(curStats[statKey], 0));
          if (delta > 0) {
            runAction('allocStatMany', [hp.id, statKey, delta]);
            appliedSteps.push({ step: 'allocStatMany', heroId: hp.id, statKey, delta });
          }
        });
      }
    }

    // 6) Optional salvarDeck + persistNow
    if (p.deckName && typeof getSt().salvarDeck === 'function') {
      const deckErr = runAction('salvarDeck', [String(p.deckName)]);
      if (typeof deckErr === 'string' && deckErr) skippedSteps.push({ step: 'salvarDeck', deckName: p.deckName, reason: deckErr });
      else { savedDecks.push(String(p.deckName)); appliedSteps.push({ step: 'salvarDeck', deckName: String(p.deckName) }); }
    }
    if (typeof getSt().persistNow === 'function') {
      runAction('persistNow', []);
      appliedSteps.push({ step: 'persistNow' });
    }

    const afterSnap = captureAccountInventorySnapshot(readAccount());
    const snapshotAudit = verifyAccountInventorySnapshot(beforeSnap, afterSnap);
    STATE.lastAccountSnapshotAudit = snapshotAudit;
    return {
      ok: snapshotAudit.ok,
      reason: snapshotAudit.ok ? 'ok' : 'snapshot_mismatch',
      appliedSteps,
      skippedSteps,
      snapshotAudit,
      savedDecks,
    };
  }

  async function executeNativeGemsPlanAsync(gemPlan, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const mod = o.esmMod || getCachedGameEsmModule();
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock && lock.locked) {
      return { ok: false, reason: 'combat_locked', socketedCount: 0, skipped: [], gemTotalBefore: 0, gemTotalAfter: 0 };
    }
    const store = resolveNativeGameStore(mod);
    const rpcGem = resolveExactGameRpc(mod, 'gema_engastar');
    if (!store || !rpcGem) {
      return { ok: false, reason: 'gem_rpc_unavailable', socketedCount: 0, skipped: [], gemTotalBefore: 0, gemTotalAfter: 0 };
    }
    const getSt = () => store.getState() || {};
    const readAccount = () => {
      const s = getSt();
      return { account: s.account || {}, heroes: Array.isArray(s.heroes) ? s.heroes : [], inventory: Array.isArray(s.inventory) ? s.inventory : [] };
    };
    const bazarSet = extractActiveBazarUidSet(STATE.save, mod);
    const minRefine = o.minRefineProtect !== undefined ? num(o.minRefineProtect, getMinRefineProtect()) : getMinRefineProtect();
    const beforeSnap = captureAccountInventorySnapshot(readAccount());
    const list = Array.isArray(gemPlan) ? gemPlan : [];
    const skipped = [];
    let socketedCount = 0;

    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (!g || !g.peca || !g.gema) continue;
      const acc = readAccount();
      const piece = acc.inventory.find((x) => x && x.uid === g.peca && String(x.kind || '').toLowerCase() !== 'gema')
        || acc.heroes.reduce((found, h) => found || Object.values((h && h.equip) || {}).find((x) => x && x.uid === g.peca) || null, null);
      const looseGem = acc.inventory.find((x) => x && x.uid === g.gema && /^(gema|gem)$/i.test(String(x.kind || x.type || '')));
      if (!piece) { skipped.push({ peca: g.peca, gema: g.gema, reason: 'piece_missing' }); continue; }
      if (!looseGem) { skipped.push({ peca: g.peca, gema: g.gema, reason: 'gem_not_loose' }); continue; }
      const pSafe = classifyItemSafety(piece, minRefine, bazarSet);
      if (!pSafe.eligible) { skipped.push({ peca: g.peca, gema: g.gema, reason: `piece:${pSafe.vetoReason}` }); continue; }
      const gSafe = classifyItemSafety(looseGem, minRefine, bazarSet);
      if (!gSafe.eligible) { skipped.push({ peca: g.peca, gema: g.gema, reason: `gem:${gSafe.vetoReason}` }); continue; }

      const r = await rpcGem(g.peca, g.gema);
      if (r && r.ok === false) { skipped.push({ peca: g.peca, gema: g.gema, reason: String(r.error || 'rpc_rejected') }); continue; }
      socketedCount++;
      if (typeof getSt().hydrateInventoryFromServer === 'function') await getSt().hydrateInventoryFromServer();
    }

    const afterSnap = captureAccountInventorySnapshot(readAccount());
    const gemOk = afterSnap.gemTotal === beforeSnap.gemTotal;
    return {
      ok: gemOk && socketedCount > 0,
      reason: !gemOk ? 'gem_total_changed' : (socketedCount > 0 ? 'ok' : 'nothing_socketed'),
      socketedCount,
      skipped,
      gemTotalBefore: beforeSnap.gemTotal,
      gemTotalAfter: afterSnap.gemTotal,
      costWarningPt: 'Engastar e gratis, mas TIRAR a gema depois custa Fragmentos de Gema, zeny ou cupons no jogo.',
      costWarningEn: 'Socketing is free, but REMOVING a gem later costs Gem Fragments, zeny, or coupons in-game.',
    };
  }

  async function saveSelectedInGameDecksAsync(deckIdsOpt, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const requested = (Array.isArray(deckIdsOpt) && deckIdsOpt.length > 0 ? deckIdsOpt : getSelectedDeckIds()).slice(0, IN_GAME_DECK_MAX);
    if (!requested.length) return { ok: false, reason: 'no_decks_selected', savedDecks: [], skippedDecks: [], maxDecks: IN_GAME_DECK_MAX };
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock && lock.locked) return { ok: false, reason: 'combat_locked', savedDecks: [], skippedDecks: requested.slice(), maxDecks: IN_GAME_DECK_MAX };

    const savedDecks = [];
    const skippedDecks = [];
    for (let i = 0; i < requested.length; i++) {
      const def = IN_GAME_DECK_CATALOG.find((d) => d.deckId === requested[i]);
      if (!def) { skippedDecks.push({ deckId: requested[i], reason: 'unknown_deck' }); continue; }
      const sim = simulateQuartets(STATE.save, { mode: def.mode, target: def.mode === 'torre' ? 50 : 1, force: true });
      const best = sim && Array.isArray(sim.top) && sim.top[0] ? sim.top[0] : null;
      const party = best && Array.isArray(best.members) ? best.members.map((m) => m.heroId) : [];
      if (!party.length) { skippedDecks.push({ deckId: def.deckId, reason: 'no_party' }); continue; }
      const exec = await executeNativeGamePlanAsync({ deckName: def.deckName, party, herois: party.map((id) => ({ id, equip: {}, cartas: {}, aprender: [], loadout: {} })), liberar: [] }, o);
      if (exec.savedDecks && exec.savedDecks.length > 0) savedDecks.push(def.deckName);
      else skippedDecks.push({ deckId: def.deckId, deckName: def.deckName, reason: exec.reason || 'save_deck_failed' });
    }
    return { ok: savedDecks.length > 0, savedDecks, skippedDecks, maxDecks: IN_GAME_DECK_MAX };
  }

  function simulateAbyssNightmareMap(save, mapIdOpt, difficultyOpt, teamMembersOpt) {
    const rawMap = String(mapIdOpt || getAbyssMap()).trim().toLowerCase();
    const mapId = ABYSS_MAP_ORDER.find((id) => {
      const c = ABYSS_MAP_CATALOG[id];
      return id === rawMap || c.officialMapId === rawMap || c.saveMapAliases.indexOf(rawMap) >= 0;
    }) || 'magma_3';
    const mapCfg = ABYSS_MAP_CATALOG[mapId];
    const diff = ABYSS_DIFFICULTIES.indexOf(String(difficultyOpt || getAbyssDifficulty()).toLowerCase()) >= 0
      ? String(difficultyOpt || getAbyssDifficulty()).toLowerCase()
      : 'abismo';
    const isAbyss = diff === 'abismo';
    const isNightmare = diff === 'pesadelo';

    const potionHealPct = isAbyss ? (mapId === 'magma_3' ? 0 : 70) : 100;
    const healEfficiency = isAbyss ? 0.75 : 1.0;
    const lifestealEfficiency = isAbyss ? (mapId === 'magma_3' ? 0.10 : 0.75) : 1.0;
    const mobsOnField = isAbyss ? (mapId === 'varmundt_1' ? 9 : 7) : 6;
    const spawnsPerMin = isAbyss ? (mapId === 'varmundt_1' ? 65 : 55) : 50;
    const reviveDelaySec = 30;

    const catCommon = resolveCatalogTargetProfile(mapId, 1);
    const baseCommonHp = catCommon && catCommon.hp
      ? catCommon.hp * (isAbyss ? 16 : (isNightmare ? 1 : 0.3))
      : (isAbyss ? 1.07e13 : (isNightmare ? 6.68e11 : 1.2e11));
    const baseMvpHp = isAbyss ? 1.62e14 : (isNightmare ? 2.58e13 : 4.5e12);
    const baseFieldDps = isAbyss ? 1.25e5 : (isNightmare ? 1.8e5 : 9e4);
    const mvpExtraDps = isAbyss ? 4.2e4 : (isNightmare ? 6.5e4 : 2.5e4);

    const evaluatePartyRows = (members, dprScale) => {
      const list = Array.isArray(members) && members.length > 0 ? members.slice(0, PARTY_SIZE) : [];
      const hasTank = list.some((m) => normalizeRole(m.role) === 'tank');
      const tankCount = list.filter((m) => normalizeRole(m.role) === 'tank').length;
      const supportHealPool = list
        .filter((m) => normalizeRole(m.role) === 'support')
        .reduce((acc, m) => acc + Math.max(45000, num(m.ehp, 0) * 0.65), 0) * healEfficiency;

      let totalAreaDps = 0;
      let totalMvpDps = 0;
      const heroRows = list.map((m) => {
        const role = normalizeRole(m.role);
        const isMagic = m.damageType === 'magic';
        let ruleMul = 1.0;
        if (isAbyss && mapId === 'rudus_3') ruleMul = isMagic ? 1.25 : 0.45;
        if (isAbyss && mapId === 'verus_3') ruleMul = isMagic ? 0.45 : 1.25;
        const maxHp = Math.max(25000, Math.round(num(m.ehp, 60000) * (role === 'tank' ? 1.35 : 0.85)));
        const rawDps = Math.max(1e6, num(m.burst, 1000) * 1.45e6 * dprScale * ruleMul);
        const areaDps = Math.round(rawDps * (role === 'dps' ? 1.0 : 0.35));
        const mvpDps = Math.round(areaDps * 1.15);
        totalAreaDps += areaDps;
        totalMvpDps += mvpDps;

        const aggroShare = hasTank
          ? (role === 'tank' ? (0.85 / Math.max(1, tankCount)) : (0.15 / Math.max(1, list.length - tankCount)))
          : (1 / Math.max(1, list.length));
        const incomingDps = Math.round(baseFieldDps * aggroShare);
        const incomingMvpExtraDps = Math.round(mvpExtraDps * aggroShare);
        const healFromSupport = Math.round(supportHealPool / Math.max(1, list.length));
        const healFromPotion = Math.round((maxHp * 0.55) * (potionHealPct / 100));
        const healFromLifesteal = Math.round((role === 'dps' ? maxHp * 0.25 : 0) * lifestealEfficiency);
        const healFromBuffs = role === 'support' ? Math.round(maxHp * 0.025) : 0;
        const totalHealPerSec = healFromSupport + healFromPotion + healFromLifesteal + healFromBuffs;

        const holdsCommon = totalHealPerSec >= incomingDps;
        const totalWithMvp = incomingDps + incomingMvpExtraDps;
        const holdsWithMvp = totalHealPerSec >= totalWithMvp;
        const netLossMvp = Math.max(0, totalWithMvp - totalHealPerSec);
        const surviveMvpSec = holdsWithMvp ? null : Number((maxHp / Math.max(1, netLossMvp)).toFixed(1));
        const uptimePct = holdsCommon ? 100 : Math.max(20, Math.round((maxHp / Math.max(1, incomingDps - totalHealPerSec)) / ((maxHp / Math.max(1, incomingDps - totalHealPerSec)) + reviveDelaySec) * 100));

        return {
          heroId: m.heroId,
          name: m.name,
          className: m.className || m.classId || '',
          role,
          damageType: isMagic ? 'magic' : 'physical',
          maxHp,
          areaDps,
          mvpDps,
          incomingDps,
          incomingMvpExtraDps,
          healFromSupport,
          healFromPotion,
          healFromLifesteal,
          healFromBuffs,
          totalHealPerSec,
          holdsCommon,
          holdsWithMvp,
          surviveMvpSec,
          uptimePct,
        };
      });

      const secPerCommon = totalAreaDps > 0 ? Math.max(0.4, baseCommonHp / (totalAreaDps * (mobsOnField / 6))) : 999;
      const commonPerMin = Number(Math.min(spawnsPerMin, (60 / Math.max(0.4, secPerCommon)) * (isAbyss ? 1 : 1)).toFixed(1));
      const secPerMvp = totalMvpDps > 0 ? Math.max(1, Math.round(baseMvpHp / totalMvpDps)) : 9999;

      return { heroRows, hasTank, commonPerMin, secPerCommon: Number(secPerCommon.toFixed(1)), secPerMvp, totalAreaDps, totalMvpDps };
    };

    const invMap = INVENTORY_INDEX.map;
    const curMap = extractSaveMeta(save).currentMap;
    const rawHeroes = Array.isArray(save && save.heroes) ? save.heroes.slice(0, MAX_ROSTER) : [];
    const roster = rawHeroes.map((h, i) => evaluateSingleHeroForMode(h, i, 'abismo', 1, invMap, curMap, save));
    const currentParty = resolveCurrentActiveParty(save, roster);
    const sugParty = (Array.isArray(teamMembersOpt) && teamMembersOpt.length > 0) ? teamMembersOpt : currentParty;

    const suggested = evaluatePartyRows(sugParty, 1.35);
    const current = evaluatePartyRows(currentParty, 1.0);
    const deltaPct = current.commonPerMin > 0
      ? Math.round(((suggested.commonPerMin - current.commonPerMin) / current.commonPerMin) * 100)
      : 0;

    return {
      mapId,
      officialMapId: mapCfg.officialMapId,
      difficulty: diff,
      specialRuleActive: isAbyss,
      specialRuleNamePt: isAbyss ? mapCfg.specialRuleNamePt : '',
      specialRuleNameEn: isAbyss ? mapCfg.specialRuleNameEn : '',
      mvpName: mapCfg.mvpPt,
      rules: { potionHealPct, healEfficiency, lifestealEfficiency, reviveDelaySec, tankAggroPct: 85, mobsOnField, spawnsPerMin },
      kpis: {
        commonPerMin: suggested.commonPerMin,
        commonPerMinCurrent: current.commonPerMin,
        commonPerMinDeltaPct: deltaPct,
        spawnsPerMin,
        secPerCommon: suggested.secPerCommon,
        secPerCommonCurrent: current.secPerCommon,
        commonHp: baseCommonHp,
        secPerMvp: suggested.secPerMvp,
        secPerMvpCurrent: current.secPerMvp,
        mvpHp: baseMvpHp,
        mobsOnField,
        mobNames: mapCfg.commonMobs.slice(),
      },
      suggested,
      current,
    };
  }

  const GAME_ESM_URL_RE = /^https:\/\/www\.ragnaidle\.com\.br\/assets\/jogo-[a-zA-Z0-9._-]+\.js(?:\?.*)?$/;

  function getCachedGameEsmModule() {
    return (STATE.gameModuleCache && STATE.gameModuleCache.mod && typeof STATE.gameModuleCache.mod === 'object')
      ? STATE.gameModuleCache.mod
      : null;
  }

  function discoverGameEsmUrl() {
    const normalizeUrl = (raw) => {
      if (!raw || typeof raw !== 'string') return '';
      const s = raw.trim();
      if (GAME_ESM_URL_RE.test(s)) return s;
      if (s.startsWith('/assets/jogo-')) {
        const full = `${GAME_ORIGIN}${s}`;
        if (GAME_ESM_URL_RE.test(full)) return full;
      }
      return '';
    };
    try {
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        const scripts = document.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href]');
        for (let i = 0; i < scripts.length; i++) {
          const el = scripts[i];
          const src = (typeof el.getAttribute === 'function' ? (el.getAttribute('src') || el.getAttribute('href')) : '') || el.src || el.href || '';
          const match = normalizeUrl(src);
          if (match) return match;
        }
      }
    } catch (_) { /* ignore */ }
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.getEntriesByType === 'function') {
        const entries = performance.getEntriesByType('resource') || [];
        for (let i = 0; i < entries.length; i++) {
          const match = normalizeUrl(entries[i] && entries[i].name);
          if (match) return match;
        }
      }
    } catch (_) { /* ignore */ }
    return '';
  }

  async function loadGameEsmModuleAsync(loaderFnOpt) {
    const url = discoverGameEsmUrl();
    if (!url) return null;
    if (STATE.gameModuleCache && STATE.gameModuleCache.url === url && STATE.gameModuleCache.mod) {
      return STATE.gameModuleCache.mod;
    }
    try {
      let mod = null;
      if (typeof loaderFnOpt === 'function') {
        mod = await loaderFnOpt(url);
      } else {
        if (window.location.origin !== GAME_ORIGIN) return null;
        // Native dynamic import strictly restricted to same-origin /assets/jogo-*.js
        mod = await import(url);
      }
      if (mod && typeof mod === 'object') {
        STATE.gameModuleCache = { url, mod, loadedAt: Date.now() };
        if (STATE.save) {
          STATE.activeBazarUidSet = extractActiveBazarUidSet(STATE.save, mod);
          STATE.catalogStatus = evaluateLocalCatalogStatus(STATE.save, mod);
          scheduleRender();
        }
        return mod;
      }
    } catch (err) {
      recordError('esmStore.load', err);
    }
    return null;
  }

  function extractActiveBazarUidSet(save, esmModOpt) {
    const uids = new Set();
    const pushListing = (entry) => {
      if (!entry) return;
      if (typeof entry === 'string' || typeof entry === 'number') {
        uids.add(String(entry));
        return;
      }
      if (typeof entry !== 'object') return;
      const status = String(entry.status || entry.state || '').toLowerCase();
      if (status === 'cancelled' || status === 'canceled' || status === 'sold' || status === 'expired' || status === 'ended') {
        return;
      }
      if (entry.active === false) return;
      const candidates = [entry.itemUid, entry.uid, entry.instanceId, entry.item && entry.item.uid, entry.item && entry.item.id];
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i] !== undefined && candidates[i] !== null && String(candidates[i]) !== '') {
          uids.add(String(candidates[i]));
        }
      }
    };
    const scanContainer = (src) => {
      if (!src || typeof src !== 'object') return;
      const listKeys = ['bazar', 'bazaar', 'marketListings', 'activeListings', 'bazarListings', 'anuncios', 'listings'];
      for (let i = 0; i < listKeys.length; i++) {
        const val = src[listKeys[i]];
        if (Array.isArray(val)) {
          for (let j = 0; j < val.length; j++) pushListing(val[j]);
        } else if (isPlainObject(val)) {
          if (Array.isArray(val.active)) val.active.forEach(pushListing);
          if (Array.isArray(val.listings)) val.listings.forEach(pushListing);
          if (Array.isArray(val.items)) val.items.forEach(pushListing);
          Object.keys(val).forEach((k) => {
            if (k !== 'active' && k !== 'listings' && k !== 'items') pushListing(val[k]);
          });
        }
      }
    };
    scanContainer(save);
    const mod = esmModOpt || getCachedGameEsmModule();
    if (mod && typeof mod === 'object') {
      scanContainer(mod);
      if (typeof mod.getActiveListings === 'function') {
        try {
          const list = mod.getActiveListings();
          if (Array.isArray(list)) list.forEach(pushListing);
        } catch (_) { /* ignore */ }
      }
      if (mod.account && typeof mod.account === 'object') scanContainer(mod.account);
    }
    return uids;
  }

  function isItemListedInBazar(item, bazarUidSetOpt) {
    if (!item || typeof item !== 'object') return false;
    if (item.listedInBazar === true || item.bazarListed === true || item.inBazar === true || item.isListed === true) {
      return true;
    }
    if (item.listingId !== undefined && item.listingId !== null && String(item.listingId) !== '') {
      return true;
    }
    const uidSet = bazarUidSetOpt instanceof Set ? bazarUidSetOpt : STATE.activeBazarUidSet;
    if (uidSet && uidSet.size > 0) {
      const uid = item.uid !== undefined && item.uid !== null ? String(item.uid) : (item.instanceId !== undefined && item.instanceId !== null ? String(item.instanceId) : '');
      if (uid && uidSet.has(uid)) return true;
      if (item.id !== undefined && item.id !== null && uidSet.has(String(item.id))) return true;
    }
    return false;
  }

  function hydrateInventoryFromServerIfAvailable() {
    const mod = getCachedGameEsmModule();
    if (!mod) return { invoked: false, ok: false, reason: 'esm_module_unavailable' };
    const store = resolveNativeGameStore(mod);
    const storeState = store && typeof store.getState === 'function' ? store.getState() : null;
    const fn = (storeState && typeof storeState.hydrateInventoryFromServer === 'function')
      ? storeState.hydrateInventoryFromServer
      : (typeof mod.hydrateInventoryFromServer === 'function'
        ? mod.hydrateInventoryFromServer
        : (mod.actions && typeof mod.actions.hydrateInventoryFromServer === 'function' ? mod.actions.hydrateInventoryFromServer : null));
    if (!fn) return { invoked: false, ok: false, reason: 'hydrate_fn_absent' };
    try {
      const ctx = (storeState && typeof storeState.hydrateInventoryFromServer === 'function')
        ? storeState
        : (mod.actions && typeof mod.actions.hydrateInventoryFromServer === 'function' ? mod.actions : mod);
      const res = fn.call(ctx);
      if (res && typeof res.then === 'function') {
        res.catch((err) => recordError('esmStore.hydrate', err));
      }
      return { invoked: true, ok: true, reason: 'hydrated' };
    } catch (err) {
      recordError('esmStore.hydrate', err);
      return { invoked: true, ok: false, reason: err && err.message ? String(err.message) : 'hydrate_error' };
    }
  }

  function callGameAllowedAction(actionName, payload) {
    const name = String(actionName || '').trim();
    if (!PERMITIDAS.has(name)) {
      return { executed: false, ok: false, reason: 'action_not_allowed', action: name };
    }
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock && lock.locked) {
      return { executed: false, ok: false, reason: 'combat_locked', action: name, lock };
    }
    const mod = getCachedGameEsmModule();
    if (!mod) {
      return { executed: false, ok: false, reason: 'esm_module_unavailable', action: name };
    }
    const store = resolveNativeGameStore(mod);
    const storeState = store && typeof store.getState === 'function' ? store.getState() : null;
    const ctx = (storeState && typeof storeState[name] === 'function')
      ? storeState
      : ((mod.actions && typeof mod.actions[name] === 'function') ? mod.actions : mod);
    let fn = ctx && typeof ctx[name] === 'function' ? ctx[name] : null;
    if (!fn) fn = resolveExactGameRpc(mod, name);
    if (!fn) {
      return { executed: false, ok: false, reason: 'action_not_exposed_by_esm', action: name };
    }
    try {
      const res = Array.isArray(payload) ? fn.apply(ctx, payload) : fn.call(ctx, payload || {});
      const ok = res === undefined ? true : !(res && res.ok === false);
      hydrateInventoryFromServerIfAvailable();
      return {
        executed: ok,
        ok,
        channel: 'esm_store',
        action: name,
        reason: res && res.reason ? String(res.reason) : (ok ? 'esm_action_ok' : 'esm_action_rejected'),
      };
    } catch (err) {
      recordError('esmAction.' + name, err);
      return { executed: false, ok: false, reason: 'esm_action_error', action: name };
    }
  }

  function normalizeCatalogLookupKey(raw) {
    return String(raw === undefined || raw === null ? '' : raw)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function lookupCatalogRecord(byIdMap, candidates) {
    if (!byIdMap || typeof byIdMap !== 'object' || !Array.isArray(candidates)) return null;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c === undefined || c === null) continue;
      const lower = String(c).trim().toLowerCase();
      if (lower && Object.prototype.hasOwnProperty.call(byIdMap, lower)) return byIdMap[lower];
      const slug = normalizeCatalogLookupKey(c);
      if (slug && Object.prototype.hasOwnProperty.call(byIdMap, slug)) return byIdMap[slug];
    }
    return null;
  }

  function validateMonsterDummyCatalog(rawOl) {
    const warnings = [];
    const entries = [];
    const byId = {};
    let skippedCount = 0;
    if (!rawOl || typeof rawOl !== 'object') {
      return { validCount: 0, skippedCount: 0, warnings: ['monster_catalog_missing'], entries, byId };
    }
    const list = Array.isArray(rawOl) ? rawOl : Object.keys(rawOl).map((k) => Object.assign({ _key: k }, rawOl[k] && typeof rawOl[k] === 'object' ? rawOl[k] : null));
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || typeof e !== 'object') {
        skippedCount++;
        warnings.push(`ol_entry_null_${i}`);
        continue;
      }
      const id = String(e.id || e.aegis || e._key || '').trim();
      const hp = Number(e.hp);
      if (!id || !Number.isFinite(hp) || hp <= 0) {
        skippedCount++;
        warnings.push(`ol_entry_malformed_${String(id || i)}`);
        continue;
      }
      const floorNum = e.floor !== undefined && e.floor !== null && Number.isFinite(Number(e.floor)) && Number(e.floor) > 0
        ? Math.round(Number(e.floor))
        : null;
      const rec = {
        id,
        name: String(e.name || id),
        hp,
        def: Number.isFinite(Number(e.def)) ? Math.max(0, Number(e.def)) : 0,
        mdef: Number.isFinite(Number(e.mdef)) ? Math.max(0, Number(e.mdef)) : 0,
        atk: Number.isFinite(Number(e.atk)) ? Math.max(0, Number(e.atk)) : 0,
        matk: Number.isFinite(Number(e.matk)) ? Math.max(0, Number(e.matk)) : 0,
        element: String(e.element || 'neutral').toLowerCase(),
        race: String(e.race || 'formless').toLowerCase(),
        size: String(e.size || 'medium').toLowerCase(),
        isBoss: e.isBoss === true || e.boss === true || String(e.tier || '').toLowerCase() === 'boss' || String(e.kind || '').toLowerCase() === 'boss',
        floor: floorNum,
        mode: String(e.mode || '').trim().toLowerCase(),
        tags: Array.isArray(e.tags) ? e.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [],
        drops: Array.isArray(e.drops)
          ? e.drops.map((d) => (typeof d === 'string' ? d.trim() : (d && d.item ? String(d.item).trim() : ''))).filter(Boolean).slice(0, 8)
          : [],
      };
      entries.push(rec);
      const lower = rec.id.toLowerCase();
      const slug = normalizeCatalogLookupKey(rec.id);
      if (lower && !byId[lower]) byId[lower] = rec;
      if (slug && !byId[slug]) byId[slug] = rec;
      const nSlug = normalizeCatalogLookupKey(rec.name);
      if (nSlug && !byId[nSlug]) byId[nSlug] = rec;
    }
    return { validCount: entries.length, skippedCount, warnings: warnings.slice(0, 20), entries, byId };
  }

  function normalizeLocalCatalogBundle(rawBundle) {
    if (!rawBundle || typeof rawBundle !== 'object') return null;
    const srcDomains = (rawBundle.domains && typeof rawBundle.domains === 'object') ? rawBundle.domains : rawBundle;
    const pickRaw = (v) => (v && typeof v === 'object' && Array.isArray(v.entries) ? v.entries : v);

    const monsters = validateMonsterDummyCatalog(pickRaw(srcDomains.monsters || srcDomains.dummies || srcDomains.Ol || srcDomains.ol));

    const indexById = (rec, byId, keys) => {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!k) continue;
        const low = String(k).trim().toLowerCase();
        const sl = normalizeCatalogLookupKey(k);
        if (low && !Object.prototype.hasOwnProperty.call(byId, low)) byId[low] = rec;
        if (sl && !Object.prototype.hasOwnProperty.call(byId, sl)) byId[sl] = rec;
      }
    };

    const sanitizeStats = (stObj) => {
      const out = {};
      if (!stObj || typeof stObj !== 'object' || Array.isArray(stObj)) return out;
      const ks = Object.keys(stObj);
      for (let i = 0; i < ks.length; i++) {
        const n = Number(stObj[ks[i]]);
        if (Number.isFinite(n)) out[String(ks[i]).trim().toLowerCase()] = n;
      }
      return out;
    };

    // Items
    const itemsRaw = pickRaw(srcDomains.items || srcDomains.itemCatalog);
    const itemsEntries = [];
    const itemsById = {};
    let itemsSkipped = 0;
    const itemsWarnings = [];
    if (itemsRaw && typeof itemsRaw === 'object') {
      const arr = Array.isArray(itemsRaw)
        ? itemsRaw
        : Object.keys(itemsRaw).map((k) => (isPlainObject(itemsRaw[k]) ? Object.assign({ _key: k }, itemsRaw[k]) : itemsRaw[k]));
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (!isPlainObject(e)) { itemsSkipped++; continue; }
        const id = String(e.id || e.aegis || e.defId || e._key || '').trim();
        if (!id) { itemsSkipped++; continue; }
        const rawSlot = e.slot || e.equipSlot || e.loc || e.slotType || e.wearSlot || e.part || e.position || '';
        const slot = normalizeSlotName(rawSlot) || (/(accessory|acessorio|ring|anel)/i.test(String(rawSlot)) ? 'acc1' : '');
        const rawKind = String(e.kind || e.type || e.category || 'equip').trim().toLowerCase();
        const kind = /(card|carta)/.test(rawKind) ? 'card' : (/(gem|gema|rune|runa|jewel|orb)/.test(rawKind) ? 'gem' : (/(material|mat|consum|potion|etc|misc|healing|usable|delayconsume|ammo|cash|petarmor)/.test(rawKind) ? 'material' : 'equip'));
        const itemStats = sanitizeStats(e.stats || e.affixes || e.bonuses);
        ['atk', 'matk', 'def', 'mdef'].forEach((tk) => {
          const nv = Number(e[tk]);
          if (itemStats[tk] === undefined && Number.isFinite(nv) && nv > 0) itemStats[tk] = nv;
        });
        const rec = {
          id,
          aegis: String(e.aegis || id).trim(),
          name: String(e.name || e.aegis || id).trim(),
          kind,
          slot,
          refineable: e.refineable !== false,
          maxCards: Number.isFinite(Number(e.maxCards !== undefined ? e.maxCards : e.slots)) ? Math.max(0, Math.round(Number(e.maxCards !== undefined ? e.maxCards : e.slots))) : 0,
          maxGems: Number.isFinite(Number(e.maxGems)) ? Math.max(0, Math.round(Number(e.maxGems))) : 0,
          stats: itemStats,
        };
        itemsEntries.push(rec);
        indexById(rec, itemsById, [rec.id, rec.aegis, rec.name, e.defId]);
      }
    } else {
      itemsWarnings.push('item_catalog_missing');
    }

    // Cards (auto-extract from items when cards domain absent)
    let cardsRaw = pickRaw(srcDomains.cards || srcDomains.cardCatalog);
    if ((!cardsRaw || typeof cardsRaw !== 'object') && itemsRaw && typeof itemsRaw === 'object') {
      const srcArr = Array.isArray(itemsRaw) ? itemsRaw : Object.keys(itemsRaw).map((k) => itemsRaw[k]);
      const extracted = srcArr.filter((it) => isPlainObject(it) && /^(card|carta)$/i.test(String(it.type || it.kind || '').trim()));
      if (extracted.length > 0) cardsRaw = extracted;
    }
    const cardsEntries = [];
    const cardsById = {};
    let cardsSkipped = 0;
    const cardsWarnings = [];
    if (cardsRaw && typeof cardsRaw === 'object') {
      const arr = Array.isArray(cardsRaw)
        ? cardsRaw
        : Object.keys(cardsRaw).map((k) => (isPlainObject(cardsRaw[k]) ? Object.assign({ _key: k }, cardsRaw[k]) : cardsRaw[k]));
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (!isPlainObject(e)) { cardsSkipped++; continue; }
        const id = String(e.id || e.aegis || e.defId || e._key || '').trim();
        const slotGroup = normalizeCardSlotGroup(e.slotGroup || e.slot || e.equipSlot || e.loc || e.targetSlot || e.compoundOn || e.location || '');
        if (!id || !slotGroup) { cardsSkipped++; continue; }
        const rec = {
          id,
          aegis: String(e.aegis || id).trim(),
          name: String(e.name || e.aegis || id).trim(),
          slotGroup,
          stats: sanitizeStats(e.stats || e.affixes || e.bonuses),
          tags: Array.isArray(e.tags) ? e.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [],
        };
        cardsEntries.push(rec);
        indexById(rec, cardsById, [rec.id, rec.aegis, rec.name, e.defId]);
      }
    } else {
      cardsWarnings.push('card_catalog_missing');
    }

    // Skills
    const skillsRaw = pickRaw(srcDomains.skills || srcDomains.skillCatalog);
    const skillsEntries = [];
    const skillsById = {};
    let skillsSkipped = 0;
    if (skillsRaw && typeof skillsRaw === 'object') {
      const arr = Array.isArray(skillsRaw)
        ? skillsRaw
        : Object.keys(skillsRaw).map((k) => (isPlainObject(skillsRaw[k]) ? Object.assign({ _key: k }, skillsRaw[k]) : skillsRaw[k]));
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (!isPlainObject(e)) { skillsSkipped++; continue; }
        if (e.biome !== undefined && Array.isArray(e.mobs) && e.skill_id === undefined && e.max_lv === undefined && e.cooldown_s === undefined) {
          skillsSkipped++;
          continue;
        }
        const id = String(e.skill_id || e.id || e.aegis || e._key || '').trim();
        if (!id) { skillsSkipped++; continue; }
        const roleRaw = String(e.roleHint || e.role || '').trim().toLowerCase();
        const maxLv = Number.isFinite(Number(e.maxLevel !== undefined ? e.maxLevel : e.max_lv)) ? Math.max(1, Math.round(Number(e.maxLevel !== undefined ? e.maxLevel : e.max_lv))) : 10;
        const dmgRaw = String(e.damageType || e.dmg_type || '').toLowerCase();
        const rec = {
          id,
          name: String(e.name || id).trim(),
          classId: String(e.classId || e.base_class || e.job || '').trim().toLowerCase(),
          roleHint: (roleRaw === 'dps' || roleRaw === 'tank' || roleRaw === 'support') ? roleRaw : '',
          damageType: (dmgRaw === 'magic' || dmgRaw === 'magical' || dmgRaw === 'matk') ? 'magic' : 'physical',
          maxLevel: maxLv,
          multiplier: Number.isFinite(Number(e.multiplier)) ? Math.max(0, Number(e.multiplier)) : (Number.isFinite(Number(e.base_mod_pct)) ? Math.max(0, (Number(e.base_mod_pct) + (Number(e.per_level_pct) || 0) * Math.max(0, maxLv - 1)) / 100) : 1),
          isPartyBuff: e.isPartyBuff === true || e.partyBuff === true,
          isHeal: e.isHeal === true || e.heal === true,
        };
        skillsEntries.push(rec);
        indexById(rec, skillsById, [rec.id, rec.name, e.aegis]);
      }
    }

    // Gem ranges
    const gemsRaw = pickRaw(srcDomains.gemRanges || srcDomains.gems || srcDomains.gemCatalog);
    const gemRangesEntries = [];
    const gemRangesByStat = {};
    let gemsSkipped = 0;
    if (gemsRaw && typeof gemsRaw === 'object') {
      const arr = Array.isArray(gemsRaw)
        ? gemsRaw
        : Object.keys(gemsRaw).map((k) => (isPlainObject(gemsRaw[k]) ? Object.assign({ _key: k }, gemsRaw[k]) : gemsRaw[k]));
      for (let i = 0; i < arr.length; i++) {
        const e = arr[i];
        if (!isPlainObject(e)) { gemsSkipped++; continue; }
        const stat = String(e.stat || e.key || e.s || e.id || e._key || '').trim().toLowerCase();
        let minVal = Number(e.min !== undefined ? e.min : 0);
        let maxVal = Number(e.max);
        let byRarity = null;
        if (!Number.isFinite(maxVal)) {
          const faixa = e.faixa !== undefined ? e.faixa : (e.normal !== undefined ? e.normal : null);
          if (Array.isArray(faixa) && faixa.length >= 2) {
            minVal = Number(faixa[0]);
            maxVal = Number(faixa[1]);
          } else if (isPlainObject(faixa)) {
            if (faixa.max !== undefined) {
              minVal = Number(faixa.min !== undefined ? faixa.min : 0);
              maxVal = Number(faixa.max);
            } else {
              let lo = Infinity;
              let hi = -Infinity;
              const rMap = {};
              Object.keys(faixa).forEach((fk) => {
                const pair = faixa[fk];
                if (Array.isArray(pair) && pair.length >= 2) {
                  const p0 = Number(pair[0]);
                  const p1 = Number(pair[1]);
                  if (Number.isFinite(p0) && Number.isFinite(p1) && p0 <= p1) {
                    rMap[String(fk).toLowerCase()] = [p0, p1];
                    if (p0 < lo) lo = p0;
                    if (p1 > hi) hi = p1;
                  }
                }
              });
              if (Object.keys(rMap).length > 0 && Number.isFinite(lo) && Number.isFinite(hi)) {
                minVal = lo;
                maxVal = hi;
                byRarity = rMap;
              }
            }
          }
        }
        if (!stat || !Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= 0 || minVal > maxVal) {
          gemsSkipped++;
          continue;
        }
        const rec = {
          id: String(e.id || e._key || stat).trim(),
          stat,
          min: minVal,
          max: maxVal,
          tier: Number.isFinite(Number(e.tier)) ? Math.max(1, Math.round(Number(e.tier))) : 1,
          unit: String(e.unit || e.un || 'flat').trim().toLowerCase(),
        };
        if (byRarity) rec.byRarity = byRarity;
        if (Array.isArray(e.tipos)) rec.tipos = e.tipos.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
        gemRangesEntries.push(rec);
        indexById(rec, gemRangesByStat, [rec.stat, rec.id]);
      }
    }

    const inReport = isPlainObject(rawBundle.report) ? rawBundle.report : {};
    const truncatedFiles = Array.isArray(inReport.truncatedFiles) ? inReport.truncatedFiles.slice() : [];
    const missingFiles = Array.isArray(inReport.missingFiles) ? inReport.missingFiles.slice() : [];

    return {
      source: String(rawBundle.source || 'ref_local'),
      monsters,
      monstersById: monsters.byId,
      items: { validCount: itemsEntries.length, skippedCount: itemsSkipped, warnings: itemsWarnings, entries: itemsEntries },
      itemsById,
      cards: { validCount: cardsEntries.length, skippedCount: cardsSkipped, warnings: cardsWarnings, entries: cardsEntries },
      cardsById,
      skills: { validCount: skillsEntries.length, skippedCount: skillsSkipped, entries: skillsEntries },
      skillsById,
      gemRanges: { validCount: gemRangesEntries.length, skippedCount: gemsSkipped, entries: gemRangesEntries },
      gemRangesByStat,
      report: {
        filesLoaded: Array.isArray(inReport.filesLoaded) ? inReport.filesLoaded.slice() : [],
        missingFiles,
        truncatedFiles,
        warnings: Array.isArray(inReport.warnings) ? inReport.warnings.slice(0, 40) : [],
      },
    };
  }

  function setNormalizedLocalCatalog(rawBundle, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const fromHostSync = Boolean(o.fromHostSync);
    const allowClear = o.allowClear === true;
    const reject = (reason, truncatedCount) => {
      STATE.lastCatalogSyncRejection = {
        rejectedAt: new Date().toISOString(),
        reason,
        truncatedCount: Number(truncatedCount) || 0,
      };
      const curStatus = STATE.catalogStatus || evaluateLocalCatalogStatus(STATE.save, getCachedGameEsmModule(), STATE.normalizedCatalog);
      return Object.assign({}, curStatus, { rejected: true, rejectionReason: reason });
    };

    if (rawBundle === null || rawBundle === undefined) {
      if (allowClear && !fromHostSync) {
        STATE.normalizedCatalog = null;
        STATE.lastCatalogSyncRejection = null;
        STATE.catalogStatus = evaluateLocalCatalogStatus(STATE.save, getCachedGameEsmModule(), null);
        STATE.lastSimulation = null;
        STATE.lastPlan = null;
        STATE.lastContentMatrix = null;
        scheduleRender();
        return STATE.catalogStatus;
      }
      return reject('null_or_missing_payload', 0);
    }

    let parsedBundle = rawBundle;
    if (typeof rawBundle === 'string') {
      try {
        parsedBundle = JSON.parse(rawBundle);
      } catch (_) {
        return reject('invalid_json_string', 1);
      }
    }

    if (!isPlainObject(parsedBundle)) {
      return reject('invalid_payload_type', 0);
    }

    const candidate = normalizeLocalCatalogBundle(parsedBundle);
    if (!candidate) {
      return reject('normalization_failed', 0);
    }
    const candidateStatus = evaluateLocalCatalogStatus(STATE.save, getCachedGameEsmModule(), candidate);
    const hasAnyValid = (
      candidate.items.validCount
      + candidate.cards.validCount
      + candidate.monsters.validCount
      + candidate.skills.validCount
      + candidate.gemRanges.validCount
    ) > 0;
    const truncatedCount = Array.isArray(candidate.report.truncatedFiles) ? candidate.report.truncatedFiles.length : 0;
    const hasTruncated = truncatedCount > 0;
    const hasPriorValid = !!(STATE.normalizedCatalog && STATE.catalogStatus && STATE.catalogStatus.partialSimulation === false);

    if (
      (fromHostSync && (!hasAnyValid || (hasTruncated && candidateStatus.partialSimulation)))
      || (hasPriorValid && (!hasAnyValid || hasTruncated || candidateStatus.partialSimulation))
    ) {
      const reason = hasTruncated
        ? 'truncated_payload'
        : (!hasAnyValid ? 'empty_or_invalid_payload' : 'incomplete_payload');
      return reject(reason, truncatedCount);
    }

    STATE.normalizedCatalog = candidate;
    STATE.lastCatalogSyncRejection = null;
    STATE.catalogStatus = candidateStatus;
    try { quartetCache.clear(); } catch (_) { /* ignore */ }
    try { contentMatrixCache.clear(); } catch (_) { /* ignore */ }
    STATE.lastSimulation = null;
    STATE.lastPlan = null;
    STATE.lastContentMatrix = null;
    scheduleRender();
    return STATE.catalogStatus;
  }

  function getNormalizedLocalCatalog() {
    return STATE.normalizedCatalog;
  }

  function resolveCatalogTargetProfile(mode, targetNum) {
    const cat = STATE && STATE.normalizedCatalog;
    if (!cat || !cat.monsters || !Array.isArray(cat.monsters.entries) || cat.monsters.entries.length === 0) {
      return null;
    }
    const entries = cat.monsters.entries;
    const m = String(mode || '').toLowerCase();
    const tNum = Math.max(1, Math.round(num(targetNum, 1)));

    const elementWeakMap = {
      fire: ['ele_water', 'ele_agua'],
      water: ['ele_wind', 'ele_vento'],
      earth: ['ele_fire', 'ele_fogo'],
      wind: ['ele_earth', 'ele_terra'],
      shadow: ['ele_holy', 'ele_sagrado'],
      dark: ['ele_holy', 'ele_sagrado'],
      undead: ['ele_fire', 'ele_holy', 'ele_fogo', 'ele_sagrado'],
      holy: ['ele_shadow', 'ele_dark', 'ele_sombrio'],
    };

    const buildMitigation = (targetObj) => {
      const def = Math.max(0, num(targetObj.def, 0));
      const mdef = Math.max(0, num(targetObj.mdef, 0));
      // RO-inspired smooth mitigation factor capped safely for simulation
      const defMitigation = Math.max(0.35, Math.min(1.0, 1 - (def / (def + 650))));
      const mdefMitigation = Math.max(0.35, Math.min(1.0, 1 - (mdef / (mdef + 550))));
      return { defMitigation, mdefMitigation };
    };

    if (m === 'torre') {
      const torreEntries = entries.filter((e) => e.mode === 'torre' || (e.tags && e.tags.indexOf('torre') >= 0) || e.floor !== null);
      const pool = torreEntries.length > 0 ? torreEntries : entries;
      const pickClosest = (subset) => {
        if (!subset.length) return null;
        let best = subset[0];
        let bestDist = best.floor !== null ? Math.abs(best.floor - tNum) : 9999;
        for (let i = 1; i < subset.length; i++) {
          const cur = subset[i];
          const d = cur.floor !== null ? Math.abs(cur.floor - tNum) : 9999;
          if (d < bestDist) {
            best = cur;
            bestDist = d;
          }
        }
        return best;
      };
      const bossTarget = pickClosest(pool.filter((e) => e.isBoss));
      const areaTarget = pickClosest(pool.filter((e) => !e.isBoss));
      const primary = bossTarget || areaTarget;
      if (!primary) return null;
      const mit = buildMitigation(primary);
      return {
        source: 'normalized_catalog',
        id: primary.id,
        name: primary.name,
        floor: primary.floor !== null ? primary.floor : tNum,
        hp: primary.hp,
        def: primary.def,
        mdef: primary.mdef,
        element: primary.element,
        race: primary.race,
        size: primary.size,
        areaTarget,
        bossTarget,
        weakKeys: elementWeakMap[primary.element] || [],
        resistKeys: primary.element && primary.element !== 'neutral' ? [`ele_${primary.element}`] : [],
        defMitigation: mit.defMitigation,
        mdefMitigation: mit.mdefMitigation,
        harmonicWeight: (areaTarget && bossTarget) ? 0.5 : 0,
      };
    }

    const matchTokens = m === 'wb_freya'
      ? ['freya']
      : (m === 'wb_morroc' ? ['morroc'] : (m === 'guild_boss' ? ['guild', 'cla', 'boss'] : (m === 'abismo' ? ['abismo', 'abyss', 'ifrit', 'faceworm', 'detardeurus', 'morroc'] : [m])));
    let matched = entries.find((e) => e.mode === m || (e.tags && e.tags.indexOf(m) >= 0));
    if (!matched) {
      matched = entries.find((e) => {
        const hay = `${e.id} ${e.name}`.toLowerCase();
        return matchTokens.some((tok) => tok && hay.indexOf(tok) >= 0);
      });
    }
    if (!matched) return null;
    const mit = buildMitigation(matched);
    return {
      source: 'normalized_catalog',
      id: matched.id,
      name: matched.name,
      hp: matched.hp,
      def: matched.def,
      mdef: matched.mdef,
      element: matched.element,
      race: matched.race,
      size: matched.size,
      areaTarget: null,
      bossTarget: matched,
      weakKeys: elementWeakMap[matched.element] || [],
      resistKeys: matched.element && matched.element !== 'neutral' ? [`ele_${matched.element}`] : [],
      defMitigation: mit.defMitigation,
      mdefMitigation: mit.mdefMitigation,
      harmonicWeight: 0,
    };
  }

  function evaluateLocalCatalogStatus(save, esmModOpt, normalizedCatOpt) {
    const mod = esmModOpt || getCachedGameEsmModule();
    const normCat = normalizedCatOpt !== undefined ? normalizedCatOpt : (STATE && STATE.normalizedCatalog ? STATE.normalizedCatalog : null);
    const warnings = [];

    const countObjOrArr = (val) => (Array.isArray(val) ? val.length : (isPlainObject(val) ? Object.keys(val).length : 0));
    const modItemCount = mod ? Math.max(countObjOrArr(mod.itemCatalog), countObjOrArr(mod.items)) : 0;
    const modCardCount = mod ? Math.max(countObjOrArr(mod.cardCatalog), countObjOrArr(mod.cards)) : 0;
    const hasInlineCards = Object.keys(CARD_SLOT_CATALOG).length > 0;
    const rawOl = mod ? (mod.Ol || mod.monsterCatalog || mod.dummies || null) : null;
    const olRes = validateMonsterDummyCatalog(rawOl);

    const normItemCount = normCat && normCat.items ? normCat.items.validCount : 0;
    const normCardCount = normCat && normCat.cards ? normCat.cards.validCount : 0;
    const normMonsterCount = normCat && normCat.monsters ? normCat.monsters.validCount : 0;
    const normSkillCount = normCat && normCat.skills ? normCat.skills.validCount : 0;
    const normGemCount = normCat && normCat.gemRanges ? normCat.gemRanges.validCount : 0;

    const counts = {
      items: Math.max(normItemCount, modItemCount),
      cards: Math.max(normCardCount, modCardCount),
      monsters: Math.max(normMonsterCount, olRes.validCount),
      skills: normSkillCount,
      gemRanges: normGemCount,
    };
    const skippedCounts = {
      items: normCat && normCat.items ? normCat.items.skippedCount : 0,
      cards: normCat && normCat.cards ? normCat.cards.skippedCount : 0,
      monsters: (normCat && normCat.monsters ? normCat.monsters.skippedCount : 0) + olRes.skippedCount,
      skills: normCat && normCat.skills ? normCat.skills.skippedCount : 0,
      gemRanges: normCat && normCat.gemRanges ? normCat.gemRanges.skippedCount : 0,
    };

    const truncatedFiles = (normCat && normCat.report && Array.isArray(normCat.report.truncatedFiles))
      ? normCat.report.truncatedFiles.slice()
      : [];
    const hasRequiredDomainTruncation = truncatedFiles.some((tf) => {
      const dom = String((tf && tf.domain) || '').trim();
      return !dom || dom === 'combined' || dom === 'items' || dom === 'cards' || dom === 'monsters';
    });

    const hasLocalItemCatalog = counts.items >= 1;
    const hasModCards = modCardCount >= 1 || normCardCount >= 1;
    const hasLocalCardCatalog = hasModCards || hasInlineCards;
    const hasMonsterCatalog = counts.monsters >= 1;
    const hasSkillsCatalog = counts.skills >= 1;
    const hasGemRangesCatalog = counts.gemRanges >= 1;

    const missingDomains = [];
    if (!hasLocalItemCatalog) { missingDomains.push('items'); warnings.push('item_catalog_absent'); }
    if (!hasModCards) { missingDomains.push('cards'); warnings.push('card_catalog_partial_local'); }
    if (!hasMonsterCatalog) { missingDomains.push('monsters'); warnings.push('monster_catalog_absent'); }
    if (!hasSkillsCatalog) missingDomains.push('skills');
    if (!hasGemRangesCatalog) missingDomains.push('gemRanges');
    if (skippedCounts.monsters > 0) warnings.push(`monster_catalog_skipped:${skippedCounts.monsters}`);
    if (hasRequiredDomainTruncation) warnings.push('required_domain_truncated_json');

    const partialSimulation = !hasLocalItemCatalog || !hasModCards || !hasMonsterCatalog || hasRequiredDomainTruncation;
    const source = (normCat && (normItemCount > 0 || normCardCount > 0 || normMonsterCount > 0))
      ? normCat.source
      : (mod && (modItemCount > 0 || modCardCount > 0 || olRes.validCount > 0) ? 'esm_store' : 'none');

    return {
      source,
      hasLocalItemCatalog,
      hasLocalCardCatalog,
      hasModCards,
      hasInlineCards,
      hasMonsterCatalog,
      hasSkillsCatalog,
      hasGemRangesCatalog,
      partialSimulation,
      counts,
      skippedCounts,
      missingDomains,
      truncatedFiles,
      warnings,
      monsterCatalogSummary: { validCount: counts.monsters, skippedCount: skippedCounts.monsters },
      saveHasInventory: !!(save && (Array.isArray(save.inventory) || isPlainObject(save.inventory))),
    };
  }

  function renderPartialCatalogNotice() {
    const st = STATE.catalogStatus;
    if (!st || !st.partialSimulation) return '';
    const truncCount = Array.isArray(st.truncatedFiles) ? st.truncatedFiles.length : 0;
    const missingReq = (Array.isArray(st.missingDomains) ? st.missingDomains : []).filter((d) => d === 'items' || d === 'cards' || d === 'monsters');
    const detailPt = truncCount > 0
      ? `Arquivos truncados/invalidos detectados (${truncCount}). Corrija ref/ ou recarregue o catalogo.`
      : (missingReq.length > 0
        ? `Dominios pendentes: ${missingReq.join(', ')}. Usando metadados do save e regras locais ate completar.`
        : 'Itens/cartas/monstros usam metadados do save e regras locais quando o catalogo completo esta ausente.');
    const detailEn = truncCount > 0
      ? `Truncated/invalid files detected (${truncCount}). Fix ref/ or reload the catalog.`
      : (missingReq.length > 0
        ? `Pending domains: ${missingReq.join(', ')}. Using save metadata and local rules until complete.`
        : 'Items/cards/monsters use save metadata and local rules when the full catalog is missing.');
    return `<div class="rio-card" style="margin-bottom:7px;padding:6px 8px;border-color:rgba(240,168,60,0.55);background:rgba(68,46,16,0.34);">
      <div class="rio-row">
        <strong style="font-size:10.5px;color:#ffd486;">${L('Simulacao parcial (catalogo local ausente)', 'Partial simulation (local catalog missing)')}</strong>
        <span class="rio-badge warn">${L('Parcial', 'Partial')}</span>
      </div>
      <div class="rio-sub" style="margin-top:2px;">${L(detailPt, detailEn)}</div>
    </div>`;
  }

  function readLiveHostStateProbe(targetSeq, targetParty) {
    const checkCandidate = (obj, source) => {
      const saveObj = unwrapSaveContainer(obj);
      if (!saveObj) return null;
      const liveSeq = saveObj.saveSeq !== undefined && Number.isFinite(Number(saveObj.saveSeq))
        ? Number(saveObj.saveSeq)
        : null;
      const partyMatches = checkPartyEqual(saveObj.party, targetParty);
      return { found: true, liveSeq, partyMatches, source };
    };

    try {
      const esmMod = getCachedGameEsmModule();
      if (esmMod) {
        const candidates = [
          typeof esmMod.getSave === 'function' ? esmMod.getSave() : null,
          esmMod.save || null,
          esmMod.account || null,
          esmMod.state || null,
        ];
        for (let i = 0; i < candidates.length; i++) {
          const checked = checkCandidate(candidates[i], 'esm_store');
          if (checked && checked.liveSeq === Number(targetSeq) && checked.partyMatches) return checked;
          if (checked) return checked;
        }
        if (Array.isArray(esmMod.heroes) && esmMod.heroes.length > 0) {
          const partyMatches = checkPartyEqual(esmMod.party, targetParty);
          return { found: true, liveSeq: null, partyMatches, source: 'esm_store:heroes' };
        }
      }
    } catch (_) { /* ignore */ }

    try {
      const roots = collectFiberProbeRoots();
      for (let r = 0; r < roots.length; r++) {
        const el = roots[r];
        const keys = Object.keys(el);
        const fiberKey = keys.find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$') || k.startsWith('__reactInternalInstance$'));
        if (!fiberKey) continue;
        const queue = [el[fiberKey]];
        let visited = 0;
        while (queue.length > 0 && visited < 400) {
          const node = queue.shift();
          if (!node || typeof node !== 'object') continue;
          visited++;
          if (node.stateNode && node.stateNode.id === ROOT_ID) continue;
          let ms = node.memoizedState;
          let chainGuard = 0;
          while (ms && typeof ms === 'object' && chainGuard < 20) {
            chainGuard++;
            const checked = checkCandidate(ms.memoizedState, 'react_fiber');
            if (checked && checked.liveSeq === Number(targetSeq) && checked.partyMatches) return checked;
            ms = ms.next;
          }
          const pp = node.pendingProps || node.memoizedProps;
          if (pp && typeof pp === 'object') {
            const checked = checkCandidate(pp.value || pp.save || pp.gameState || pp.state, 'react_fiber');
            if (checked && checked.liveSeq === Number(targetSeq) && checked.partyMatches) return checked;
          }
          if (node.child) queue.push(node.child);
          if (node.sibling) queue.push(node.sibling);
        }
      }
    } catch (_) { /* ignore */ }

    return { found: false, liveSeq: null, partyMatches: false, source: 'none' };
  }

  function syncSaveToLiveGameHost(mutatedSave, saveKey, prevRaw, nextRaw) {
    const targetSeq = mutatedSave && mutatedSave.saveSeq !== undefined && Number.isFinite(Number(mutatedSave.saveSeq))
      ? Number(mutatedSave.saveSeq)
      : null;
    const targetParty = mutatedSave && Array.isArray(mutatedSave.party) ? mutatedSave.party : null;
    let attemptedHook = false;
    let primaryChannel = null;
    const hookTrace = [];
    const respondedHooks = [];
    const pushHook = (hook, kind, responded, detail) => {
      hookTrace.push({ hook, kind, responded: !!responded, detail: String(detail || '') });
      if (responded && respondedHooks.indexOf(hook) < 0) respondedHooks.push(hook);
    };

    // 1. Live ESM module hydration (strictly read/hydrate only; mutations go through PERMITIDAS allowlist)
    try {
      const esmMod = getCachedGameEsmModule();
      if (esmMod) {
        const hyd = hydrateInventoryFromServerIfAvailable();
        if (hyd.invoked) {
          attemptedHook = true;
          if (!primaryChannel) primaryChannel = 'esm_store:hydrateInventoryFromServer';
          pushHook('esm_store:hydrateInventoryFromServer', 'esm_store', hyd.ok, hyd.reason);
        }
      }
    } catch (_) { /* ignore */ }

    // 2. Bounded React Fiber probe (<= 400 nodes across #root/#app/#game/body children, excluding #rio-root)
    try {
      const roots = collectFiberProbeRoots();
      for (let r = 0; r < roots.length; r++) {
        const el = roots[r];
        const keys = Object.keys(el);
        const fiberKey = keys.find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$') || k.startsWith('__reactInternalInstance$'));
        if (!fiberKey) continue;
        const queue = [el[fiberKey]];
        let visited = 0;
        let patchedFiber = false;
        while (queue.length > 0 && visited < 400) {
          const node = queue.shift();
          if (!node || typeof node !== 'object') continue;
          visited++;
          if (node.stateNode && node.stateNode.id === ROOT_ID) continue;
          let ms = node.memoizedState;
          let chainGuard = 0;
          while (ms && typeof ms === 'object' && chainGuard < 20) {
            chainGuard++;
            const val = unwrapSaveContainer(ms.memoizedState);
            if (val) {
              if (applyMutatedSaveFields(val, mutatedSave)) {
                attemptedHook = true;
                patchedFiber = true;
                if (!primaryChannel) primaryChannel = 'react_fiber';
                pushHook('react_fiber', 'react_fiber', true, `patched_at_node_${visited}`);
              }
              if (ms.queue && typeof ms.queue.dispatch === 'function') {
                // Pass a fresh shallow clone so React Object.is inequality forces a live re-render
                try {
                  const nextRef = Object.assign({}, val, mutatedSave);
                  ms.queue.dispatch(nextRef);
                  pushHook('react_fiber:dispatch', 'react_fiber', true, `fresh_ref_node_${visited}`);
                } catch (_) { /* ignore */ }
              }
            }
            ms = ms.next;
          }
          if (!patchedFiber && node.stateNode && node.stateNode !== el && node.stateNode.id !== ROOT_ID) {
            if (typeof node.stateNode.setState === 'function' && isSaveLikeObject(node.stateNode.state)) {
              try {
                node.stateNode.setState((prev) => (Object.assign({}, prev, mutatedSave)));
                attemptedHook = true;
                patchedFiber = true;
                if (!primaryChannel) primaryChannel = 'react_fiber';
                pushHook('react_fiber:class_setState', 'react_fiber', true, `setState_node_${visited}`);
              } catch (_) { /* ignore */ }
            }
          }
          if (patchedFiber) {
            if (node.stateNode && node.stateNode !== el && node.stateNode.id !== ROOT_ID && typeof node.stateNode.forceUpdate === 'function') {
              try { node.stateNode.forceUpdate(); } catch (_) { /* ignore */ }
            }
            break;
          }
          if (node.child) queue.push(node.child);
          if (node.sibling) queue.push(node.sibling);
        }
        if (patchedFiber) break;
      }
    } catch (_) { /* ignore */ }

    // 4. Broadcast storage & custom sync events + safe native DOM fallback
    try {
      if (typeof StorageEvent === 'function' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new StorageEvent('storage', { key: saveKey, oldValue: prevRaw, newValue: nextRaw }));
        pushHook('event:storage', 'event', true, 'dispatched');
      }
    } catch (_) { /* ignore */ }
    try {
      if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('ragnaidle:save-updated', { detail: { saveKey, saveSeq: targetSeq } }));
        window.dispatchEvent(new CustomEvent('ragnaidle:state-sync', {
          detail: {
            saveKey,
            saveSeq: targetSeq,
            worldEpoch: mutatedSave ? mutatedSave.worldEpoch : null,
            party: targetParty,
            source: 'rio_live_sync',
          },
        }));
        window.dispatchEvent(new CustomEvent('ragnaidle:party-updated', {
          detail: { saveKey, saveSeq: targetSeq, party: targetParty, source: 'rio_live_sync' },
        }));
        pushHook('event:ragnaidle_custom', 'event', true, 'save-updated|state-sync|party-updated');
      }
    } catch (_) { /* ignore */ }

    let domFallback = { clicked: false, label: '', selector: '' };
    const preDomProbe = readLiveHostStateProbe(targetSeq, targetParty);
    if (!(preDomProbe.found && targetSeq !== null && preDomProbe.liveSeq === targetSeq && preDomProbe.partyMatches)) {
      domFallback = tryNativeDomRehydrateFallback(mutatedSave);
      if (domFallback.clicked) {
        attemptedHook = true;
        if (!primaryChannel) primaryChannel = `dom:${domFallback.selector}`;
        pushHook(`dom:${domFallback.label}`, 'dom', true, `clicked:${domFallback.selector}`);
      } else {
        pushHook('dom:native_button', 'dom', false, 'no_safe_button');
      }
    }

    // 5. Post-sync live state readback verification + combat/instance lock detection
    const probe = readLiveHostStateProbe(targetSeq, targetParty);
    const combatLock = detectActiveCombatOrInstanceLock(mutatedSave);
    let result;
    if (probe.found && targetSeq !== null && probe.liveSeq === targetSeq && probe.partyMatches) {
      const ch = primaryChannel || probe.source || 'live_memory';
      result = {
        liveSyncOk: true,
        status: 'LIVE_SYNC_OK',
        channel: ch,
        liveSeq: probe.liveSeq,
        targetSeq,
        detailPt: `Sincronizado ao vivo em memoria (${ch}, saveSeq=${probe.liveSeq})`,
        detailEn: `Live-synced in memory (${ch}, saveSeq=${probe.liveSeq})`,
        combatLock,
        respondedHooks,
        hookTrace,
      };
    } else if (combatLock.locked) {
      const ch = primaryChannel || probe.source || 'combat_locked';
      result = {
        liveSyncOk: false,
        status: 'COMBAT_LOCKED',
        channel: ch,
        liveSeq: probe.liveSeq,
        targetSeq,
        detailPt: combatLock.detailPt,
        detailEn: combatLock.detailEn,
        combatLock,
        respondedHooks,
        hookTrace,
      };
    } else if (attemptedHook || probe.found || domFallback.clicked) {
      const ch = primaryChannel || probe.source || 'bridge_pending';
      result = {
        liveSyncOk: false,
        status: 'LIVE_SYNC_PENDING',
        channel: ch,
        liveSeq: probe.liveSeq,
        targetSeq,
        detailPt: `Hook acionado (${ch}), aguardando confirmacao do host (liveSeq=${probe.liveSeq !== null ? probe.liveSeq : '-'} vs ${targetSeq !== null ? targetSeq : '-'})`,
        detailEn: `Hook triggered (${ch}), awaiting host readback (liveSeq=${probe.liveSeq !== null ? probe.liveSeq : '-'} vs ${targetSeq !== null ? targetSeq : '-'})`,
        combatLock,
        respondedHooks,
        hookTrace,
      };
    } else {
      result = {
        liveSyncOk: false,
        status: 'FALLBACK_RELOAD',
        channel: 'storage_only',
        liveSeq: null,
        targetSeq,
        detailPt: 'Save v3 gravado com backup; sem hook em memoria do jogo (recarregue se necessario)',
        detailEn: 'Save v3 written with backup; no in-memory game hook found (reload if needed)',
        combatLock,
        respondedHooks,
        hookTrace,
      };
    }
    STATE.lastLiveSyncDiagnostics = result;
    return result;
  }

  function getPendingReloadVerifyKey() {
    return `${STORAGE_KEYS.pendingReloadVerifyPrefix}${getProfileId()}`;
  }

  function partyListSummary(party) {
    if (!Array.isArray(party)) return [];
    return party.slice(0, PARTY_SIZE).map((ref) => {
      if (ref && typeof ref === 'object') return String(ref.id !== undefined ? ref.id : (ref.heroId !== undefined ? ref.heroId : JSON.stringify(ref)));
      return String(ref);
    });
  }

  function verifyCommittedSaveReadback(payload) {
    const p = payload || STATE.lastCommittedPayload;
    if (!p || !p.saveKey) {
      return { ok: false, reverted: false, reason: 'no_committed_payload' };
    }
    try {
      const raw = nativeLocalStorageGet(p.saveKey);
      if (!raw) {
        return {
          ok: false,
          reverted: true,
          reason: 'save_key_missing_after_commit',
          saveKeyMasked: maskStorageKeyName(p.saveKey),
          expectedSaveSeq: p.expectedSaveSeq,
          actualSaveSeq: null,
          prevParty: p.prevParty || [],
          expectedParty: p.expectedParty || [],
          actualParty: [],
        };
      }
      const parsed = JSON.parse(raw);
      const actualSaveSeq = parsed.saveSeq !== undefined && Number.isFinite(Number(parsed.saveSeq)) ? Number(parsed.saveSeq) : null;
      const actualParty = partyListSummary(parsed.party);
      const expectedParty = Array.isArray(p.expectedParty) ? p.expectedParty : [];
      const partyMatches = expectedParty.length === 0 || (
        actualParty.length === expectedParty.length && actualParty.every((v, idx) => String(v) === String(expectedParty[idx]))
      );
      const seqOk = p.expectedSaveSeq === null || actualSaveSeq === null || actualSaveSeq >= Number(p.expectedSaveSeq);

      // Verify all 6 domains: party + equip + cards + gems + skills + stats (with real prevUid -> actualUid proof)
      const failedDomains = [];
      const failedDetails = [];
      const equipEntries = [];
      const stepProofs = Object.create(null);
      let eqConfirmed = 0;
      let eqReverted = 0;
      let eqNoOp = 0;
      const checks = p.expectedChecks && typeof p.expectedChecks === 'object' ? p.expectedChecks : null;
      const heroesArr = Array.isArray(parsed.heroes) ? parsed.heroes : [];
      if (!partyMatches) failedDomains.push('characters');

      const recordSlotProof = (category, c, actualUid, matched) => {
        const prevStr = c.prevUid !== undefined && c.prevUid !== null ? String(c.prevUid) : '';
        const expStr = c.expectedUid !== undefined && c.expectedUid !== null ? String(c.expectedUid) : '';
        const actStr = actualUid !== undefined && actualUid !== null ? String(actualUid) : '';
        let statusCode;
        if (expStr && prevStr && expStr === prevStr) {
          statusCode = 'NO_OP';
          eqNoOp++;
        } else if (matched && actStr !== prevStr) {
          statusCode = 'CONFIRMADO_NO_SAVE';
          eqConfirmed++;
        } else {
          statusCode = 'REVERTIDO_PELO_HOST';
          eqReverted++;
        }
        equipEntries.push({
          stepId: c.stepId || '',
          category,
          heroName: c.heroName || `#${c.heroIndex}`,
          slotKey: c.slotKey || '-',
          prevUid: prevStr || '(vazio)',
          expectedUid: expStr || '-',
          actualUid: actStr || '(vazio)',
          statusCode,
        });
        if (c.stepId) {
          const existing = stepProofs[c.stepId];
          // For acc_pair (2 checks sharing one stepId), REVERTIDO_PELO_HOST takes precedence
          if (!existing || statusCode === 'REVERTIDO_PELO_HOST' || (existing.statusCode === 'NO_OP' && statusCode === 'CONFIRMADO_NO_SAVE')) {
            stepProofs[c.stepId] = {
              statusCode,
              prevUid: prevStr || '(vazio)',
              expectedUid: expStr || '-',
              actualUid: actStr || '(vazio)',
              detailPt: statusCode === 'CONFIRMADO_NO_SAVE'
                ? `Confirmado no save (uid: ${prevStr || '(vazio)'} -> ${actStr || '-'})`
                : (statusCode === 'NO_OP'
                  ? `Sem alteracao (uid ja era ${prevStr || '-'})`
                  : `Revertido pelo jogo (esperado uid ${expStr}, lido ${actStr || '(vazio)'})`),
              detailEn: statusCode === 'CONFIRMADO_NO_SAVE'
                ? `Confirmed in save (uid: ${prevStr || '(empty)'} -> ${actStr || '-'})`
                : (statusCode === 'NO_OP'
                  ? `No change (uid already ${prevStr || '-'})`
                  : `Reverted by game (expected uid ${expStr}, read ${actStr || '(empty)'})`),
            };
          }
        }
        return statusCode;
      };

      if (checks) {
        if (Array.isArray(checks.equip)) {
          for (let i = 0; i < checks.equip.length; i++) {
            const c = checks.equip[i];
            const h = heroesArr[c.heroIndex];
            const eqVal = h && isPlainObject(h.equip) ? h.equip[c.nativeKey || c.slotKey] : null;
            const actualUid = (eqVal && typeof eqVal === 'object') ? String(eqVal.uid || eqVal.id || '') : (eqVal !== null && eqVal !== undefined ? String(eqVal) : '');
            const matched = Boolean(c.expectedUid) && actualUid === String(c.expectedUid);
            const sc = recordSlotProof('equip', c, actualUid, matched);
            if (sc === 'REVERTIDO_PELO_HOST') {
              if (failedDomains.indexOf('equip') < 0) failedDomains.push('equip');
              failedDetails.push(`equip:${c.heroName || c.heroIndex}.${c.slotKey}(${c.prevUid || '-'}->${actualUid || '-'})`);
            }
          }
        }
        if (Array.isArray(checks.cards)) {
          for (let i = 0; i < checks.cards.length; i++) {
            const c = checks.cards[i];
            const h = heroesArr[c.heroIndex];
            const eqVal = h && isPlainObject(h.equip) ? h.equip[c.nativeKey || c.slotKey] : null;
            const eqObj = (eqVal && typeof eqVal === 'object') ? eqVal : (eqVal !== null && eqVal !== undefined ? findItemInSaveClone(parsed, eqVal) : null);
            const cardsArr = eqObj && Array.isArray(eqObj.cards) ? eqObj.cards : [];
            const foundCard = cardsArr.find((cd) => {
              if (!cd) return false;
              if (typeof cd === 'string') return cd === String(c.expectedItemId || '') || cd === String(c.expectedUid || '');
              return String(cd.uid || cd.id || '') === String(c.expectedUid || '') || getItemDefId(cd) === String(c.expectedItemId || '');
            });
            const actualUid = foundCard
              ? (typeof foundCard === 'string' ? foundCard : String(foundCard.uid || foundCard.id || getItemDefId(foundCard) || ''))
              : (cardsArr[0] ? (typeof cardsArr[0] === 'string' ? cardsArr[0] : String(cardsArr[0].uid || cardsArr[0].id || '')) : '');
            const sc = recordSlotProof('cards', c, actualUid, Boolean(foundCard));
            if (sc === 'REVERTIDO_PELO_HOST') {
              if (failedDomains.indexOf('cards') < 0) failedDomains.push('cards');
              failedDetails.push(`cards:${c.heroName || c.heroIndex}.${c.slotKey}`);
            }
          }
        }
        if (Array.isArray(checks.gems)) {
          for (let i = 0; i < checks.gems.length; i++) {
            const c = checks.gems[i];
            const h = heroesArr[c.heroIndex];
            const eqVal = h && isPlainObject(h.equip) ? h.equip[c.nativeKey || c.slotKey] : null;
            const eqObj = (eqVal && typeof eqVal === 'object') ? eqVal : (eqVal !== null && eqVal !== undefined ? findItemInSaveClone(parsed, eqVal) : null);
            const gemsArr = eqObj && Array.isArray(eqObj.gems) ? eqObj.gems : [];
            const foundGem = gemsArr.find((gm) => {
              if (!gm) return false;
              if (typeof gm === 'string') return gm === String(c.expectedUid || '');
              return String(gm.uid || gm.id || '') === String(c.expectedUid || '') || getItemDefId(gm) === String(c.expectedItemId || '');
            });
            const actualUid = foundGem
              ? (typeof foundGem === 'string' ? foundGem : String(foundGem.uid || foundGem.id || getItemDefId(foundGem) || ''))
              : (gemsArr[0] ? (typeof gemsArr[0] === 'string' ? gemsArr[0] : String(gemsArr[0].uid || gemsArr[0].id || '')) : '');
            const sc = recordSlotProof('gems', c, actualUid, Boolean(foundGem));
            if (sc === 'REVERTIDO_PELO_HOST') {
              if (failedDomains.indexOf('gems') < 0) failedDomains.push('gems');
              failedDetails.push(`gems:${c.heroName || c.heroIndex}.${c.slotKey}`);
            }
          }
        }
        if (Array.isArray(checks.skills)) {
          for (let i = 0; i < checks.skills.length; i++) {
            const c = checks.skills[i];
            const h = heroesArr[c.heroIndex];
            const actualBranch = h && isPlainObject(h.loadout) && h.loadout.branch ? String(h.loadout.branch).toLowerCase() : '';
            const actualSp = h && c.skField ? num(h[c.skField], 0) : null;
            const branchMismatch = Boolean(c.expectedBranch && actualBranch !== String(c.expectedBranch).toLowerCase());
            const spMismatch = Boolean(c.skField && c.expectedSkillPoints !== null && actualSp !== Number(c.expectedSkillPoints));
            let levelsMismatch = false;
            if (isPlainObject(c.expectedLevels)) {
              const curLvMap = (h && isPlainObject(h.loadout) && isPlainObject(h.loadout.levels)) ? h.loadout.levels : (h && isPlainObject(h.skills) ? h.skills : null);
              const lKeys = Object.keys(c.expectedLevels);
              for (let lk = 0; lk < lKeys.length; lk++) {
                const key = lKeys[lk];
                if (!curLvMap || num(curLvMap[key], -1) !== num(c.expectedLevels[key], -1)) {
                  levelsMismatch = true;
                  break;
                }
              }
            }
            if (branchMismatch || spMismatch || levelsMismatch) {
              if (failedDomains.indexOf('skills') < 0) failedDomains.push('skills');
              failedDetails.push(`skills:${c.heroName || c.heroIndex}`);
              if (c.stepId) stepProofs[c.stepId] = { statusCode: 'REVERTIDO_PELO_HOST', detailPt: `Skills revertidas (${actualBranch || '-'})`, detailEn: `Skills reverted (${actualBranch || '-'})` };
            } else if (c.stepId) {
              stepProofs[c.stepId] = { statusCode: 'CONFIRMADO_NO_SAVE', detailPt: `Skills confirmadas no save (${actualBranch || 'pts'})`, detailEn: `Skills confirmed in save (${actualBranch || 'pts'})` };
            }
          }
        }
        if (Array.isArray(checks.stats)) {
          for (let i = 0; i < checks.stats.length; i++) {
            const c = checks.stats[i];
            const h = heroesArr[c.heroIndex];
            const actualPts = h && c.statField ? num(h[c.statField], 0) : (h && isPlainObject(h.stats) ? num(h.stats.unspent, 0) : null);
            let statValsMismatch = false;
            if (isPlainObject(c.expectedStatSnapshot)) {
              const sObj = h && isPlainObject(h.stats) ? h.stats : null;
              const sKeys = Object.keys(c.expectedStatSnapshot);
              for (let sk = 0; sk < sKeys.length; sk++) {
                const key = sKeys[sk];
                if (!sObj || num(sObj[key], -1) !== num(c.expectedStatSnapshot[key], -1)) {
                  statValsMismatch = true;
                  break;
                }
              }
            }
            if (Array.isArray(c.expectedSArray)) {
              const hs = h && Array.isArray(h.s) ? h.s : null;
              if (!hs || hs.length < c.expectedSArray.length || c.expectedSArray.some((v, idx) => num(hs[idx], -1) !== num(v, -1))) {
                statValsMismatch = true;
              }
            }
            if ((c.expectedStatPoints !== null && actualPts !== Number(c.expectedStatPoints)) || statValsMismatch) {
              if (failedDomains.indexOf('stats') < 0) failedDomains.push('stats');
              failedDetails.push(`stats:${c.heroName || c.heroIndex}`);
              if (c.stepId) stepProofs[c.stepId] = { statusCode: 'REVERTIDO_PELO_HOST', detailPt: `Atributos revertidos (livres: ${actualPts})`, detailEn: `Stats reverted (free: ${actualPts})` };
            } else if (c.stepId) {
              stepProofs[c.stepId] = { statusCode: 'CONFIRMADO_NO_SAVE', detailPt: `Atributos confirmados no save (livres: ${actualPts})`, detailEn: `Stats confirmed in save (free: ${actualPts})` };
            }
          }
        }
      }

      const equipConfirmation = {
        confirmedCount: eqConfirmed,
        totalEquipSlots: equipEntries.length,
        revertedCount: eqReverted,
        noOpCount: eqNoOp,
        failedCount: 0,
        entries: equipEntries,
      };
      const reverted = !partyMatches || !seqOk || failedDomains.length > 0;
      const reason = !partyMatches
        ? 'party_reverted'
        : (!seqOk ? 'saveSeq_reverted' : (failedDomains.length > 0 ? `domains_reverted:${failedDomains.join(',')}` : 'readback_ok'));
      return {
        ok: !reverted,
        reverted,
        reason,
        failedDomains,
        revertedDomains: failedDomains,
        failedDetails,
        equipConfirmation,
        stepProofs,
        saveKeyMasked: maskStorageKeyName(p.saveKey),
        expectedSaveSeq: p.expectedSaveSeq,
        actualSaveSeq,
        prevSaveSeq: p.prevSaveSeq !== undefined ? p.prevSaveSeq : null,
        prevParty: p.prevParty || [],
        expectedParty,
        actualParty,
        checkedAt: new Date().toISOString(),
      };
    } catch (_) {
      return { ok: false, reverted: true, reason: 'readback_parse_error', saveKeyMasked: maskStorageKeyName(p.saveKey) };
    }
  }

  function recomputeCurrentStateFromReadback() {
    if (STATE.disposed) return;
    const read = readSaveReadOnly(true);
    if (read && read.save) {
      auditGameStorageKeys(STATE.saveKey);
      invalidateSimCaches();
      STATE.lastPlan = safeSection('analyze', () => analyzeEquipOptimizations(read.save), null);
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(read.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(read.save, { force: true }), null);
    }
  }

  function markExecutionLogHostReverted(readbackInfo, reasonCode) {
    const log = STATE.lastExecutionLog;
    if (!log) return null;
    if (log.liveSyncStatus === 'REVERTIDO_PELO_HOST' && log.hostReverted === true) return log;
    const rb = readbackInfo || {};
    const failedDomains = Array.isArray(rb.failedDomains) ? rb.failedDomains : [];
    const revertAll = failedDomains.length === 0 || failedDomains.indexOf('characters') >= 0 || rb.reason === 'saveSeq_reverted';
    const detailPt = `Host reverteu ${rb.saveKeyMasked || 'save v3'} (${rb.reason || reasonCode}): esperado party=[${(rb.expectedParty || []).join(',')}] seq>=${rb.expectedSaveSeq}, lido party=[${(rb.actualParty || []).join(',')}] seq=${rb.actualSaveSeq}.`;
    const detailEn = `Host reverted ${rb.saveKeyMasked || 'save v3'} (${rb.reason || reasonCode}): expected party=[${(rb.expectedParty || []).join(',')}] seq>=${rb.expectedSaveSeq}, read party=[${(rb.actualParty || []).join(',')}] seq=${rb.actualSaveSeq}.`;
    let newlyReverted = 0;
    if (Array.isArray(log.steps)) {
      log.steps.forEach((st) => {
        if (!st || (st.status !== 'ok' && st.statusCode !== 'APLICADO' && st.statusCode !== 'CONFIRMADO_NO_SAVE')) return;
        const cat = String(st.category || 'equip');
        const proof = rb.stepProofs && st.id ? rb.stepProofs[st.id] : null;
        if (revertAll || failedDomains.indexOf(cat) >= 0 || (proof && proof.statusCode === 'REVERTIDO_PELO_HOST')) {
          st.status = 'failed';
          st.statusCode = 'REVERTIDO_PELO_HOST';
          st.reasonCode = reasonCode || 'host_overwrote_storage';
          if (proof) {
            st.prevUid = proof.prevUid;
            st.expectedUid = proof.expectedUid;
            st.actualUid = proof.actualUid;
            st.detailPt = proof.detailPt || detailPt;
            st.detailEn = proof.detailEn || detailEn;
          } else {
            st.detailPt = detailPt;
            st.detailEn = detailEn;
          }
          newlyReverted++;
        }
      });
    }
    if (rb.equipConfirmation) {
      log.equipConfirmation = rb.equipConfirmation;
    }
    const prevOk = num(log.okCount, 0);
    const revDelta = newlyReverted > 0 ? newlyReverted : prevOk;
    log.liveSyncStatus = 'REVERTIDO_PELO_HOST';
    log.liveSyncOk = false;
    log.hostReverted = true;
    log.needsReload = true;
    log.revertedCount = num(log.revertedCount, 0) + revDelta;
    log.okCount = Math.max(0, prevOk - revDelta);
    log.failedCount = num(log.failedCount, 0) + revDelta;
    log.liveSyncDetailPt = detailPt;
    log.liveSyncDetailEn = detailEn;
    log.readbackEvidence = Object.assign({ reasonCode: reasonCode || 'host_overwrote_storage' }, rb);
    STATE.needsGameReloadHint = true;
    if (STATE.lastLiveSyncDiagnostics) {
      STATE.lastLiveSyncDiagnostics.status = 'REVERTIDO_PELO_HOST';
      STATE.lastLiveSyncDiagnostics.liveSyncOk = false;
      STATE.lastLiveSyncDiagnostics.detailPt = detailPt;
      STATE.lastLiveSyncDiagnostics.detailEn = detailEn;
      STATE.lastLiveSyncDiagnostics.readbackEvidence = log.readbackEvidence;
    }
    recordExecutionLog(log);
    recomputeCurrentStateFromReadback();
    pushHistory({ kind: 'host_revert', status: 'failed', detail: `${rb.saveKeyMasked || 'save_v3'}: ${rb.reason || reasonCode}` });
    showToast(L('Atencao: o jogo reverteu o save escrito! Veja Log de Execucao.', 'Warning: game reverted the written save! See Execution Log.'), 'err');
    scheduleRender();
    return log;
  }

  let readbackTimers = [];
  function clearReadbackTimers() {
    while (readbackTimers.length) {
      const tid = readbackTimers.pop();
      ACTIVE_TIMEOUTS.delete(tid);
      try { clearTimeout(tid); } catch (_) { /* ignore */ }
    }
  }

  function schedulePostCommitReadbackCheck(payload) {
    clearReadbackTimers();
    if (!payload || !payload.saveKey) return;
    [350, 1200].forEach((ms) => {
      const tid = setTimeout(() => {
        ACTIVE_TIMEOUTS.delete(tid);
        if (STATE.disposed) return;
        const rb = verifyCommittedSaveReadback(payload);
        if (rb && rb.reverted) {
          markExecutionLogHostReverted(rb, 'host_overwrote_storage');
        }
      }, ms);
      ACTIVE_TIMEOUTS.add(tid);
      readbackTimers.push(tid);
    });
  }

  function reloadGameWithCommittedSave() {
    const payload = STATE.lastCommittedPayload;
    if (payload && payload.saveKey && typeof payload.raw === 'string') {
      try { nativeLocalStorageSet(payload.saveKey, payload.raw); } catch (_) { /* ignore */ }
      try {
        if (typeof window.sessionStorage === 'object' && window.sessionStorage) {
          window.sessionStorage.setItem(getPendingReloadVerifyKey(), JSON.stringify({
            saveKey: payload.saveKey,
            expectedSaveSeq: payload.expectedSaveSeq,
            expectedParty: payload.expectedParty,
            prevParty: payload.prevParty,
            prevSaveSeq: payload.prevSaveSeq,
            expectedChecks: payload.expectedChecks || null,
            committedAt: payload.committedAt,
          }));
        }
      } catch (_) { /* ignore */ }
      try {
        // Block stale in-memory beforeunload auto-save from overwriting ONLY this saveKey during reload transition
        const targetKey = payload.saveKey;
        const origSetItem = window.localStorage.setItem;
        window.localStorage.setItem = function guardedReloadSetItem(k, v) {
          if (k === targetKey) {
            return;
          }
          return origSetItem.call(window.localStorage, k, v);
        };
        const finalize = () => {
          try { nativeLocalStorageSet(targetKey, payload.raw); } catch (_) { /* ignore */ }
        };
        if (typeof window.addEventListener === 'function') {
          window.addEventListener('beforeunload', finalize, true);
          window.addEventListener('pagehide', finalize, true);
          CLEANUP_FNS.push(() => {
            try {
              window.removeEventListener('beforeunload', finalize, true);
              window.removeEventListener('pagehide', finalize, true);
            } catch (_) { /* ignore */ }
          });
        }
      } catch (_) { /* ignore */ }
    }
    STATE.needsGameReloadHint = false;
    try { window.location.reload(); } catch (_) { /* ignore */ }
    return { reloaded: true, guarded: Boolean(payload && payload.saveKey) };
  }

  function verifyPendingReloadReadback() {
    let pending = null;
    try {
      if (typeof window.sessionStorage !== 'object' || !window.sessionStorage) return null;
      const raw = window.sessionStorage.getItem(getPendingReloadVerifyKey());
      if (!raw) return null;
      window.sessionStorage.removeItem(getPendingReloadVerifyKey());
      pending = JSON.parse(raw);
    } catch (_) {
      return null;
    }
    if (!pending || !pending.saveKey) return null;
    hydrateInventoryFromServerIfAvailable();
    const rb = verifyCommittedSaveReadback(pending);
    if (rb.reverted) {
      markExecutionLogHostReverted(rb, 'reverted_after_reload');
      return { status: 'REVERTIDO_PELO_HOST', readback: rb };
    }
    const log = STATE.lastExecutionLog;
    if (log) {
      log.liveSyncStatus = 'RELOAD_PERSISTED_OK';
      log.liveSyncOk = true;
      log.hostReverted = false;
      log.needsReload = false;
      log.readbackEvidence = Object.assign({ reasonCode: 'reload_persisted_ok' }, rb);
      if (rb.equipConfirmation) log.equipConfirmation = rb.equipConfirmation;
      if (Array.isArray(log.steps) && rb.stepProofs) {
        log.steps.forEach((st) => {
          const proof = st && st.id ? rb.stepProofs[st.id] : null;
          if (!proof) return;
          st.statusCode = proof.statusCode;
          if (proof.prevUid !== undefined) st.prevUid = proof.prevUid;
          if (proof.expectedUid !== undefined) st.expectedUid = proof.expectedUid;
          if (proof.actualUid !== undefined) st.actualUid = proof.actualUid;
          st.detailPt = proof.detailPt;
          st.detailEn = proof.detailEn;
        });
      }
      log.liveSyncDetailPt = `Persistencia confirmada apos reload (${rb.saveKeyMasked}, saveSeq=${rb.actualSaveSeq}).`;
      log.liveSyncDetailEn = `Persistence confirmed after reload (${rb.saveKeyMasked}, saveSeq=${rb.actualSaveSeq}).`;
      recordExecutionLog(log);
    }
    STATE.needsGameReloadHint = false;
    recomputeCurrentStateFromReadback();
    scheduleRender();
    return { status: 'RELOAD_PERSISTED_OK', readback: rb };
  }

  // Strictly isolated save v3 commit — ONLY called on explicit user action inside executeApprovalBatchAtomic.
  function commitApprovedSaveV3(saveKey, mutatedSave, expectedChecks) {
    if (!saveKey || !String(saveKey).startsWith(SAVE_PREFIX) || String(saveKey).endsWith('::guest')) {
      return { ok: false, reason: 'invalid_save_key' };
    }
    try {
      const prevRaw = nativeLocalStorageGet(saveKey);
      let prevSaveSeq = null;
      let prevParty = [];
      if (prevRaw) {
        try { nativeLocalStorageSet(getSaveBackupStorageKey(), prevRaw); } catch (_) { /* best-effort backup */ }
        try {
          const prevObj = JSON.parse(prevRaw);
          prevSaveSeq = prevObj.saveSeq !== undefined && Number.isFinite(Number(prevObj.saveSeq)) ? Number(prevObj.saveSeq) : null;
          prevParty = partyListSummary(prevObj.party);
        } catch (_) { /* ignore */ }
      }
      const nowMs = Date.now();
      if (mutatedSave.saveSeq !== undefined && Number.isFinite(Number(mutatedSave.saveSeq))) {
        mutatedSave.saveSeq = Number(mutatedSave.saveSeq) + 1;
      } else {
        mutatedSave.saveSeq = nowMs;
      }
      if (typeof mutatedSave.lastTick === 'number') {
        mutatedSave.lastTick = Math.max(nowMs, mutatedSave.lastTick + 1);
      }
      if (Object.prototype.hasOwnProperty.call(mutatedSave, 'updatedAt')) {
        mutatedSave.updatedAt = typeof mutatedSave.updatedAt === 'number' ? Math.max(nowMs, mutatedSave.updatedAt + 1) : new Date(nowMs).toISOString();
      }
      if (Object.prototype.hasOwnProperty.call(mutatedSave, 'savedAt')) {
        mutatedSave.savedAt = typeof mutatedSave.savedAt === 'number' ? Math.max(nowMs, mutatedSave.savedAt + 1) : new Date(nowMs).toISOString();
      }
      const expectedParty = partyListSummary(mutatedSave.party);
      const nextRaw = JSON.stringify(mutatedSave);
      const backupKey = getSaveBackupStorageKey();
      nativeLocalStorageSet(saveKey, nextRaw);

      const payload = {
        saveKey,
        raw: nextRaw,
        expectedSaveSeq: Number(mutatedSave.saveSeq),
        expectedParty,
        prevSaveSeq,
        prevParty,
        expectedChecks: expectedChecks || null,
        committedAt: nowMs,
      };
      hydrateInventoryFromServerIfAvailable();
      const readback = verifyCommittedSaveReadback(payload);
      if (readback.reverted) {
        return { ok: false, reason: 'storage_readback_mismatch', readback };
      }
      STATE.lastCommittedPayload = payload;
      const storageAudit = auditGameStorageKeys(saveKey);
      const liveSync = syncSaveToLiveGameHost(mutatedSave, saveKey, prevRaw, nextRaw);
      if (!liveSync.liveSyncOk) {
        schedulePostCommitReadbackCheck(payload);
      }
      return { ok: true, newSaveSeq: mutatedSave.saveSeq, backupKey, liveSync, readback, storageAudit };
    } catch (_) {
      return { ok: false, reason: 'storage_write_failed' };
    }
  }

  function getPreset() {
    const p = String(PROFILE_CONFIG.preset || BALANCE_CONFIG.defaultPreset).toLowerCase();
    return BALANCE_CONFIG.presets[p] ? p : BALANCE_CONFIG.defaultPreset;
  }

  function setPreset(preset) {
    const p = BALANCE_CONFIG.presets[preset] ? preset : BALANCE_CONFIG.defaultPreset;
    patchProfileConfig({ preset: p });
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastPlan = safeSection('analyze', () => analyzeEquipOptimizations(STATE.save), null);
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    scheduleRender();
    return p;
  }

  function getMode() {
    const m = String(PROFILE_CONFIG.mode || BALANCE_CONFIG.defaultMode).toLowerCase();
    return BALANCE_CONFIG.modes[m] ? m : BALANCE_CONFIG.defaultMode;
  }

  function setMode(mode) {
    const m = BALANCE_CONFIG.modes[mode] ? mode : BALANCE_CONFIG.defaultMode;
    patchProfileConfig({ mode: m });
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { mode: m, force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: false }), null);
    }
    scheduleRender();
    return m;
  }

  function getTarget() {
    return String(PROFILE_CONFIG.target || '1');
  }

  function setTarget(target) {
    const t = String(target || '1').trim().slice(0, 64) || '1';
    patchProfileConfig({ target: t });
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { target: t, force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    scheduleRender();
    return t;
  }

  function getAbyssMap() {
    const raw = String(PROFILE_CONFIG.abyssMap || 'magma_3').trim().toLowerCase();
    return ABYSS_MAP_CATALOG[raw] ? raw : 'magma_3';
  }

  function setAbyssMap(mapId) {
    const raw = String(mapId || 'magma_3').trim().toLowerCase();
    const id = ABYSS_MAP_CATALOG[raw] ? raw : 'magma_3';
    patchProfileConfig({ abyssMap: id });
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    scheduleRender();
    return id;
  }

  function getAbyssDifficulty() {
    const raw = String(PROFILE_CONFIG.abyssDifficulty || 'abismo').trim().toLowerCase();
    return ABYSS_DIFFICULTIES.includes(raw) ? raw : 'abismo';
  }

  function setAbyssDifficulty(diff) {
    const raw = String(diff || 'abismo').trim().toLowerCase();
    const d = ABYSS_DIFFICULTIES.includes(raw) ? raw : 'abismo';
    patchProfileConfig({ abyssDifficulty: d });
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    scheduleRender();
    return d;
  }

  function isHeroMagicOriented(hero, classIdOpt) {
    if (!hero || typeof hero !== 'object') return false;
    const cid = classIdOpt || matchHeroClassId(hero);
    const st = isPlainObject(hero.stats) ? hero.stats : {};
    const dist = getHeroDistributedStats(hero);
    const intVal = num(dist.int, num(st.int, 0));
    const strVal = num(dist.str, num(st.str, 0));
    const dexVal = num(dist.dex, num(st.dex, 0));
    const agiVal = num(dist.agi, num(st.agi, 0));
    const matkVal = num(st.matk, 0);
    const atkVal = num(st.atk, 0);
    if (cid === 'warlock' || cid === 'sorcerer' || cid === 'arch_bishop' || cid === 'soul_reaper') return true;
    if (cid === 'geneticist') return intVal >= strVal || matkVal > atkVal;
    if (matkVal > 0 || atkVal > 0) return matkVal > atkVal;
    return intVal > Math.max(strVal, dexVal, agiVal);
  }

  function scanAbyssDomVerdict() {
    try {
      if (typeof document === 'undefined' || !document.body) return { verdict: 'none', text: '' };
      const nodes = document.querySelectorAll('div,p,span,section,h2,h3,h4,[role="status"],[role="alert"],[class*="abyss"],[class*="abismo"],[class*="nightmare"],[class*="pesadelo"]');
      const limit = Math.min(nodes.length, 320);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (!el || (el.closest && el.closest(`#${ROOT_ID}`))) continue;
        if (el.children && el.children.length > 3) continue;
        const txt = String(el.textContent || '').trim();
        if (!txt || txt.length > 260) continue;
        if (ABYSS_GLOBAL_RULES.failingTextPattern.test(txt)) {
          return { verdict: 'failing_paying_normal', text: txt };
        }
        if (ABYSS_GLOBAL_RULES.verifyingTextPattern.test(txt)) {
          return { verdict: 'verifying_in_game', text: txt };
        }
      }
    } catch (_) {
      /* ignore DOM scan failures */
    }
    return { verdict: 'none', text: '' };
  }

  function isThirdClassHero(hero) {
    if (!hero || !isHeroCreated(hero)) return false;
    const rawKey = String(hero.classKey || hero.c || hero.builderKey || '').toLowerCase();
    if (rawKey.includes('|third')) return true;
    const tier = String(hero.tier || hero.classTier || '').toLowerCase();
    if (tier === 'third' || tier === '3' || tier === '3rd') return true;
    const lvl = num(hero.baseLevel || hero.level, 0);
    if (hero.reborn && lvl >= 100) return true;
    return !!matchHeroClassId(hero);
  }

  function evaluateAbyssState(save, teamMembers, opts) {
    const o = opts || {};
    const rawMap = String(o.mapId || getAbyssMap()).toLowerCase();
    const mapId = ABYSS_MAP_CATALOG[rawMap] ? rawMap : 'magma_3';
    const mapCfg = ABYSS_MAP_CATALOG[mapId];
    const rawDiff = String(o.difficulty || getAbyssDifficulty()).toLowerCase();
    const difficulty = ABYSS_DIFFICULTIES.includes(rawDiff) ? rawDiff : 'abismo';
    const specialRuleActive = difficulty === 'abismo';

    const domVerdict = o.domVerdict ? o.domVerdict : scanAbyssDomVerdict();
    const liveVerdict = domVerdict && domVerdict.verdict ? domVerdict.verdict : 'none';
    const liveVerdictText = domVerdict && domVerdict.text ? String(domVerdict.text) : '';

    const heroes = Array.isArray(save && save.heroes) ? save.heroes.filter((h) => isHeroCreated(h)) : [];
    let heroes175Count = 0;
    let heroes150Count = 0;
    let thirdClassCount = 0;
    heroes.forEach((h) => {
      const lv = num(h.baseLevel || h.level, 0);
      if (lv >= 175) heroes175Count++;
      if (lv >= 150) heroes150Count++;
      if (isThirdClassHero(h)) thirdClassCount++;
    });

    const abObj = isPlainObject(save && save.abyss) ? save.abyss
      : (isPlainObject(save && save.abismo) ? save.abismo : {});
    const mapsObj = isPlainObject(abObj.maps) ? abObj.maps
      : (isPlainObject(abObj.progress) ? abObj.progress : {});
    let mapEntry = null;
    for (let i = 0; i < mapCfg.saveMapAliases.length; i++) {
      const al = mapCfg.saveMapAliases[i];
      if (isPlainObject(mapsObj[al])) { mapEntry = mapsObj[al]; break; }
    }

    const normalMvpKills = mapEntry
      ? Math.max(0, Math.round(num(mapEntry.mvpKillsNormal !== undefined ? mapEntry.mvpKillsNormal : (mapEntry.normalMvpKills !== undefined ? mapEntry.normalMvpKills : mapEntry.mvpWins), 0)))
      : 0;
    const hasNormalMvpData = !!(mapEntry && (mapEntry.mvpKillsNormal !== undefined || mapEntry.normalMvpKills !== undefined || mapEntry.mvpWins !== undefined));
    const trialProgress = mapEntry
      ? Math.max(0, Math.round(num(mapEntry.trialProgress !== undefined ? mapEntry.trialProgress : mapEntry.provaProgress, 0)))
      : 0;
    const hasTrialData = !!(mapEntry && (mapEntry.trialProgress !== undefined || mapEntry.provaProgress !== undefined));

    let vigorMinutesLeft = null;
    if (abObj.vigorMinutesLeft !== undefined) vigorMinutesLeft = Math.max(0, Math.round(num(abObj.vigorMinutesLeft, 0)));
    else if (abObj.vigorMin !== undefined) vigorMinutesLeft = Math.max(0, Math.round(num(abObj.vigorMin, 0)));
    else if (save && save.abyssVigor !== undefined) vigorMinutesLeft = Math.max(0, Math.round(num(save.abyssVigor, 0)));

    // Optional lightweight 18 Abismo achievements counter (NEVER invent when absent in save)
    let achievementsDone = null;
    let achievementsFound = false;
    if (Array.isArray(abObj.achievements)) {
      achievementsDone = Math.min(ABYSS_GLOBAL_RULES.achievementsTotal, abObj.achievements.length);
      achievementsFound = true;
    } else if (isPlainObject(abObj.achievements)) {
      achievementsDone = Math.min(ABYSS_GLOBAL_RULES.achievementsTotal, Object.values(abObj.achievements).filter(Boolean).length);
      achievementsFound = true;
    } else if (save && isPlainObject(save.achievements)) {
      const abKeys = Object.keys(save.achievements).filter((k) => /(abyss|abismo|pesadelo|nightmare|magma_3|varmundt|rudus|verus)/i.test(k));
      if (abKeys.length > 0) {
        achievementsDone = Math.min(ABYSS_GLOBAL_RULES.achievementsTotal, abKeys.filter((k) => Boolean(save.achievements[k])).length);
        achievementsFound = true;
      }
    } else if (save && Array.isArray(save.achievements)) {
      const abItems = save.achievements.filter((k) => /(abyss|abismo|pesadelo|nightmare|magma_3|varmundt|rudus|verus)/i.test(String(k)));
      if (abItems.length > 0) {
        achievementsDone = Math.min(ABYSS_GLOBAL_RULES.achievementsTotal, abItems.length);
        achievementsFound = true;
      }
    }

    const activeMembers = Array.isArray(teamMembers) ? teamMembers.filter(Boolean) : [];
    const reqIssuesPt = [];
    const reqIssuesEn = [];
    if (difficulty === 'pesadelo' || difficulty === 'abismo') {
      if (heroes175Count < ABYSS_GLOBAL_RULES.unlockMinHeroes175) {
        reqIssuesPt.push(`Precisa de 4 herois no nv. 175 (atual: ${heroes175Count}/4)`);
        reqIssuesEn.push(`Requires 4 heroes at Lv. 175 (current: ${heroes175Count}/4)`);
      }
      if (hasNormalMvpData && normalMvpKills < ABYSS_GLOBAL_RULES.unlockMvpKillsNormal) {
        reqIssuesPt.push(`Precisa de 30 vitorias no MVP Normal (atual: ${normalMvpKills}/30)`);
        reqIssuesEn.push(`Requires 30 Normal MVP wins (current: ${normalMvpKills}/30)`);
      }
      if (thirdClassCount < ABYSS_GLOBAL_RULES.abismoRequiredHeroes) {
        reqIssuesPt.push(`3a classe obrigatoria (atual: ${thirdClassCount}/4)`);
        reqIssuesEn.push(`3rd class required (current: ${thirdClassCount}/4)`);
      }
    }
    const unlocked = reqIssuesPt.length === 0;
    const shortPartyPenalty = difficulty === 'abismo' && activeMembers.length > 0 && activeMembers.length < ABYSS_GLOBAL_RULES.abismoRequiredHeroes;

    const hasSupportOrAb = activeMembers.some((m) => normalizeRole(m.role) === 'support' || m.isArchBishop === true || m.hasHealSkill === true);
    const hasTank = activeMembers.some((m) => normalizeRole(m.role) === 'tank');
    const ruleWipeFlag = specialRuleActive && (
      (mapId === 'magma_3' && activeMembers.length > 0 && !hasSupportOrAb)
      || (mapId === 'varmundt_1' && activeMembers.length > 0 && !hasTank)
      || shortPartyPenalty
    );
    const wipeTelemetry = getCombatTelemetry('abismo').some((e) => e && e.outcome !== 'clear');
    const anyDead = heroes.some((h) => h.alive === false);

    let status = 'survives';
    let statusLabelPt = 'Sobrevive';
    let statusLabelEn = 'Survives';
    if (liveVerdict === 'verifying_in_game') {
      status = 'verifying_in_game';
      statusLabelPt = 'Verificando no jogo';
      statusLabelEn = 'Verifying in game';
    } else if (liveVerdict === 'failing_paying_normal' && difficulty !== 'normal') {
      status = 'wipe_risk';
      statusLabelPt = 'Risco de wipe (pagando como Normal)';
      statusLabelEn = 'Wipe risk (paying as Normal)';
    } else if (!unlocked) {
      status = 'locked_requirement';
      statusLabelPt = 'Bloqueado por requisito';
      statusLabelEn = 'Locked by requirement';
    } else if (ruleWipeFlag || (specialRuleActive && (wipeTelemetry || anyDead))) {
      status = 'wipe_risk';
      statusLabelPt = 'Risco de wipe';
      statusLabelEn = 'Wipe risk';
    }

    return {
      mapId,
      mapCfg,
      difficulty,
      specialRuleActive,
      liveVerdict,
      liveVerdictText,
      unlocked,
      heroes175Count,
      heroes150Count,
      thirdClassCount,
      normalMvpKills,
      normalMvpGoal: ABYSS_GLOBAL_RULES.unlockMvpKillsNormal,
      hasNormalMvpData,
      trialProgress,
      trialGoal: mapCfg.trialGoal,
      hasTrialData,
      vigorMinutesLeft,
      achievementsDone,
      achievementsTotal: ABYSS_GLOBAL_RULES.achievementsTotal,
      achievementsFound,
      shortPartyPenalty,
      ruleWipeFlag,
      status,
      statusLabelPt,
      statusLabelEn,
      reqIssuesPt,
      reqIssuesEn,
      recommendedHintPt: specialRuleActive
        ? mapCfg.recPt
        : `Em ${difficulty === 'pesadelo' ? 'Pesadelo' : 'Normal'} a regra especial "${mapCfg.specialRuleNamePt}" NAO esta ativa — foque em DPS/limpeza para ${mapCfg.trialNamePt}.`,
      recommendedHintEn: specialRuleActive
        ? mapCfg.recEn
        : `In ${difficulty === 'pesadelo' ? 'Nightmare' : 'Normal'} the special rule "${mapCfg.specialRuleNameEn}" is NOT active — focus DPS/clear speed for ${mapCfg.trialNameEn}.`,
    };
  }

  function getMinRefineProtect() {
    const eff = getEffectiveBalanceConfig();
    const fallback = num(eff.protections && eff.protections.defaultMinRefineProtect, 7);
    const raw = Number(PROFILE_CONFIG.minRefineProtect);
    return Number.isFinite(raw) ? Math.max(0, Math.min(20, Math.round(raw))) : fallback;
  }

  function setMinRefineProtect(val) {
    const n = Math.max(0, Math.min(20, Math.round(num(val, 7))));
    patchProfileConfig({ minRefineProtect: n });
    if (STATE.save) {
      STATE.lastPlan = safeSection('analyze', () => analyzeEquipOptimizations(STATE.save), null);
    }
    scheduleRender();
    return n;
  }

  function getRoleLocks() {
    const raw = isPlainObject(PROFILE_CONFIG.roleLocks) ? PROFILE_CONFIG.roleLocks : {};
    const clean = {};
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = String(raw[k] || '').trim().toLowerCase();
      if (v === 'tank' || v === 'support' || v === 'dps') {
        clean[k] = v;
      }
    }
    return clean;
  }

  function setHeroRoleLock(heroId, role) {
    const id = String(heroId || '').trim();
    if (!id) return;
    const next = Object.assign({}, getRoleLocks());
    const r = String(role || '').trim().toLowerCase();
    if (r === 'tank' || r === 'support' || r === 'dps') {
      next[id] = r;
    } else {
      delete next[id];
    }
    patchProfileConfig({ roleLocks: next });
    invalidateSimCaches();
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    scheduleRender();
  }

  function getRoleLocksHash() {
    const locks = getRoleLocks();
    const keys = Object.keys(locks).sort();
    return fastHash(keys.map((k) => `${k}:${locks[k]}`).join('|'));
  }

  // ------------------------------------------------------------------ App State
  const STATE = {
    saveKey: '',
    saveUuidMasked: '',
    saveSeq: null,
    worldEpoch: null,
    currentMap: '',
    rawLength: 0,
    rawHash: '',
    save: null,
    lastReadAt: 0,
    lastDirtyAt: 0,
    lastRefreshAt: 0,
    lastRefreshSource: 'preset',
    lastRefreshChangedHero: false,
    lastRefreshChangedModes: {},
    lastHeroSig: '',
    lastMatrixModeSigs: {},
    pulseUntil: 0,
    lastRefreshCount: 0,
    lastDriftReport: null,
    lastPlan: null,
    lastQuartets: null,
    lastSimulation: null,
    lastContentMatrix: null,
    liveContentState: null,
    simFilter: 'all',
    expandedSimCats: { equip: false, gems: false, cards: false, skills: false, stats: false, characters: false },
    selectedHeroDetailId: '',
    selectedDiffHeroId: '',
    wideMode: !!lsGet(STORAGE_KEYS.wideMode, false),
    guideOpen: lsGet(STORAGE_KEYS.guideDismissed, 'unset') === 'open',
    queue: [],
    executionMode: 'readonly_sim',
    executionProgress: null,
    lastProgressTrace: [],
    lastExecutionLog: lsGet(`${STORAGE_KEYS.lastExecLogPrefix}${getProfileId()}`, null),
    lastLiveSyncDiagnostics: null,
    lastCommittedPayload: null,
    lastStorageAudit: null,
    gameModuleCache: null,
    normalizedCatalog: null,
    lastCatalogSyncRejection: null,
    lastAccountSnapshotAudit: null,
    activeActionSubtab: 'do_now',
    awakeningSliderByItem: {},
    activeBazarUidSet: new Set(),
    catalogStatus: null,
    needsGameReloadHint: false,
    updateDiagnostics: {
      lastUpdateCheck: '',
      localVersion: VERSION,
      remoteVersion: '',
      sha256Match: null,
      binaryUpdateAvailable: false,
      scriptUpdated: false,
      failureReason: '',
    },
    pendingFullTeamConfirm: false,
    pendingCalibration: null,
    toast: null,
    toastTimer: null,
    activeTab: normalizeActiveTab(lsGet(STORAGE_KEYS.activeTab, 'optimize')),
    tabScrollMap: Object.create(null),
    lastRenderedTab: '',
    panelOpen: lsGet(STORAGE_KEYS.panelOpen, true) !== false,
    disposed: false,
    approvalRunning: false,
  };

  // ------------------------------------------------ Read-Only Save v3 Reader
  function extractSaveMeta(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      return { saveSeq: null, worldEpoch: null, currentMap: '', updatedAt: 0 };
    }
    const seqCandidates = [parsed.saveSeq, parsed.meta && parsed.meta.saveSeq, parsed.seq];
    let saveSeq = null;
    for (let i = 0; i < seqCandidates.length; i++) {
      if (seqCandidates[i] !== undefined && seqCandidates[i] !== null && Number.isFinite(Number(seqCandidates[i]))) {
        saveSeq = Number(seqCandidates[i]);
        break;
      }
    }
    const epochCandidates = [parsed.worldEpoch, parsed.meta && parsed.meta.worldEpoch, parsed.epoch];
    let worldEpoch = null;
    for (let i = 0; i < epochCandidates.length; i++) {
      if (epochCandidates[i] !== undefined && epochCandidates[i] !== null) {
        worldEpoch = String(epochCandidates[i]);
        break;
      }
    }
    const rawMap = parsed.currentMap !== undefined ? parsed.currentMap : (parsed.map || '');
    const currentMap = typeof rawMap === 'string'
      ? rawMap
      : (rawMap && typeof rawMap === 'object' ? String(rawMap.id || rawMap.name || '') : '');
    const updatedAt = num(parsed.updatedAt || (parsed.meta && parsed.meta.updatedAt) || parsed.savedAt || 0, 0);
    return { saveSeq, worldEpoch, currentMap, updatedAt };
  }

  function findActiveSaveKey() {
    const candidates = [];
    try {
      const len = window.localStorage.length;
      for (let i = 0; i < len; i++) {
        const key = window.localStorage.key(i);
        if (!key || !key.startsWith(SAVE_PREFIX)) continue;
        const uuid = key.slice(SAVE_PREFIX.length).trim();
        // Strictly ignore ::guest saves
        if (!uuid || uuid.toLowerCase() === 'guest') continue;
        const raw = window.localStorage.getItem(key);
        if (!raw) continue;
        let saveSeq = -1;
        let updatedAt = 0;
        try {
          const parsed = JSON.parse(raw);
          const meta = extractSaveMeta(parsed);
          saveSeq = meta.saveSeq !== null ? meta.saveSeq : -1;
          updatedAt = meta.updatedAt;
        } catch (_) {
          continue;
        }
        candidates.push({ key, uuid, rawLen: raw.length, saveSeq, updatedAt });
      }
    } catch (err) {
      recordError('findActiveSaveKey', err);
      return null;
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      if (b.saveSeq !== a.saveSeq) return b.saveSeq - a.saveSeq;
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return b.rawLen - a.rawLen;
    });
    return candidates[0];
  }

  function invalidateQueueForEpochChange(prevEpoch, nextEpoch) {
    if (!STATE.queue.length) return;
    const removed = STATE.queue.length;
    STATE.queue = [];
    pushHistory({
      kind: 'epoch_reset',
      status: 'aborted',
      detail: `worldEpoch ${String(prevEpoch)} -> ${String(nextEpoch)} (${removed} cleared)`,
    });
    postApprovalState();
    showToast(
      L(
        `worldEpoch mudou (${prevEpoch} -> ${nextEpoch}). Fila invalidada por seguranca.`,
        `worldEpoch changed (${prevEpoch} -> ${nextEpoch}). Queue cleared for safety.`
      ),
      'warn'
    );
  }

  function readSaveReadOnly(force) {
    STATE.lastReadAt = Date.now();
    const active = findActiveSaveKey();
    if (!active) {
      const hadSave = !!STATE.save;
      STATE.saveKey = '';
      STATE.saveUuidMasked = '';
      STATE.saveSeq = null;
      STATE.worldEpoch = null;
      STATE.currentMap = '';
      STATE.rawLength = 0;
      STATE.rawHash = '';
      STATE.save = null;
      return { dirty: hadSave, found: false, save: null };
    }

    let raw = null;
    try {
      raw = window.localStorage.getItem(active.key);
    } catch (err) {
      recordError('readSaveReadOnly', err);
      return { dirty: false, found: false, save: STATE.save };
    }
    if (!raw) return { dirty: false, found: false, save: STATE.save };

    const hash = fastHash(raw);
    if (!force &&
        active.key === STATE.saveKey &&
        raw.length === STATE.rawLength &&
        hash === STATE.rawHash &&
        STATE.save) {
      return { dirty: false, found: true, save: STATE.save };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      recordError('readSaveReadOnly.parse', err);
      return { dirty: false, found: false, save: STATE.save };
    }

    const meta = extractSaveMeta(parsed);
    const sameDirtyToken = !force &&
      active.key === STATE.saveKey &&
      meta.saveSeq !== null &&
      meta.saveSeq === STATE.saveSeq &&
      meta.worldEpoch === STATE.worldEpoch &&
      hash === STATE.rawHash;
    if (sameDirtyToken) return { dirty: false, found: true, save: STATE.save };

    const prevEpoch = STATE.worldEpoch;
    if (prevEpoch !== null && meta.worldEpoch !== null && prevEpoch !== meta.worldEpoch) {
      invalidateQueueForEpochChange(prevEpoch, meta.worldEpoch);
    }

    STATE.saveKey = active.key;
    STATE.saveUuidMasked = maskUuid(active.uuid);
    STATE.saveSeq = meta.saveSeq;
    STATE.worldEpoch = meta.worldEpoch;
    STATE.currentMap = meta.currentMap;
    STATE.rawLength = raw.length;
    STATE.rawHash = hash;
    STATE.save = parsed;
    STATE.lastDirtyAt = Date.now();

    return { dirty: true, found: true, save: parsed };
  }

  // -------------------------------------- Incremental Inventory Index (256/chunk)
  const INVENTORY_INDEX = {
    scopeKey: '',
    map: new Map(),
    cursor: 0,
    totalItems: 0,
    entries: [],
    seenUids: new Set(),
    idleHandle: null,
    idleIsRic: false,
    sweeping: false,
    lastCompletedAt: 0,
    chunkCount: 0,
  };

  function getItemRefine(item) {
    if (!item || typeof item !== 'object') return 0;
    if (item.refine !== undefined) return Math.max(0, num(item.refine, 0));
    if (item.refineLevel !== undefined) return Math.max(0, num(item.refineLevel, 0));
    if (item.plus !== undefined) return Math.max(0, num(item.plus, 0));
    return 0;
  }

  function getSaveMatFavSet(saveOpt) {
    const save = saveOpt || STATE.save || null;
    const out = new Set();
    if (!save || typeof save !== 'object') return out;
    const mf = save.matFav;
    if (Array.isArray(mf)) {
      mf.forEach((v) => {
        const s = String(v || '').trim().toLowerCase();
        if (s) out.add(s);
      });
    } else if (isPlainObject(mf)) {
      Object.keys(mf).forEach((k) => {
        if (mf[k]) out.add(String(k).trim().toLowerCase());
      });
    }
    return out;
  }

  function isItemMatFav(item, saveOpt) {
    if (!item || typeof item !== 'object') return false;
    if (item.matFav === true) return true;
    const mfSet = getSaveMatFavSet(saveOpt);
    if (!mfSet.size) return false;
    const keys = [item.uid, typeof item.aegis === 'string' ? item.aegis : '', item.defId, item.id];
    for (let i = 0; i < keys.length; i++) {
      const k = String(keys[i] || '').trim().toLowerCase();
      if (k && mfSet.has(k)) return true;
    }
    return false;
  }

  function isItemAegis(item) {
    return !!(item && typeof item === 'object' && (item.aegis === true || item.aegisProtected === true));
  }

  function isItemUnidentified(item) {
    return !!(item && typeof item === 'object' && item.identified === false);
  }

  function normalizeSlotName(rawSlot) {
    const k = String(rawSlot || '').trim().toLowerCase();
    if (!k) return '';
    return BALANCE_CONFIG.slotAliases[k] || '';
  }

  function inferItemSlotAndKind(item) {
    if (!item || typeof item !== 'object') return { category: 'other', slot: '', inferredFromAegis: false };
    const catItems = STATE && STATE.normalizedCatalog && STATE.normalizedCatalog.itemsById;
    if (catItems) {
      const catRec = lookupCatalogRecord(catItems, [item.id, item.aegis, item.defId, item.itemId, item.name]);
      if (catRec && (catRec.slot || catRec.kind)) {
        return {
          category: catRec.kind || (catRec.slot ? 'equip' : 'other'),
          slot: catRec.slot || '',
          inferredFromAegis: false,
          fromCatalog: true,
        };
      }
    }
    const explicitSlot = item.slot || item.equipSlot || item.slotType || item.equipType || item.wearSlot || item.part || item.position;
    if (explicitSlot) {
      const normExp = normalizeSlotName(explicitSlot);
      if (normExp) return { category: 'equip', slot: normExp, inferredFromAegis: false };
      if (/(accessory|acessorio|ring|anel)/i.test(String(explicitSlot))) {
        return { category: 'equip', slot: 'acc1', inferredFromAegis: false };
      }
    }
    const rawKind = String(item.kind || item.type || item.subType || item.category || '').trim().toLowerCase();
    if (/(card|carta)/.test(rawKind)) return { category: 'card', slot: '', inferredFromAegis: false };
    if (/(gem|gema|rune|runa|jewel|orb)/.test(rawKind)) return { category: 'gem', slot: '', inferredFromAegis: false };
    if (/(material|mat|consum|potion|pot|etc|usable|misc)/.test(rawKind)) return { category: 'material', slot: '', inferredFromAegis: false };
    if (rawKind) {
      const normKind = normalizeSlotName(rawKind);
      if (normKind) return { category: 'equip', slot: normKind, inferredFromAegis: false };
      if (/(offhand|shield|escudo|buckler)/.test(rawKind)) return { category: 'equip', slot: 'leftHand', inferredFromAegis: false };
      if (/(weapon|arma)/.test(rawKind)) return { category: 'equip', slot: 'rightHand', inferredFromAegis: false };
      if (/(accessory|acessorio|ring|anel)/.test(rawKind)) return { category: 'equip', slot: 'acc1', inferredFromAegis: false };
    }

    const aegisId = `${typeof item.aegis === 'string' ? item.aegis : ''} ${item.defId || ''} ${item.name || ''}`.toLowerCase();
    if (aegisId.trim()) {
      if (/(_card\b|\bcard_|carta)/.test(aegisId)) return { category: 'card', slot: '', inferredFromAegis: true };
      if (/(\bgem_|_gem\b|\brune\b|\bjewel\b)/.test(aegisId)) return { category: 'gem', slot: '', inferredFromAegis: true };
      if (/(shield|buckler|guard|targe|grimoire|tome|offhand|escudo)/.test(aegisId)) return { category: 'equip', slot: 'leftHand', inferredFromAegis: true };
      if (/(sword|blade|bow|staff|rod|wand|mace|axe|spear|lance|katar|dagger|knife|knuckle|fist|whip|instrument|lute|guitar|ether_bag|bag_|gun|rifle|cannon|book|hammer|scythe|claw|katana)/.test(aegisId)) return { category: 'equip', slot: 'rightHand', inferredFromAegis: true };
      if (/(armor|plate|mail|robe|coat|tunic|suit|vest|mantle|brigandine|corset)/.test(aegisId)) return { category: 'equip', slot: 'armor', inferredFromAegis: true };
      if (/(manteau|cloak|cape|muffler|wing|shawl|garment|capa)/.test(aegisId)) return { category: 'equip', slot: 'garment', inferredFromAegis: true };
      if (/(boots|shoes|greaves|sandals|slippers|sabatons|botas)/.test(aegisId)) return { category: 'equip', slot: 'shoes', inferredFromAegis: true };
      if (/(glasses|sunglasses|mask|visor|monocle|ears|eyepatch|headmid|_mid)/.test(aegisId)) return { category: 'equip', slot: 'headMid', inferredFromAegis: true };
      if (/(scarf|pipe|cigar|mouth|balloon|headlow|_low|rose_mouth)/.test(aegisId)) return { category: 'equip', slot: 'headLow', inferredFromAegis: true };
      if (/(helm|hat|crown|cap|tiara|circlet|beret|diadem|ribbon|bandana|hood_top|headtop|coroa|elmo)/.test(aegisId)) return { category: 'equip', slot: 'headTop', inferredFromAegis: true };
      if (/(ring|earring|brooch|glove|pendant|necklace|rosary|clip|belt|charm|signet|emblem|medallion|bracer|\bacc\b|anel|colar)/.test(aegisId)) return { category: 'equip', slot: 'acc1', inferredFromAegis: true };
    }
    return { category: rawKind === 'equip' ? 'equip' : 'other', slot: '', inferredFromAegis: false };
  }

  function computeItemSig(item) {
    if (!item || typeof item !== 'object') return '';
    const ref = getItemRefine(item);
    const idf = item.identified === false ? '0' : '1';
    const mf = isItemMatFav(item) ? '1' : '0';
    const ae = isItemAegis(item) ? '1' : '0';
    const inf = inferItemSlotAndKind(item);
    const cardsLen = Array.isArray(item.cards) ? item.cards.filter(Boolean).length : 0;
    const gemsLen = Array.isArray(item.gems) ? item.gems.filter(Boolean).length : 0;
    return `${ref}|${idf}|${mf}|${ae}|${inf.category}:${inf.slot}|${cardsLen}|${gemsLen}`;
  }

  // Deterministic safety precedence:
  // 1) matFav === true OR active Bazar listing (hard veto)
  // 2) refine >= minRefineProtect OR aegis === true (protected)
  // 3) identified === false (quarantine)
  function classifyItemSafety(item, minRefineOverride, bazarUidSetOpt) {
    const minRefine = minRefineOverride !== undefined ? num(minRefineOverride, 7) : getMinRefineProtect();
    if (!item || typeof item !== 'object') {
      return { eligible: false, precedence: 99, vetoReason: 'missing' };
    }
    if (isItemMatFav(item)) {
      return { eligible: false, precedence: 1, vetoReason: 'matFav' };
    }
    if (isItemListedInBazar(item, bazarUidSetOpt)) {
      return { eligible: false, precedence: 1, vetoReason: 'bazarListed' };
    }
    if (getItemRefine(item) >= minRefine) {
      return { eligible: false, precedence: 2, vetoReason: 'minRefineProtect' };
    }
    if (isItemAegis(item)) {
      return { eligible: false, precedence: 2, vetoReason: 'aegis' };
    }
    if (isItemUnidentified(item)) {
      return { eligible: false, precedence: 3, vetoReason: 'unidentified' };
    }
    return { eligible: true, precedence: 0, vetoReason: '' };
  }

  function extractRawInventoryEntries(save) {
    const out = [];
    const seen = new Set();
    if (!save || typeof save !== 'object') return out;

    const pushFromCollection = (coll, fallbackTag, prefix) => {
      if (!coll) return;
      if (Array.isArray(coll)) {
        for (let i = 0; i < coll.length; i++) {
          const item = coll[i];
          if (!item || typeof item !== 'object') continue;
          const uid = String(item.uid !== undefined && item.uid !== null
            ? item.uid
            : (item.instanceId !== undefined && item.instanceId !== null
              ? item.instanceId
              : (item.id !== undefined && item.id !== null ? `${prefix}${item.id}_${i}` : `${prefix}${i}`)));
          if (!uid || seen.has(uid)) continue;
          seen.add(uid);
          const normItem = (fallbackTag && !item.type && !item.kind && !item.category)
            ? Object.assign({ type: fallbackTag }, item)
            : item;
          out.push({ uid, item: normItem });
        }
      } else if (isPlainObject(coll)) {
        const keys = Object.keys(coll);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const item = coll[k];
          if (!item || typeof item !== 'object') continue;
          const uid = String(item.uid !== undefined && item.uid !== null
            ? item.uid
            : (item.instanceId !== undefined && item.instanceId !== null ? item.instanceId : `${prefix}${k}`));
          if (!uid || seen.has(uid)) continue;
          seen.add(uid);
          const normItem = (fallbackTag && !item.type && !item.kind && !item.category)
            ? Object.assign({ type: fallbackTag }, item)
            : item;
          out.push({ uid, item: normItem });
        }
      }
    };

    const rawInv = save.inventory;
    if (Array.isArray(rawInv)) {
      pushFromCollection(rawInv, '', 'inv_');
    } else if (isPlainObject(rawInv)) {
      const subBuckets = ['items', 'equip', 'equipment', 'gear', 'bag', 'gems', 'cards'];
      let foundSub = false;
      for (let b = 0; b < subBuckets.length; b++) {
        const bk = subBuckets[b];
        if (rawInv[bk] && (Array.isArray(rawInv[bk]) || isPlainObject(rawInv[bk]))) {
          foundSub = true;
          const tag = bk === 'gems' ? 'gem' : (bk === 'cards' ? 'card' : '');
          pushFromCollection(rawInv[bk], tag, `inv_${bk}_`);
        }
      }
      if (!foundSub) {
        pushFromCollection(rawInv, '', 'inv_');
      }
    }

    if (out.length === 0) {
      pushFromCollection(save.bag, '', 'bag_');
      pushFromCollection(save.items, '', 'itm_');
      pushFromCollection(save.equipment, '', 'eq_');
    }
    return out;
  }

  function cancelInventorySweep() {
    if (INVENTORY_INDEX.idleHandle !== null) {
      try {
        if (INVENTORY_INDEX.idleIsRic && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(INVENTORY_INDEX.idleHandle);
        } else {
          clearTimeout(INVENTORY_INDEX.idleHandle);
        }
      } catch (_) { /* ignore */ }
      INVENTORY_INDEX.idleHandle = null;
      INVENTORY_INDEX.idleIsRic = false;
    }
  }

  function indexOneInventoryEntry(uid, item, saveOpt) {
    const sig = computeItemSig(item);
    const prev = INVENTORY_INDEX.map.get(uid);
    const matFav = isItemMatFav(item, saveOpt);
    if (prev && prev.sig === sig && prev.item === item && prev.matFav === matFav) return;
    const inf = inferItemSlotAndKind(item);
    INVENTORY_INDEX.map.set(uid, {
      uid,
      refine: getItemRefine(item),
      identified: item.identified !== false,
      aegis: isItemAegis(item),
      aegisId: typeof item.aegis === 'string' ? item.aegis : '',
      kind: inf.category,
      matFav,
      slot: inf.slot,
      sig,
      item,
    });
  }

  function finishInventorySweep() {
    INVENTORY_INDEX.map.forEach((_, uid) => {
      if (!INVENTORY_INDEX.seenUids.has(uid)) {
        INVENTORY_INDEX.map.delete(uid);
      }
    });
    INVENTORY_INDEX.sweeping = false;
    INVENTORY_INDEX.entries = [];
    INVENTORY_INDEX.cursor = 0;
    INVENTORY_INDEX.lastCompletedAt = Date.now();
  }

  function runInventoryChunk(deadline) {
    INVENTORY_INDEX.idleHandle = null;
    if (STATE.disposed || document.hidden === true || !INVENTORY_INDEX.sweeping) return;

    const start = Date.now();
    const budget = (deadline && typeof deadline.timeRemaining === 'function')
      ? Math.max(2, Math.min(INVENTORY_BUDGET_MS, deadline.timeRemaining()))
      : INVENTORY_BUDGET_MS;
    const end = Math.min(INVENTORY_INDEX.entries.length, INVENTORY_INDEX.cursor + INVENTORY_CHUNK_SIZE);

    while (INVENTORY_INDEX.cursor < end) {
      const entry = INVENTORY_INDEX.entries[INVENTORY_INDEX.cursor++];
      INVENTORY_INDEX.seenUids.add(entry.uid);
      indexOneInventoryEntry(entry.uid, entry.item);
      if ((INVENTORY_INDEX.cursor % 32 === 0) && (Date.now() - start) >= budget) break;
    }
    INVENTORY_INDEX.chunkCount++;

    if (INVENTORY_INDEX.cursor >= INVENTORY_INDEX.entries.length) {
      finishInventorySweep();
      scheduleRender();
    } else {
      scheduleNextInventoryChunk();
    }
  }

  function scheduleNextInventoryChunk() {
    if (STATE.disposed || document.hidden === true || !INVENTORY_INDEX.sweeping) return;
    cancelInventorySweep();
    if (typeof window.requestIdleCallback === 'function') {
      INVENTORY_INDEX.idleIsRic = true;
      INVENTORY_INDEX.idleHandle = window.requestIdleCallback(runInventoryChunk, { timeout: 120 });
    } else {
      INVENTORY_INDEX.idleIsRic = false;
      INVENTORY_INDEX.idleHandle = setTimeout(() => runInventoryChunk(null), 16);
    }
  }

  function scheduleInventoryIndexUpdate(save) {
    const scopeKey = `${getProfileId()}::${STATE.saveKey || 'none'}`;
    if (scopeKey !== INVENTORY_INDEX.scopeKey) {
      cancelInventorySweep();
      INVENTORY_INDEX.scopeKey = scopeKey;
      INVENTORY_INDEX.map.clear();
    }
    if (!save || typeof save !== 'object') {
      INVENTORY_INDEX.map.clear();
      INVENTORY_INDEX.totalItems = 0;
      INVENTORY_INDEX.sweeping = false;
      return;
    }
    cancelInventorySweep();
    INVENTORY_INDEX.entries = extractRawInventoryEntries(save);
    INVENTORY_INDEX.totalItems = INVENTORY_INDEX.entries.length;
    INVENTORY_INDEX.cursor = 0;
    INVENTORY_INDEX.seenUids = new Set();
    INVENTORY_INDEX.chunkCount = 0;
    INVENTORY_INDEX.sweeping = true;
    scheduleNextInventoryChunk();
  }

  function flushInventoryIndexSync(save) {
    const scopeKey = `${getProfileId()}::${STATE.saveKey || 'none'}`;
    if (scopeKey !== INVENTORY_INDEX.scopeKey) {
      INVENTORY_INDEX.scopeKey = scopeKey;
      INVENTORY_INDEX.map.clear();
    }
    cancelInventorySweep();
    const entries = extractRawInventoryEntries(save);
    const seen = new Set();
    for (let i = 0; i < entries.length; i++) {
      seen.add(entries[i].uid);
      indexOneInventoryEntry(entries[i].uid, entries[i].item, save);
    }
    INVENTORY_INDEX.map.forEach((_, uid) => {
      if (!seen.has(uid)) INVENTORY_INDEX.map.delete(uid);
    });
    INVENTORY_INDEX.totalItems = entries.length;
    INVENTORY_INDEX.chunkCount = entries.length > 0 ? Math.max(1, Math.ceil(entries.length / INVENTORY_CHUNK_SIZE)) : 0;
    INVENTORY_INDEX.entries = [];
    INVENTORY_INDEX.cursor = 0;
    INVENTORY_INDEX.sweeping = false;
    INVENTORY_INDEX.lastCompletedAt = Date.now();
    return INVENTORY_INDEX.map;
  }

  function summarizeInventoryGuards(save) {
    const map = INVENTORY_INDEX.map;
    const minRefine = getMinRefineProtect();
    const equippedUids = collectEquippedUids(save);
    let matFavCount = 0;
    let refineProtectedCount = 0;
    let aegisCount = 0;
    let quarantineCount = 0;

    map.forEach((meta) => {
      if (meta.matFav) matFavCount++;
      else if (meta.refine >= minRefine) refineProtectedCount++;
      else if (meta.aegis) aegisCount++;
      else if (!meta.identified) quarantineCount++;
    });

    return {
      total: map.size,
      equippedCount: equippedUids.size,
      matFavCount,
      refineProtectedCount,
      aegisCount,
      quarantineCount,
      sweeping: INVENTORY_INDEX.sweeping,
      chunksProcessed: INVENTORY_INDEX.chunkCount,
    };
  }

  function collectEquippedUids(save) {
    const equipped = new Set();
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    for (let h = 0; h < heroes.length; h++) {
      const eq = heroes[h] && heroes[h].equip;
      if (!isPlainObject(eq)) continue;
      const keys = Object.keys(eq);
      for (let i = 0; i < keys.length; i++) {
        const entry = eq[keys[i]];
        if (!entry) continue;
        if (typeof entry === 'string' || typeof entry === 'number') {
          equipped.add(String(entry));
        } else if (typeof entry === 'object' && entry.uid !== undefined && entry.uid !== null) {
          equipped.add(String(entry.uid));
        }
      }
    }
    return equipped;
  }

  // -------------------------------------- Deep Item / Hero Scoring & Confidence
  const KNOWN_STAT_KEYS = new Set([
    'atk', 'matk', 'def', 'mdef', 'hp', 'sp', 'crit', 'critdmg', 'aspd',
    'flee', 'hit', 'str', 'agi', 'vit', 'int', 'dex', 'luk',
    'zenybonus', 'zenypct', 'zeny', 'expbonus', 'exppct', 'exp',
    'dropbonus', 'droppct', 'drop', 'dmgred', 'cdr',
    // Real RagnaIdle v3 / Official Builder affix & gem keys
    'atk_pct', 'matk_pct', 'hp_pct', 'sp_pct',
    'dano_perto', 'dano_longe', 'dano_dot', 'chefe',
    'buff_pot', 'mdef_pierce', 'def_pierce', 'red_geral', 'dmg_red', 'cast',
    'dot_mastery', 'guard_mastery', 'combo_mastery', 'ele_mastery', 'summon_dmg',
  ]);

  function isKnownStatKey(rawKey) {
    const lk = String(rawKey || '').toLowerCase();
    if (!lk) return false;
    if (KNOWN_STAT_KEYS.has(lk)) return true;
    return /^(raca_|tam_|ele_|rc_|sz_)/.test(lk);
  }

  function getItemAwakening(item) {
    if (!item || typeof item !== 'object') return 0;
    const candidates = [item.awakening, item.awaken, item.stars, item.despertar, item.star];
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i] !== undefined && candidates[i] !== null && Number.isFinite(Number(candidates[i]))) {
        return Math.max(0, Math.min(10, Math.round(Number(candidates[i]))));
      }
    }
    return 0;
  }

  function getHeroId(hero, idx) {
    if (hero && hero.id !== undefined && hero.id !== null) return String(hero.id);
    if (hero && hero.uid !== undefined && hero.uid !== null) return String(hero.uid);
    return `slot_${idx}`;
  }

  function isHeroCreated(hero) {
    if (!hero || typeof hero !== 'object') return false;
    if (hero.created === false || hero.unlocked === false || hero.locked === true) return false;
    return true;
  }

  function detectHeroRole(hero) {
    if (!hero || typeof hero !== 'object') return 'dps';
    const explicitRole = String(hero.role || '').trim().toLowerCase();
    if (explicitRole === 'tank' || explicitRole === 'support' || explicitRole === 'dps') {
      return explicitRole;
    }
    const clsId = matchHeroClassId(hero);
    if (clsId) {
      const cls = RAGNAIDLE_CLASSES.find((c) => c.id === clsId);
      if (cls) return normalizeRole(cls.defaultRole);
    }
    const raw = `${hero.job || ''} ${hero.classId || ''} ${hero.className || ''} ${hero.name || ''}`.toLowerCase();
    if (/(priest|acolyte|sacerd|suport|support|healer|bishop|cleric|bard|dancer|minstrel|wanderer|sorcerer|sage|professor|soul reaper|espiritualista)/.test(raw)) return 'support';
    if (/(knight|crusad|palad|tank|guard|templ|royal|cavaleir|sura|shura|monk|champion)/.test(raw)) return 'tank';
    return 'dps';
  }

  function resolveEffectiveHeroRole(hero, idx) {
    const id = getHeroId(hero, idx);
    const locks = getRoleLocks();
    if (locks[id] && VALID_ROLES.indexOf(locks[id]) >= 0) return locks[id];
    return normalizeRole(detectHeroRole(hero));
  }

  function getItemDefId(item) {
    if (!item || typeof item !== 'object') return '';
    const aegisStr = typeof item.aegis === 'string' ? item.aegis.trim() : '';
    const vals = [item.defId, item.templateId, aegisStr, item.baseId, item.itemKey, item.key, item.code, item.itemId, item.name, item.id];
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] !== undefined && vals[i] !== null && String(vals[i]).trim() !== '') {
        return String(vals[i]).trim();
      }
    }
    return '';
  }

  function normalizeAffixesForBuilder(item) {
    if (!item || typeof item !== 'object') return [];
    const sources = [item.affixes, item.rolls, item.enchants, item.randomOptions, item.mods];
    const out = [];
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      if (!src) continue;
      if (Array.isArray(src)) {
        const flatPairs = [];
        for (let j = 0; j < src.length; j++) {
          const r = src[j];
          if (!r) continue;
          if (Array.isArray(r) && r.length >= 2 && Array.isArray(r[1])) {
            out.push(r);
          } else if (Array.isArray(r) && r.length >= 2 && typeof r[0] === 'string') {
            flatPairs.push([String(r[0]), num(r[1], 0)]);
          } else if (typeof r === 'object') {
            const rk = String(r.stat || r.key || r.attr || r.name || '').trim();
            const rv = num(r.value !== undefined ? r.value : (r.val !== undefined ? r.val : r.amount), NaN);
            if (rk && Number.isFinite(rv)) flatPairs.push([rk, rv]);
          }
        }
        if (flatPairs.length) out.push([String(item.rarity || 'epic'), flatPairs]);
      } else if (isPlainObject(src)) {
        const pairs = [];
        Object.keys(src).forEach((k) => {
          const v = Number(src[k]);
          if (Number.isFinite(v)) pairs.push([k, v]);
        });
        if (pairs.length) out.push([String(item.rarity || 'epic'), pairs]);
      }
      if (out.length) break;
    }
    return out;
  }

  function extractHeroHomunculus(hero, save) {
    const candidates = [
      hero && isPlainObject(hero.y) ? hero.y.h : null,
      hero && hero.homunculus,
      hero && hero.homun,
      save && save.homunculus,
    ];
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c) continue;
      if (Array.isArray(c) && c.length >= 1 && c[0]) {
        return { h: [String(c[0]), Math.max(1, num(c[1], 1))] };
      }
      if (isPlainObject(c)) {
        const name = c.id || c.type || c.name || c.defId || c.key;
        if (name) return { h: [String(name), Math.max(1, num(c.level || c.lv, 1))] };
      }
    }
    return null;
  }

  function extractHeroPet(hero) {
    const candidates = [hero && hero.q, hero && hero.pet, hero && hero.equippedPet, hero && hero.petId];
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c) continue;
      if (typeof c === 'string') return c.trim();
      if (isPlainObject(c)) {
        const id = c.defId || c.templateId || c.id || c.key || c.name;
        if (id) return String(id).trim();
      }
    }
    return '';
  }

  function extractHeroLoadoutCSP(hero) {
    const out = { c: [], s: [], p: [] };
    const lo = (hero && isPlainObject(hero.o)) ? hero.o : (hero && isPlainObject(hero.loadout) ? hero.loadout : null);
    if (!lo) return out;
    const readIds = (keys, target) => {
      for (let i = 0; i < keys.length; i++) {
        const arr = lo[keys[i]];
        if (!Array.isArray(arr)) continue;
        for (let j = 0; j < arr.length; j++) {
          const item = arr[j];
          const code = typeof item === 'string'
            ? item.trim()
            : (item && typeof item === 'object' ? String(item.id || item.code || item.skillId || '').trim() : '');
          if (code && target.indexOf(code) < 0) target.push(code);
        }
      }
    };
    readIds(['c', 'cores', 'combat', 'attack', 'active'], out.c);
    readIds(['s', 'support', 'buffs', 'utility'], out.s);
    readIds(['p', 'passive', 'passives'], out.p);
    return out;
  }

  function extractHeroSkillEntries(hero) {
    const map = new Map();
    if (!hero || typeof hero !== 'object') return [];
    const put = (code, lv) => {
      const clean = String(code || '').trim();
      if (!clean) return;
      const lvl = Math.max(1, Math.round(num(lv, 1)));
      const prev = map.get(clean);
      if (prev === undefined || lvl > prev) map.set(clean, lvl);
    };
    const readAny = (src) => {
      if (!src) return;
      if (Array.isArray(src)) {
        for (let i = 0; i < src.length; i++) {
          const x = src[i];
          if (typeof x === 'string') put(x, 1);
          else if (Array.isArray(x) && x.length >= 1) put(x[0], x[1] !== undefined ? x[1] : 1);
          else if (x && typeof x === 'object' && (x.id || x.code || x.skillId)) {
            put(x.id || x.code || x.skillId, x.level !== undefined ? x.level : (x.lv !== undefined ? x.lv : 1));
          }
        }
      } else if (isPlainObject(src)) {
        Object.keys(src).forEach((k) => {
          const v = src[k];
          if (typeof v === 'number' || (typeof v === 'string' && Number.isFinite(Number(v)))) {
            if (num(v, 0) > 0) put(k, v);
          } else if (v && typeof v === 'object') {
            const lv = v.level !== undefined ? v.level : (v.lv !== undefined ? v.lv : 1);
            if (num(lv, 1) > 0) put(k, lv);
          } else if (v === true) {
            put(k, 1);
          }
        });
      }
    };
    readAny(hero.k);
    readAny(hero.skills);
    readAny(hero.activeSkills);
    readAny(hero.skillLevels);
    readAny(hero.learnedSkills);
    if (isPlainObject(hero.loadout)) readAny(hero.loadout.levels);
    const csp = extractHeroLoadoutCSP(hero);
    csp.c.forEach((id) => { if (!map.has(id)) put(id, 1); });
    csp.s.forEach((id) => { if (!map.has(id)) put(id, 1); });
    csp.p.forEach((id) => { if (!map.has(id)) put(id, 1); });

    const entries = [];
    map.forEach((lv, id) => { entries.push([id, lv]); });
    return entries;
  }

  function parseAscensionBonus(hero, saveOpt) {
    const save = saveOpt || STATE.save || null;
    const w = BALANCE_CONFIG.ascensionWeights;
    const info = { total: 0, burst: 0, survival: 0, farm: 0, nodes: {}, unmapped: [] };

    const absorb = (rawAsc) => {
      if (!rawAsc) return;
      if (Array.isArray(rawAsc)) {
        for (let i = 0; i < rawAsc.length; i++) {
          const entry = rawAsc[i];
          if (Array.isArray(entry) && entry.length >= 2) {
            const k = String(entry[0] || '').trim().toLowerCase();
            const val = num(entry[1], 0);
            if (k && val > 0) info.nodes[k] = Math.max(num(info.nodes[k], 0), val);
          }
        }
      } else if (isPlainObject(rawAsc)) {
        Object.keys(rawAsc).forEach((rk) => {
          const k = String(rk || '').trim().toLowerCase();
          const val = num(rawAsc[rk], 0);
          if (k && val > 0) info.nodes[k] = Math.max(num(info.nodes[k], 0), val);
        });
      }
    };

    // Merge account-level ascension FIRST, then hero-level ascension (matching RagnaIdle v3 saves)
    if (save && typeof save === 'object') {
      absorb(save.ascension);
      absorb(save.ascensionNodes);
      absorb(save.accountAscension);
      absorb(save.x);
      if (isPlainObject(save.meta)) absorb(save.meta.ascension);
    }
    if (hero && typeof hero === 'object') {
      absorb(hero.ascension);
      absorb(hero.x);
    }

    Object.keys(info.nodes).forEach((lk) => {
      const val = info.nodes[lk];
      if (lk.startsWith('rc_')) {
        const b = val * num(w.rcPrefixBonus, 16);
        info.total += b; info.burst += b;
      } else if (lk.startsWith('sz_')) {
        const b = val * num(w.szPrefixBonus, 14);
        info.total += b; info.burst += b;
      } else if (lk === 'might' || lk === 'lethal' || lk === 'packlord' || lk === 'blight' || lk === 'slayer' || lk === 'attune') {
        const b = val * num(w[lk], 24);
        info.total += b; info.burst += b;
      } else if (lk === 'vigor' || lk === 'aegis' || lk === 'bulwark' || lk === 'warden' || lk === 'rampart' || lk === 'endure') {
        const b = val * num(w[lk], 22);
        info.total += b; info.survival += b;
      } else if (lk === 'greed' || lk === 'fortune') {
        const b = val * num(w[lk], 26);
        info.total += b; info.farm += b;
      } else {
        info.unmapped.push(`ascension.${lk}`);
      }
    });
    return info;
  }

  function parseLoadoutScale(hero) {
    const lo = hero && hero.loadout;
    if (!isPlainObject(lo)) return { combatMul: 1, magicBias: 0, skillMul: 1, unmapped: [] };
    const unmapped = [];
    let combatMul = 1;
    let magicBias = 0;
    let skillMul = 1;

    if (isPlainObject(lo.cores) || Array.isArray(lo.cores)) {
      const count = Array.isArray(lo.cores) ? lo.cores.length : Object.keys(lo.cores).length;
      combatMul += Math.min(0.35, count * 0.04);
    } else if (lo.cores !== undefined) {
      unmapped.push('loadout.cores');
    }

    if (typeof lo.branch === 'string') {
      const b = lo.branch.toLowerCase();
      if (/(magic|arc|spell|int|wiz|sage|healer)/.test(b)) magicBias = 0.35;
      else if (/(crit|atk|str|phys|blade|bow)/.test(b)) combatMul += 0.08;
      else if (/(def|vit|guard|tank)/.test(b)) combatMul += 0.04;
    }

    if (isPlainObject(lo.levels)) {
      const vals = Object.values(lo.levels);
      let sum = 0;
      for (let i = 0; i < vals.length; i++) sum += num(vals[i], 0);
      skillMul += Math.min(0.5, sum * 0.01);
    } else if (Array.isArray(lo.levels)) {
      let sum = 0;
      for (let i = 0; i < lo.levels.length; i++) sum += num(lo.levels[i], 0);
      skillMul += Math.min(0.5, sum * 0.01);
    }

    return { combatMul, magicBias, skillMul, unmapped };
  }

  function extractItemStatsAndConfidence(item) {
    const stats = {};
    const unmapped = [];
    if (!item || typeof item !== 'object') return { stats, cardsCount: 0, gemsCount: 0, unmapped };

    const sources = [item.stats, item.bonus, item.bonuses, item.attrs, item.attributes, item.enchants, item.mods, item.effects];
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      if (!isPlainObject(src)) continue;
      const keys = Object.keys(src);
      for (let j = 0; j < keys.length; j++) {
        const k = keys[j];
        const lk = k.toLowerCase();
        const v = Number(src[k]);
        if (!Number.isFinite(v)) {
          if (src[k] !== null && src[k] !== undefined && src[k] !== '') unmapped.push(`stat.${k}`);
          continue;
        }
        if (isKnownStatKey(lk)) {
          stats[lk] = (stats[lk] || 0) + v;
        } else {
          unmapped.push(`stat.${k}`);
        }
      }
    }

    const rollArrays = [item.affixes, item.rolls, item.randomOptions, item.options];
    for (let i = 0; i < rollArrays.length; i++) {
      const arr = rollArrays[i];
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const r = arr[j];
        if (!r) continue;
        // Support Builder v3 nested affix format: ["legendary", [["atk_pct", 8], ["buff_pot", 8]]]
        if (Array.isArray(r) && r.length >= 2 && Array.isArray(r[1])) {
          for (let m = 0; m < r[1].length; m++) {
            const pair = r[1][m];
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const pk = String(pair[0] || '').toLowerCase();
            const pv = Number(pair[1]);
            if (pk && Number.isFinite(pv)) {
              if (isKnownStatKey(pk)) stats[pk] = (stats[pk] || 0) + pv;
              else unmapped.push(`affix.${pk}`);
            }
          }
          continue;
        }
        if (typeof r !== 'object') continue;
        const rk = String(r.stat || r.key || r.attr || r.name || '').toLowerCase();
        const rv = Number(r.value !== undefined ? r.value : (r.val !== undefined ? r.val : r.amount));
        if (rk && Number.isFinite(rv)) {
          if (isKnownStatKey(rk)) stats[rk] = (stats[rk] || 0) + rv;
          else unmapped.push(`affix.${rk}`);
        }
      }
    }

    // Also pull top-level known stat numbers directly
    const topKeys = Object.keys(item);
    for (let i = 0; i < topKeys.length; i++) {
      const lk = topKeys[i].toLowerCase();
      if (isKnownStatKey(lk) && Number.isFinite(Number(item[topKeys[i]]))) {
        stats[lk] = (stats[lk] || 0) + Number(item[topKeys[i]]);
      }
    }

    let cardsCount = 0;
    if (Array.isArray(item.cards)) {
      for (let i = 0; i < item.cards.length; i++) {
        const c = item.cards[i];
        if (!c) continue;
        cardsCount++;
        if (typeof c === 'object' && !isPlainObject(c.stats) && !isPlainObject(c.bonus)) {
          unmapped.push(`cards[${i}]`);
        } else if (typeof c === 'object' && isPlainObject(c.stats)) {
          Object.keys(c.stats).forEach((ck) => {
            const clk = ck.toLowerCase();
            if (isKnownStatKey(clk)) stats[clk] = (stats[clk] || 0) + num(c.stats[ck], 0);
            else unmapped.push(`card.${ck}`);
          });
        }
      }
    } else if (item.cards !== undefined && item.cards !== null) {
      unmapped.push('item.cards');
    }

    let gemsCount = 0;
    if (Array.isArray(item.gems)) {
      for (let i = 0; i < item.gems.length; i++) {
        const g = item.gems[i];
        if (!g) continue;
        gemsCount++;
        if (typeof g === 'string') {
          const gk = g.trim().toLowerCase();
          if (gk) {
            if (isKnownStatKey(gk)) stats[gk] = (stats[gk] || 0) + 1;
            else unmapped.push(`gem.${gk}`);
          }
        } else if (typeof g === 'object' && isPlainObject(g.stats)) {
          Object.keys(g.stats).forEach((gk) => {
            const glk = gk.toLowerCase();
            if (isKnownStatKey(glk)) stats[glk] = (stats[glk] || 0) + num(g.stats[glk], 0);
            else unmapped.push(`gem.${gk}`);
          });
        } else if (typeof g === 'object') {
          unmapped.push(`gems[${i}]`);
        }
      }
    } else if (item.gems !== undefined && item.gems !== null) {
      unmapped.push('item.gems');
    }

    return { stats, cardsCount, gemsCount, unmapped };
  }

  function computeConfidence(unmappedList) {
    const uniq = Array.from(new Set(unmappedList || []));
    const count = uniq.length;
    if (count === 0) return { level: 'high', score: 0.96, unmappedFields: [] };
    if (count <= 2) return { level: 'medium', score: 0.72, unmappedFields: uniq.slice(0, 8) };
    return { level: 'low', score: Math.max(0.35, 0.65 - (count * 0.06)), unmappedFields: uniq.slice(0, 8) };
  }

  function getCalibrationFactor() {
    const samples = (PROFILE_CONFIG.calibration && Array.isArray(PROFILE_CONFIG.calibration.samples))
      ? PROFILE_CONFIG.calibration.samples
      : [];
    if (!samples.length) return 1.0;
    let ratioSum = 0;
    let count = 0;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (!s || !Number.isFinite(Number(s.ratio))) continue;
      ratioSum += num(s.ratio, 1);
      count++;
    }
    if (!count) return 1.0;
    const avg = ratioSum / count;
    return Math.max(0.65, Math.min(1.35, avg));
  }

  function recordCalibrationObservation(save) {
    const pending = STATE.pendingCalibration;
    if (!pending || !save) return;
    const meta = extractSaveMeta(save);
    if (meta.worldEpoch !== pending.worldEpoch || meta.currentMap !== pending.currentMap) {
      STATE.pendingCalibration = null;
      return;
    }
    if (meta.saveSeq === null || pending.saveSeq === null || meta.saveSeq <= pending.saveSeq) return;

    const currentEst = estimatePartyNetGainPerHour(save, null, false);
    const observedDelta = currentEst.netPerHour - pending.baselineNetPerHour;
    const expected = pending.expectedDelta;
    if (Math.abs(expected) >= 1) {
      const ratio = Math.max(0.4, Math.min(1.8, observedDelta / expected));
      const samples = ((PROFILE_CONFIG.calibration && PROFILE_CONFIG.calibration.samples) || []).slice();
      samples.push({
        ts: new Date().toISOString(),
        mode: getMode(),
        map: meta.currentMap || '',
        expectedDelta: Math.round(expected),
        observedDelta: Math.round(observedDelta),
        ratio: Number(ratio.toFixed(3)),
      });
      patchProfileConfig({ calibration: { samples: samples.slice(-CALIBRATION_MAX_SAMPLES) } });
    }
    STATE.pendingCalibration = null;
  }

  function resolveEquipEntry(hero, canonicalSlot, invMap) {
    if (!hero || typeof hero !== 'object' || !isPlainObject(hero.equip)) {
      return { nativeKey: canonicalSlot, uid: null, item: null };
    }
    const eq = hero.equip;
    const keys = Object.keys(eq);
    let nativeKey = null;
    for (let i = 0; i < keys.length; i++) {
      if (normalizeSlotName(keys[i]) === canonicalSlot) {
        nativeKey = keys[i];
        break;
      }
    }
    if (!nativeKey) nativeKey = canonicalSlot;
    const raw = eq[nativeKey];
    if (!raw) return { nativeKey, uid: null, item: null };
    if (typeof raw === 'string' || typeof raw === 'number') {
      const uid = String(raw);
      const indexed = invMap && invMap.get(uid);
      return { nativeKey, uid, item: indexed ? indexed.item : { uid, name: uid } };
    }
    if (typeof raw === 'object') {
      const uid = raw.uid !== undefined && raw.uid !== null ? String(raw.uid) : null;
      const indexed = (uid && invMap) ? invMap.get(uid) : null;
      return { nativeKey, uid, item: indexed ? indexed.item : raw };
    }
    return { nativeKey, uid: null, item: null };
  }

  function scoreItemForHero(hero, heroIdx, item, canonicalSlot, currentMap, saveOpt, modeOpt) {
    if (!item || typeof item !== 'object') {
      return { score: 0, zenyPct: 0, expPct: 0, dropPct: 0, unmapped: [] };
    }
    const eff = getEffectiveBalanceConfig();
    const role = resolveEffectiveHeroRole(hero, heroIdx);
    const rw = eff.roleWeights[role] || eff.roleWeights.dps;
    const presetCfg = eff.presets[getPreset()] || eff.presets.balanced;
    const slotW = num(eff.slotWeights && eff.slotWeights[canonicalSlot], 1.0);
    const loadout = parseLoadoutScale(hero);
    const asc = parseAscensionBonus(hero, saveOpt || STATE.save);
    const parsed = extractItemStatsAndConfidence(item);
    const st = Object.assign({}, parsed.stats);
    const catItems = STATE && STATE.normalizedCatalog && STATE.normalizedCatalog.itemsById;
    if (catItems) {
      const catRec = lookupCatalogRecord(catItems, [item.id, item.aegis, item.defId, item.itemId, item.name]);
      if (catRec && catRec.stats && typeof catRec.stats === 'object') {
        Object.keys(catRec.stats).forEach((ck) => {
          if (st[ck] === undefined) st[ck] = num(catRec.stats[ck], 0);
        });
      }
    }
    let gemRollQualityBonus = 0;
    const catGemRanges = STATE && STATE.normalizedCatalog && STATE.normalizedCatalog.gemRangesByStat;
    if (catGemRanges && Array.isArray(item.gems)) {
      for (let gi = 0; gi < item.gems.length; gi++) {
        const g = item.gems[gi];
        if (!g || typeof g !== 'object') continue;
        const gStats = isPlainObject(g.stats) ? g.stats : g;
        Object.keys(gStats).forEach((gk) => {
          const val = Number(gStats[gk]);
          if (!Number.isFinite(val) || val <= 0) return;
          const rng = lookupCatalogRecord(catGemRanges, [gk]);
          if (rng && rng.max > rng.min) {
            const pct = Math.max(0, Math.min(1, (val - rng.min) / (rng.max - rng.min)));
            gemRollQualityBonus += pct * 6;
          }
        });
      }
    }
    const ref = getItemRefine(item);
    const awaken = getItemAwakening(item);
    const awakenMul = 1 + awaken * num(BALANCE_CONFIG.archetypes && BALANCE_CONFIG.archetypes.awakeningPerStar, 0.08);

    let combat = 0;
    const atkW = num(rw.atk, 1) * (1 - loadout.magicBias * 0.4);
    const matkW = num(rw.matk, 0.5) * (1 + loadout.magicBias);
    combat += num(st.atk, 0) * atkW;
    combat += num(st.matk, 0) * matkW;
    combat += (num(st.atk_pct, 0) * atkW + num(st.matk_pct, 0) * matkW) * 18;
    combat += (num(st.dano_perto, 0) + num(st.dano_longe, 0) + num(st.dano_dot, 0) + num(st.chefe, 0)) * 22;
    combat += num(st.buff_pot, 0) * (role === 'support' ? 30 : 12);
    combat += (num(st.dot_mastery, 0) + num(st.combo_mastery, 0) + num(st.ele_mastery, 0) + num(st.summon_dmg, 0)) * 20;
    combat += (num(st.mdef_pierce, 0) + num(st.def_pierce, 0) + num(st.cast, 0) + num(st.cdr, 0)) * 10;
    combat += num(st.crit, 0) * num(rw.crit, 1);
    combat += num(st.critdmg, 0) * num(rw.critDmg, 1);
    combat += num(st.aspd, 0) * num(rw.aspd, 1);
    combat += num(st.hit, 0) * num(rw.hit, 0.5);
    combat += num(st.str, 0) * num(rw.str, 1);
    combat += num(st.agi, 0) * num(rw.agi, 1);
    combat += num(st.int, 0) * num(rw.int, 1);
    combat += num(st.dex, 0) * num(rw.dex, 1);
    combat += num(st.luk, 0) * num(rw.luk, 1);
    Object.keys(st).forEach((sk) => {
      if (/^(raca_|tam_|ele_)/.test(sk)) combat += num(st[sk], 0) * 14;
    });

    let survival = 0;
    survival += num(st.def, 0) * num(rw.def, 1);
    survival += num(st.mdef, 0) * num(rw.mdef, 1);
    survival += num(st.hp, 0) * num(rw.hp, 0.05);
    survival += num(st.hp_pct, 0) * (role === 'tank' ? 28 : 10);
    survival += (num(st.dmg_red, 0) + num(st.dmgred, 0) + num(st.red_geral, 0) + num(st.guard_mastery, 0)) * (role === 'tank' ? 24 : 8);
    survival += num(st.sp, 0) * num(rw.sp, 0.04);
    survival += num(st.sp_pct, 0) * 6;
    survival += num(st.flee, 0) * num(rw.flee, 0.6);
    survival += num(st.vit, 0) * num(rw.vit, 1);

    const refBonus = ref * num(rw.refinePerLevel, 4.8);
    const slotBonus = parsed.cardsCount * num(rw.cardValue, 20) + parsed.gemsCount * num(rw.gemValue, 14);
    const zenyPct = num(st.zenybonus || st.zenypct || st.zeny, 0);
    const expPct = num(st.expbonus || st.exppct || st.exp, 0);
    const dropPct = num(st.dropbonus || st.droppct || st.drop, 0);

    // Map-aware subtle scaling + Boss element/race/size profile matching (Freya vs. Morroc vs. Guild Boss)
    const mapStr = String(currentMap || '').toLowerCase();
    const mapSurvMul = /(torre|tower|abismo|abyss|pesadelo|nightmare|covil|lair)/.test(mapStr) ? 1.15 : 1.0;
    const bossProfile = getActiveContentBossProfile(modeOpt || getMode(), getTarget());
    if (bossProfile) {
      const rKeys = Array.isArray(bossProfile.raceKeys) ? bossProfile.raceKeys : [];
      const sKeys = Array.isArray(bossProfile.sizeKeys) ? bossProfile.sizeKeys : [];
      const wKeys = Array.isArray(bossProfile.weakKeys) ? bossProfile.weakKeys : [];
      const resKeys = Array.isArray(bossProfile.resistKeys) ? bossProfile.resistKeys : [];
      Object.keys(st).forEach((sk) => {
        const val = num(st[sk], 0);
        if (val <= 0) return;
        if (rKeys.indexOf(sk) >= 0) combat += val * 32;
        if (sKeys.indexOf(sk) >= 0) combat += val * 28;
        if (wKeys.indexOf(sk) >= 0) combat += val * 45;
        if (resKeys.indexOf(sk) >= 0) combat -= val * 18;
      });
      if (num(st.chefe, 0) > 0) combat += num(st.chefe, 0) * 24;
      if (bossProfile.race === 'demon' && num(asc.nodes.rc_demon, 0) > 0) combat += asc.nodes.rc_demon * 18;
      if (bossProfile.race === 'angel' && num(asc.nodes.rc_angel, 0) > 0) combat += asc.nodes.rc_angel * 18;
      if (bossProfile.size === 'large' && num(asc.nodes.sz_large, 0) > 0) combat += asc.nodes.sz_large * 14;
    }

    let score = ((combat * loadout.combatMul * loadout.skillMul * presetCfg.combatWeight)
      + (survival * presetCfg.survivalWeight * mapSurvMul)
      + refBonus
      + slotBonus
      + gemRollQualityBonus) * awakenMul
      + (zenyPct * (num(rw.zenyBonus, 100) / 100) * presetCfg.zenyWeight)
      + (expPct * (num(rw.expBonus, 80) / 100) * presetCfg.expWeight)
      + (dropPct * (num(rw.dropBonus, 100) / 100) * presetCfg.dropWeight);

    // Small ascension synergy reflection
    if (asc.burst > 0) score += (combat > survival ? 1 : 0.4) * Math.min(25, asc.burst * 0.12);
    if (asc.survival > 0) score += (survival > 0 ? 1 : 0.4) * Math.min(20, asc.survival * 0.10);

    if (score === 0) {
      const hasAegisOrKind = (typeof item.aegis === 'string' && item.aegis.trim() !== '') || (typeof item.kind === 'string' && item.kind.trim() !== '');
      score = (num(item.power || item.score || item.ilvl || item.itemLevel, 0) + num(item.rarity, 0) * 16 + refBonus + (hasAegisOrKind ? 10 : 0)) * presetCfg.combatWeight * awakenMul;
    }

    score *= slotW;
    const unmapped = parsed.unmapped.concat(loadout.unmapped, asc.unmapped);
    if (Object.keys(st).length === 0 && ((typeof item.aegis === 'string' && item.aegis.trim() !== '') || (typeof item.kind === 'string' && item.kind.trim() !== ''))) {
      unmapped.push('item.catalogStats');
    }
    if (hero && hero.skills !== undefined && hero.skills !== null && !Array.isArray(hero.skills) && !isPlainObject(hero.skills)) {
      unmapped.push('hero.skills');
    }

    return {
      score: Number.isFinite(score) ? Math.max(0, score) : 0,
      zenyPct,
      expPct,
      dropPct,
      unmapped,
    };
  }

  function scoreAccPairSynergy(item1, item2) {
    if (!item1 || !item2) return 0;
    const syn = BALANCE_CONFIG.pairSynergy;
    let bonus = 0;
    if (item1.setId && item2.setId && String(item1.setId) === String(item2.setId)) {
      bonus += num(syn.sameSetBonus, 32);
    }
    const s1 = extractItemStatsAndConfidence(item1).stats;
    const s2 = extractItemStatsAndConfidence(item2).stats;
    const hasAtk1 = num(s1.atk, 0) > 0 || num(s1.matk, 0) > 0;
    const hasDef2 = num(s2.def, 0) > 0 || num(s2.vit, 0) > 0;
    const hasAtk2 = num(s2.atk, 0) > 0 || num(s2.matk, 0) > 0;
    const hasDef1 = num(s1.def, 0) > 0 || num(s1.vit, 0) > 0;
    if ((hasAtk1 && hasDef2) || (hasAtk2 && hasDef1)) {
      bonus += num(syn.dualStatBonus, 14);
    }
    const totalCrit = num(s1.crit, 0) + num(s2.crit, 0);
    if (totalCrit > BALANCE_CONFIG.caps.crit) {
      bonus -= (totalCrit - BALANCE_CONFIG.caps.crit) * num(syn.overcapPenalty, 0.45);
    }
    return bonus;
  }

  function estimatePartyNetGainPerHour(save, overrides, applyCal, heroIndexFilter) {
    const eff = getEffectiveBalanceConfig();
    const presetCfg = eff.presets[getPreset()] || eff.presets.balanced;
    const covil = eff.modes.covil;
    const invMap = INVENTORY_INDEX.map;
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const currentMap = extractSaveMeta(save).currentMap;
    const ov = overrides || null;
    const idxFilter = heroIndexFilter instanceof Set
      ? heroIndexFilter
      : (Array.isArray(heroIndexFilter) ? new Set(heroIndexFilter) : null);

    let totalScore = 0;
    let zenyPct = 0;
    let expPct = 0;
    let dropPct = 0;

    for (let h = 0; h < heroes.length; h++) {
      if (idxFilter && !idxFilter.has(h)) continue;
      const hero = heroes[h];
      if (!isHeroCreated(hero)) continue;
      const accItems = [null, null];
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const ovKey = `${h}:${slot}`;
        const item = (ov && Object.prototype.hasOwnProperty.call(ov, ovKey))
          ? ov[ovKey]
          : resolveEquipEntry(hero, slot, invMap).item;
        if (slot === 'acc1') accItems[0] = item;
        if (slot === 'acc2') accItems[1] = item;
        if (!item) continue;
        const sc = scoreItemForHero(hero, h, item, slot, currentMap);
        totalScore += sc.score;
        zenyPct += sc.zenyPct;
        expPct += sc.expPct;
        dropPct += sc.dropPct;
      }
      totalScore += scoreAccPairSynergy(accItems[0], accItems[1]);
    }

    const calMul = applyCal === false ? 1.0 : getCalibrationFactor();
    const killsPerHour = Math.max(1, covil.baseKillsPerHour + totalScore * covil.scoreToKillsFactor);
    const grossZeny = killsPerHour * covil.zenyPerKill * (1 + zenyPct / 100) * presetCfg.zenyWeight;
    const grossExp = killsPerHour * covil.expValuePerKill * (1 + expPct / 100) * presetCfg.expWeight;
    const grossMat = killsPerHour * covil.materialValuePerKill * (1 + dropPct / 100) * presetCfg.dropWeight;
    const potionCost = (covil.potionCostPerHour + covil.afkCompraCostPerHour) * presetCfg.potionBias;
    const netPerHour = (grossZeny + grossExp + grossMat - potionCost) * calMul;

    return {
      preset: getPreset(),
      totalScore: Number.isFinite(totalScore) ? totalScore : 0,
      killsPerHour: Number.isFinite(killsPerHour) ? killsPerHour : 0,
      grossZeny: Number.isFinite(grossZeny) ? grossZeny : 0,
      grossExp: Number.isFinite(grossExp) ? grossExp : 0,
      grossMat: Number.isFinite(grossMat) ? grossMat : 0,
      costPerHour: Number.isFinite(potionCost) ? potionCost : 0,
      calibrationFactor: calMul,
      netPerHour: Number.isFinite(netPerHour) ? netPerHour : 0,
    };
  }

  function itemMatchesSlot(item, canonicalSlot) {
    if (!item || typeof item !== 'object') return false;
    const inf = inferItemSlotAndKind(item);
    if (inf.category === 'card' || inf.category === 'gem' || inf.category === 'material') return false;
    const norm = inf.slot;
    if (!norm) return false;
    if (norm === canonicalSlot) return true;
    if ((norm === 'acc1' || norm === 'acc2') && (canonicalSlot === 'acc1' || canonicalSlot === 'acc2')) return true;
    return false;
  }

  function formatItemLabel(item) {
    if (!item || typeof item !== 'object') return L('(vazio)', '(empty)');
    const ref = getItemRefine(item);
    const aegisStr = typeof item.aegis === 'string' ? item.aegis.trim() : '';
    const base = String(item.name || item.defName || item.defId || aegisStr || item.itemId || item.id || item.uid || 'item');
    return ref > 0 ? `+${ref} ${base}` : base;
  }

  function computeSwapCostZeny(fromItem, toItem) {
    if (toItem && Number.isFinite(Number(toItem.equipCost))) return Math.max(0, Number(toItem.equipCost));
    if (fromItem && Number.isFinite(Number(fromItem.unequipCost))) return Math.max(0, Number(fromItem.unequipCost));
    return 0;
  }

  // -------------------------------------- 10-Slot Optimizer + acc1/acc2 Pair Eval
  function resolveCurrentActiveParty(save, roster) {
    const created = (Array.isArray(roster) ? roster : []).filter((h) => h && h.created);
    if (!created.length) return [];
    const byId = new Map();
    const byIdx = new Map();
    created.forEach((h) => {
      byId.set(String(h.heroId), h);
      byIdx.set(h.heroIndex, h);
    });

    const selected = [];
    const seen = new Set();
    const addEntry = (entry) => {
      if (!entry || selected.length >= PARTY_SIZE || seen.has(entry.heroId)) return;
      seen.add(entry.heroId);
      selected.push(entry);
    };

    const partySources = [save && save.party, save && save.activeParty, save && save.team, save && save.activeTeam, save && save.formation];
    for (let s = 0; s < partySources.length; s++) {
      const src = partySources[s];
      if (!Array.isArray(src) || !src.length) continue;
      for (let i = 0; i < src.length; i++) {
        const ref = src[i];
        if (typeof ref === 'number' && byIdx.has(ref)) addEntry(byIdx.get(ref));
        else if (typeof ref === 'string' && byId.has(ref)) addEntry(byId.get(ref));
        else if (ref && typeof ref === 'object') {
          const id = ref.id !== undefined ? String(ref.id) : (ref.heroId !== undefined ? String(ref.heroId) : '');
          if (id && byId.has(id)) addEntry(byId.get(id));
        }
      }
      if (selected.length > 0) return selected;
    }

    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    for (let i = 0; i < created.length; i++) {
      const h = heroes[created[i].heroIndex];
      if (h && (h.inParty === true || h.active === true || h.selected === true)) {
        addEntry(created[i]);
      }
    }
    if (selected.length > 0) return selected;

    return created.slice(0, PARTY_SIZE);
  }

  function getCanonicalItemId(item) {
    if (!item || typeof item !== 'object') return '';
    return String(item.aegis || item.defId || item.itemId || item.baseId || item.name || '').trim();
  }

  function analyzeEquipOptimizations(save, opts) {
    const o = opts || {};
    const invMap = flushInventoryIndexSync(save);
    const eff = getEffectiveBalanceConfig();
    const minRefine = getMinRefineProtect();
    const hystPct = Math.max(0, num(eff.hysteresis && eff.hysteresis.minDeltaThreshold, 0.025)) * 100;
    const hystAbs = Math.max(0, num(eff.hysteresis && eff.hysteresis.minAbsNetGainPerHour, 250));
    const equippedUids = collectEquippedUids(save);
    const reservedUids = new Set();
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const currentMap = extractSaveMeta(save).currentMap;

    const activeMode = o.mode && BALANCE_CONFIG.modes[o.mode] ? o.mode : getMode();
    const targetIndexSet = Array.isArray(o.heroIndices) && o.heroIndices.length
      ? new Set(o.heroIndices)
      : (o.heroIndices instanceof Set && o.heroIndices.size ? o.heroIndices : null);

    const baseline = estimatePartyNetGainPerHour(save, null, true, targetIndexSet);
    const candidates = [];

    const allFree = [];
    const seenFreeUids = new Set();
    const seenHeroSlots = new Set();
    invMap.forEach((meta, uid) => {
      if (equippedUids.has(uid) || seenFreeUids.has(uid)) return;
      const safety = classifyItemSafety(meta.item, minRefine);
      if (!safety.eligible) return;
      seenFreeUids.add(uid);
      allFree.push(meta);
    });

    // Also include unlocked/eligible gear parked on benched (non-candidate) heroes (deduplicated by uid and hero:slot)
    if (targetIndexSet) {
      for (let bh = 0; bh < heroes.length; bh++) {
        if (targetIndexSet.has(bh)) continue;
        const bHero = heroes[bh];
        if (!bHero || !isPlainObject(bHero.equip)) continue;
        const bName = String(bHero.name || bHero.job || `Hero #${bh + 1}`);
        for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
          const slot = CANONICAL_EQUIP_SLOTS[s];
          const bCur = resolveEquipEntry(bHero, slot, invMap);
          if (!bCur.item || !bCur.uid) continue;
          const hsKey = `${bh}:${slot}`;
          if (seenFreeUids.has(bCur.uid) || seenHeroSlots.has(hsKey)) continue;
          if (!classifyItemSafety(bCur.item, minRefine).eligible) continue;
          seenFreeUids.add(bCur.uid);
          seenHeroSlots.add(hsKey);
          allFree.push({
            uid: bCur.uid,
            item: bCur.item,
            refine: getItemRefine(bCur.item),
            identified: bCur.item.identified !== false,
            aegis: isItemAegis(bCur.item),
            matFav: isItemMatFav(bCur.item, save),
            slot,
            fromHeroName: bName,
            fromHeroIndex: bh,
          });
        }
      }
    }

    // Pre-bucket eligible items by slot so 3,500+ item inventories evaluate in a few ms without freezing WebView2
    const freeBySlot = {
      rightHand: [], leftHand: [], armor: [], garment: [], shoes: [],
      headTop: [], headMid: [], headLow: [], acc1: [], acc2: [],
    };
    const quickItemRank = (meta) => (num(meta.refine, 0) * 12) + (getItemAwakening(meta.item) * 20) + (meta.item && isPlainObject(meta.item.stats) ? Object.keys(meta.item.stats).length * 8 : 0);
    for (let i = 0; i < allFree.length; i++) {
      const m = allFree[i];
      const inf = inferItemSlotAndKind(m.item);
      if (inf.category === 'card' || inf.category === 'gem' || inf.category === 'material') continue;
      if (inf.slot === 'acc1' || inf.slot === 'acc2') {
        freeBySlot.acc1.push(m);
        freeBySlot.acc2.push(m);
      } else if (inf.slot && freeBySlot[inf.slot]) {
        freeBySlot[inf.slot].push(m);
      }
    }
    Object.keys(freeBySlot).forEach((sk) => {
      freeBySlot[sk].sort((a, b) => quickItemRank(b) - quickItemRank(a));
      if (freeBySlot[sk].length > 128) freeBySlot[sk] = freeBySlot[sk].slice(0, 128);
    });

    for (let h = 0; h < heroes.length; h++) {
      if (targetIndexSet && !targetIndexSet.has(h)) continue;
      const hero = heroes[h];
      if (!isHeroCreated(hero)) continue;
      const heroId = getHeroId(hero, h);
      const heroName = String(hero.name || hero.job || `Hero #${h + 1}`);

      // 1) Standard 8 non-accessory slots
      const nonAccSlots = ['rightHand', 'leftHand', 'armor', 'garment', 'shoes', 'headTop', 'headMid', 'headLow'];
      for (let s = 0; s < nonAccSlots.length; s++) {
        const slot = nonAccSlots[s];
        const cur = resolveEquipEntry(hero, slot, invMap);
        if (cur.item) {
          const curSafety = classifyItemSafety(cur.item, minRefine);
          if (!curSafety.eligible) continue;
        }
        const curRes = cur.item
          ? scoreItemForHero(hero, h, cur.item, slot, currentMap, save, activeMode)
          : { score: 0, unmapped: [] };

        let best = null;
        const slotPool = freeBySlot[slot] || [];
        let checkedCompat = 0;
        for (let i = 0; i < slotPool.length && checkedCompat < 24; i++) {
          const meta = slotPool[i];
          if (reservedUids.has(meta.uid)) continue;
          if (!canHeroEquipItem(hero, meta.item, slot, invMap).ok) continue;
          checkedCompat++;
          const sc = scoreItemForHero(hero, h, meta.item, slot, currentMap, save, activeMode);
          if (sc.score <= curRes.score) continue;
          if (!best || sc.score > best.sc.score) best = { meta, sc };
        }
        if (!best) continue;

        const ov = {};
        ov[`${h}:${slot}`] = best.meta.item;
        const proj = estimatePartyNetGainPerHour(save, ov, true, targetIndexSet);
        const swapCost = computeSwapCostZeny(cur.item, best.meta.item);
        const deltaH = proj.netPerHour - baseline.netPerHour;
        const deltaPct = (deltaH / Math.max(1, Math.abs(baseline.netPerHour))) * 100;
        const isEmptyFill = !cur.item && best.sc.score > 0;
        if (!isEmptyFill && (deltaH < hystAbs || deltaPct < hystPct)) continue;

        const conf = computeConfidence(best.sc.unmapped.concat(curRes.unmapped));
        reservedUids.add(best.meta.uid);
        const fromSourcePrefix = best.meta.fromHeroName ? ` (${best.meta.fromHeroName})` : '';
        const toItemId = getCanonicalItemId(best.meta.item);
        const ownerHeroId = best.meta.fromHeroIndex !== undefined ? getHeroId(heroes[best.meta.fromHeroIndex], best.meta.fromHeroIndex) : '';
        candidates.push({
          id: `${h}:${slot}:${cur.uid || 'empty'}:${best.meta.uid}`,
          kind: 'single_slot',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: slot,
          nativeSlotKey: cur.nativeKey,
          fromUid: cur.uid || null,
          fromHeroName: best.meta.fromHeroName || '',
          fromLabel: formatItemLabel(cur.item),
          toUid: best.meta.uid,
          toItemId,
          transferSource: {
            kind: best.meta.fromHeroName ? 'hero' : 'inventory',
            ownerHeroId,
            ownerHeroName: best.meta.fromHeroName || '',
            slotKey: best.meta.slot || slot,
            uid: String(best.meta.uid || ''),
            itemId: toItemId,
            exclusive: true,
            validated: Boolean(best.meta.uid),
          },
          toLabel: `${formatItemLabel(best.meta.item)}${fromSourcePrefix}`,
          costZeny: swapCost,
          costSummary: swapCost > 0 ? `${fmtInt(swapCost)} zeny` : '0 zeny',
          currentNetGainPerHour: baseline.netPerHour,
          projectedNetGainPerHour: proj.netPerHour,
          netGainDeltaPerHour: Math.max(0, deltaH),
          netGainDeltaPct: Math.max(0.5, deltaPct),
          confidence: conf.level,
          confidenceScore: conf.score,
          unmappedFields: conf.unmappedFields,
          saveSeq: STATE.saveSeq,
          worldEpoch: STATE.worldEpoch,
          autoEquip: false,
        });
      }

      // 2) Pairwise evaluation for acc1 + acc2
      const cur1 = resolveEquipEntry(hero, 'acc1', invMap);
      const cur2 = resolveEquipEntry(hero, 'acc2', invMap);
      const lock1 = !!(cur1.item && !classifyItemSafety(cur1.item, minRefine).eligible);
      const lock2 = !!(cur2.item && !classifyItemSafety(cur2.item, minRefine).eligible);
      if (lock1 && lock2) continue;

      const curScore1 = cur1.item ? scoreItemForHero(hero, h, cur1.item, 'acc1', currentMap) : { score: 0, unmapped: [] };
      const curScore2 = cur2.item ? scoreItemForHero(hero, h, cur2.item, 'acc2', currentMap) : { score: 0, unmapped: [] };
      const curPairTotal = curScore1.score + curScore2.score + scoreAccPairSynergy(cur1.item, cur2.item);

      const topAccs = allFree
        .filter((m) => !reservedUids.has(m.uid) && (itemMatchesSlot(m.item, 'acc1') || itemMatchesSlot(m.item, 'acc2')) && canHeroEquipItem(hero, m.item, 'acc1', invMap).ok)
        .map((m) => ({ meta: m, sc: scoreItemForHero(hero, h, m.item, 'acc1', currentMap) }))
        .sort((a, b) => b.sc.score - a.sc.score)
        .slice(0, 8);

      const pool1 = lock1
        ? [{ uid: cur1.uid, item: cur1.item, sc: curScore1, isCur: true }]
        : (cur1.item ? [{ uid: cur1.uid, item: cur1.item, sc: curScore1, isCur: true }] : [])
            .concat(topAccs.map((x) => ({ uid: x.meta.uid, item: x.meta.item, sc: x.sc, fromHeroName: x.meta.fromHeroName || '', fromHeroIndex: x.meta.fromHeroIndex, fromSlot: x.meta.slot || 'acc1', isCur: false })));

      const pool2 = lock2
        ? [{ uid: cur2.uid, item: cur2.item, sc: curScore2, isCur: true }]
        : (cur2.item ? [{ uid: cur2.uid, item: cur2.item, sc: curScore2, isCur: true }] : [])
            .concat(topAccs.map((x) => ({ uid: x.meta.uid, item: x.meta.item, sc: x.sc, fromHeroName: x.meta.fromHeroName || '', fromHeroIndex: x.meta.fromHeroIndex, fromSlot: x.meta.slot || 'acc2', isCur: false })));

      let bestPair = null;
      for (let i = 0; i < pool1.length; i++) {
        for (let j = 0; j < pool2.length; j++) {
          const a1 = pool1[i];
          const a2 = pool2[j];
          if (a1.uid && a2.uid && a1.uid === a2.uid) continue;
          if (a1.uid === cur1.uid && a2.uid === cur2.uid) continue;
          const total = a1.sc.score + a2.sc.score + scoreAccPairSynergy(a1.item, a2.item);
          if (total <= curPairTotal) continue;
          if (!bestPair || total > bestPair.total) bestPair = { a1, a2, total };
        }
      }

      if (bestPair) {
        const ov = {};
        ov[`${h}:acc1`] = bestPair.a1.item;
        ov[`${h}:acc2`] = bestPair.a2.item;
        const proj = estimatePartyNetGainPerHour(save, ov, true, targetIndexSet);
        const deltaH = proj.netPerHour - baseline.netPerHour;
        const deltaPct = (deltaH / Math.max(1, Math.abs(baseline.netPerHour))) * 100;
        const isEmptyFill = (!cur1.item && !bestPair.a1.isCur) || (!cur2.item && !bestPair.a2.isCur);
        if (isEmptyFill || (deltaH >= hystAbs && deltaPct >= hystPct)) {
          const changed1 = !lock1 && bestPair.a1.uid !== cur1.uid;
          const changed2 = !lock2 && bestPair.a2.uid !== cur2.uid;
          if (changed1 && changed2) {
            reservedUids.add(bestPair.a1.uid);
            reservedUids.add(bestPair.a2.uid);
            const conf = computeConfidence(bestPair.a1.sc.unmapped.concat(bestPair.a2.sc.unmapped));
            const cost = computeSwapCostZeny(cur1.item, bestPair.a1.item) + computeSwapCostZeny(cur2.item, bestPair.a2.item);
            const toItemId1 = getCanonicalItemId(bestPair.a1.item);
            const toItemId2 = getCanonicalItemId(bestPair.a2.item);
            const owner1 = bestPair.a1.fromHeroIndex !== undefined ? getHeroId(heroes[bestPair.a1.fromHeroIndex], bestPair.a1.fromHeroIndex) : '';
            const owner2 = bestPair.a2.fromHeroIndex !== undefined ? getHeroId(heroes[bestPair.a2.fromHeroIndex], bestPair.a2.fromHeroIndex) : '';
            candidates.push({
              id: `${h}:acc1+acc2:${cur1.uid || 'empty'}+${cur2.uid || 'empty'}:${bestPair.a1.uid}+${bestPair.a2.uid}`,
              kind: 'acc_pair',
              heroIndex: h,
              heroId,
              heroName,
              slotKey: 'acc1+acc2',
              nativeSlotKey: 'acc1+acc2',
              fromUid: cur1.uid || null,
              fromUid2: cur2.uid || null,
              fromLabel: `${formatItemLabel(cur1.item)} / ${formatItemLabel(cur2.item)}`,
              toUid: bestPair.a1.uid,
              toUid2: bestPair.a2.uid,
              toItemId: toItemId1,
              toItemId2: toItemId2,
              transferSource: {
                kind: bestPair.a1.fromHeroName ? 'hero' : 'inventory',
                ownerHeroId: owner1,
                ownerHeroName: bestPair.a1.fromHeroName || '',
                slotKey: bestPair.a1.fromSlot || 'acc1',
                uid: String(bestPair.a1.uid || ''),
                itemId: toItemId1,
                exclusive: true,
                validated: Boolean(bestPair.a1.uid),
              },
              transferSource2: {
                kind: bestPair.a2.fromHeroName ? 'hero' : 'inventory',
                ownerHeroId: owner2,
                ownerHeroName: bestPair.a2.fromHeroName || '',
                slotKey: bestPair.a2.fromSlot || 'acc2',
                uid: String(bestPair.a2.uid || ''),
                itemId: toItemId2,
                exclusive: true,
                validated: Boolean(bestPair.a2.uid),
              },
              toLabel: `${formatItemLabel(bestPair.a1.item)}${bestPair.a1.fromHeroName ? ` (${bestPair.a1.fromHeroName})` : ''} / ${formatItemLabel(bestPair.a2.item)}${bestPair.a2.fromHeroName ? ` (${bestPair.a2.fromHeroName})` : ''}`,
              costZeny: cost,
              costSummary: cost > 0 ? `${fmtInt(cost)} zeny` : '0 zeny',
              currentNetGainPerHour: baseline.netPerHour,
              projectedNetGainPerHour: proj.netPerHour,
              netGainDeltaPerHour: Math.max(0, deltaH),
              netGainDeltaPct: Math.max(0.5, deltaPct),
              confidence: conf.level,
              confidenceScore: conf.score,
              unmappedFields: conf.unmappedFields,
              saveSeq: STATE.saveSeq,
              worldEpoch: STATE.worldEpoch,
              autoEquip: false,
            });
          } else {
            const slotKey = changed1 ? 'acc1' : 'acc2';
            const curE = changed1 ? cur1 : cur2;
            const nextE = changed1 ? bestPair.a1 : bestPair.a2;
            reservedUids.add(nextE.uid);
            const conf = computeConfidence(nextE.sc.unmapped);
            const cost = computeSwapCostZeny(curE.item, nextE.item);
            const toItemIdNext = getCanonicalItemId(nextE.item);
            const ownerNext = nextE.fromHeroIndex !== undefined ? getHeroId(heroes[nextE.fromHeroIndex], nextE.fromHeroIndex) : '';
            candidates.push({
              id: `${h}:${slotKey}:${curE.uid || 'empty'}:${nextE.uid}`,
              kind: 'single_slot',
              heroIndex: h,
              heroId,
              heroName,
              slotKey,
              nativeSlotKey: curE.nativeKey,
              fromUid: curE.uid || null,
              fromHeroName: nextE.fromHeroName || '',
              fromLabel: formatItemLabel(curE.item),
              toUid: nextE.uid,
              toItemId: toItemIdNext,
              transferSource: {
                kind: nextE.fromHeroName ? 'hero' : 'inventory',
                ownerHeroId: ownerNext,
                ownerHeroName: nextE.fromHeroName || '',
                slotKey: nextE.fromSlot || slotKey,
                uid: String(nextE.uid || ''),
                itemId: toItemIdNext,
                exclusive: true,
                validated: Boolean(nextE.uid),
              },
              toLabel: `${formatItemLabel(nextE.item)}${nextE.fromHeroName ? ` (${nextE.fromHeroName})` : ''}`,
              costZeny: cost,
              costSummary: cost > 0 ? `${fmtInt(cost)} zeny` : '0 zeny',
              currentNetGainPerHour: baseline.netPerHour,
              projectedNetGainPerHour: proj.netPerHour,
              netGainDeltaPerHour: Math.max(0, deltaH),
              netGainDeltaPct: Math.max(0.5, deltaPct),
              confidence: conf.level,
              confidenceScore: conf.score,
              unmappedFields: conf.unmappedFields,
              saveSeq: STATE.saveSeq,
              worldEpoch: STATE.worldEpoch,
              autoEquip: false,
            });
          }
        }
      }
    }

    candidates.sort((a, b) => b.netGainDeltaPerHour - a.netGainDeltaPerHour);
    return {
      baseline,
      inventorySummary: summarizeInventoryGuards(save),
      candidates,
      hysteresisPct: hystPct,
      hysteresisAbs: hystAbs,
      minRefineProtect: minRefine,
      analyzedAt: new Date().toISOString(),
    };
  }

  // ---------------------------- Quartet Simulator (partySize = 4, up to 16 heroes)
  const quartetCache = new Map();

  function collectHeroSkillCodes(hero) {
    const out = new Set();
    const entries = extractHeroSkillEntries(hero);
    for (let i = 0; i < entries.length; i++) {
      if (entries[i][0]) out.add(String(entries[i][0]).trim().toUpperCase());
    }
    return out;
  }

  function getHeroDistributedStats(hero) {
    const out = { str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0 };
    if (!hero || typeof hero !== 'object') return out;
    if (Array.isArray(hero.s) && hero.s.length >= 6) {
      out.str = num(hero.s[0], 0);
      out.agi = num(hero.s[1], 0);
      out.vit = num(hero.s[2], 0);
      out.int = num(hero.s[3], 0);
      out.dex = num(hero.s[4], 0);
      out.luk = num(hero.s[5], 0);
      return out;
    }
    // Wiki rule: ONLY distributed sheet stats count for archetype floor 40 (never equipment bonuses).
    const src = isPlainObject(hero.baseStats)
      ? hero.baseStats
      : (isPlainObject(hero.allocatedStats)
        ? hero.allocatedStats
        : (isPlainObject(hero.stats) ? hero.stats : {}));
    out.str = num(src.str !== undefined ? src.str : src.for, 0);
    out.agi = num(src.agi, 0);
    out.vit = num(src.vit, 0);
    out.int = num(src.int, 0);
    out.dex = num(src.dex !== undefined ? src.dex : src.des, 0);
    out.luk = num(src.luk !== undefined ? src.luk : src.sor, 0);
    return out;
  }

  // Official Wiki "Os Seis Arquetipos" evaluator (floor 40 / cap 130, highest active channel ONLY).
  function evaluateHeroArchetype(hero, idx, invMap, saveOpt) {
    const aCfg = BALANCE_CONFIG.archetypes;
    const floor = num(aCfg.floorStat, 40);
    const cap = num(aCfg.capStat, 130);
    const awkPerStar = num(aCfg.awakeningPerStar, 0.08);
    const clsId = matchHeroClassId(hero);
    const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
    const nativeId = clsObj ? clsObj.nativeArchetype : 'letalidade';

    const dist = getHeroDistributedStats(hero);
    const skillCodes = collectHeroSkillCodes(hero);
    const asc = parseAscensionBonus(hero, saveOpt);
    let hasPartyBuff = false;
    skillCodes.forEach((sk) => {
      if (isPartyBuffSkillCode(sk)) hasPartyBuff = true;
    });

    const leftHand = resolveEquipEntry(hero, 'leftHand', invMap);
    const hasLeftHand = !!(leftHand && leftHand.item);
    const hasHomun = !!extractHeroHomunculus(hero, saveOpt);
    let hasSummonSkill = false;
    let hasComboSkill = false;
    let hasEleSkill = false;
    skillCodes.forEach((sk) => {
      if (/(CALLHOMUN|SUMMONPLANT|HELLPLANT|PLANT|ROBOT|TURRET|MECHA)/.test(sk)) hasSummonSkill = true;
      if (/(COMBO|TORNADO|BANISHING|SEVERE|RAPID|FLASH|TRIPLE|CHAIN|STAR)/.test(sk)) hasComboSkill = true;
      if (/(STORM|METEOR|COMET|BOLT|VERMILION|FROST|FLAME|ELEM|MAGNUS|ADORAMUS|GENESIS)/.test(sk)) hasEleSkill = true;
    });

    const chFill = { alcateia: 0, harmonia: 0, regencia: 0, letalidade: 0, sentinela: 0, encadear: 0 };
    let totalBuffPotPct = 0;
    let totalCrit = num(hero && hero.stats && hero.stats.crit, 0);
    let hasEleAffix = false;
    let hasAspdCdr = false;

    for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
      const item = resolveEquipEntry(hero, CANONICAL_EQUIP_SLOTS[s], invMap).item;
      if (!item) continue;
      const parsed = extractItemStatsAndConfidence(item);
      const st = parsed.stats;
      const awkMul = 1 + getItemAwakening(item) * awkPerStar;
      totalBuffPotPct += num(st.buff_pot, 0) * awkMul;
      totalCrit += num(st.crit, 0);
      if (num(st.aspd, 0) > 0 || num(st.cdr, 0) > 0) hasAspdCdr = true;
      Object.keys(st).forEach((k) => { if (k.startsWith('ele_')) hasEleAffix = true; });

      chFill.alcateia += (num(st.dot_mastery, 0) * 18 + num(st.dano_dot, 0) * 6 + num(st.summon_dmg, 0) * 10) * awkMul;
      chFill.harmonia += (num(st.ele_mastery, 0) * 18 + num(st.matk_pct, 0) * 6) * awkMul;
      chFill.regencia += (num(st.buff_pot, 0) * 16 + num(st.cdr, 0) * 4) * awkMul;
      chFill.letalidade += (num(st.crit, 0) * 5 + num(st.critdmg, 0) * 4 + num(st.atk_pct, 0) * 4) * awkMul;
      chFill.sentinela += (num(st.guard_mastery, 0) * 18 + num(st.hp_pct, 0) * 8 + num(st.dmg_red, 0) * 8) * awkMul;
      chFill.encadear += (num(st.combo_mastery, 0) * 18 + num(st.aspd, 0) * 6 + num(st.dano_perto, 0) * 5 + num(st.dano_longe, 0) * 5) * awkMul;
    }

    const condMap = {
      alcateia: hasHomun || hasSummonSkill || chFill.alcateia > 0 || num(asc.nodes.packlord, 0) > 0,
      harmonia: hasEleSkill || hasEleAffix || num(asc.nodes.attune, 0) > 0 || (clsObj && clsObj.primaryStat === 'int' && nativeId === 'harmonia'),
      // Wiki rule: Regencia ONLY activates when at least 1 PARTY buff skill is equipped (self-buffs do NOT count).
      regencia: hasPartyBuff,
      letalidade: totalCrit > 0 || chFill.letalidade > 0 || num(asc.nodes.lethal, 0) > 0,
      // Wiki rule: Sentinela requires leftHand (shield/offhand) equipped.
      sentinela: hasLeftHand,
      encadear: hasComboSkill || hasAspdCdr || chFill.encadear > 0 || num(asc.nodes.slayer, 0) > 0,
    };

    const evaluated = [];
    Object.keys(aCfg.channels).forEach((id) => {
      const ch = aCfg.channels[id];
      let bestStatKey = ch.statKeys[0];
      let bestStatVal = num(dist[bestStatKey], 0);
      for (let i = 1; i < ch.statKeys.length; i++) {
        const sk = ch.statKeys[i];
        const sv = num(dist[sk], 0);
        if (sv > bestStatVal) { bestStatKey = sk; bestStatVal = sv; }
      }
      const floorMet = bestStatVal >= floor;
      const conditionMet = !!condMap[id];
      const active = conditionMet && floorMet;
      const statRatio = floorMet ? Math.min(1, (Math.min(cap, bestStatVal) - floor) / Math.max(1, cap - floor)) : 0;
      const gearRatio = Math.min(1, chFill[id] / 260);
      const fillRatio = active ? Math.min(1, statRatio * 0.35 + gearRatio * 0.65) : 0;
      // Non-linear accelerated curve matching Wiki ("a segunda peca rende mais que a primeira")
      const channelPct = active ? Math.round(ch.capPct * Math.pow(fillRatio, 1.35)) : 0;
      const ascBonusPct = num(asc.nodes[ch.ascNode], 0) * 6;
      const multiplier = 1 + (channelPct + ascBonusPct) / 100;

      evaluated.push({
        id,
        namePt: ch.pt,
        nameEn: ch.en,
        active,
        conditionMet,
        floorMet,
        statKey: bestStatKey,
        statVal: bestStatVal,
        capPct: ch.capPct,
        channelPct,
        multiplier,
        hasPartyBuff,
        buffPotPct: Math.round(totalBuffPotPct),
        nativeId,
      });
    });

    // Official Wiki rule: ONLY the single highest active archetype applies!
    // Apply native-class & role affinity so e.g. a DPS Genetic carrying a shield activates Alcateia,
    // and Support/party-buffer classes (Minstrel, AB, Soul Reaper) activate Regencia over account-wide lethal.
    const heroRole = resolveEffectiveHeroRole(hero, idx);
    const actives = evaluated.filter((x) => x.active).sort((a, b) => {
      const bonusA = (a.id === nativeId ? 1.35 : 1.0) * (heroRole === 'support' && a.id === 'regencia' ? 1.45 : 1.0);
      const bonusB = (b.id === nativeId ? 1.35 : 1.0) * (heroRole === 'support' && b.id === 'regencia' ? 1.45 : 1.0);
      return (b.multiplier * bonusB) - (a.multiplier * bonusA);
    });
    const chosen = actives[0] || evaluated.find((x) => x.id === nativeId) || evaluated[0];
    let hintPt = '';
    let hintEn = '';
    if (!chosen.active) {
      if (!chosen.floorMet) {
        hintPt = `Coloque >= ${floor} pts distribuidos em ${chosen.statKey.toUpperCase()} para destravar ${chosen.namePt}.`;
        hintEn = `Put >= ${floor} distributed pts in ${chosen.statKey.toUpperCase()} to unlock ${chosen.nameEn}.`;
      } else if (chosen.id === 'regencia') {
        hintPt = 'Equipe um buff de grupo (Party) para ativar Regencia.';
        hintEn = 'Equip a Party buff skill to activate Regency.';
      } else if (chosen.id === 'sentinela') {
        hintPt = 'Equipe um escudo/item na mao esquerda para ativar Sentinela.';
        hintEn = 'Equip an off-hand/shield to activate Sentinel.';
      } else {
        hintPt = `Cumpra a condicao de ${chosen.namePt} para ativar o multiplicador.`;
        hintEn = `Meet ${chosen.nameEn} condition to unlock its multiplier.`;
      }
    }

    return Object.assign({}, chosen, { hintPt, hintEn });
  }

  const OFFENSIVE_ARCHETYPES = new Set(['alcateia', 'harmonia', 'letalidade', 'encadear']);

  function evaluateSingleHeroForMode(hero, idx, mode, targetNum, invMap, currentMap, saveOpt) {
    const role = resolveEffectiveHeroRole(hero, idx);
    const created = isHeroCreated(hero);
    const classId = matchHeroClassId(hero);
    if (!created) {
      return {
        heroIndex: idx,
        heroId: getHeroId(hero, idx),
        name: String((hero && hero.name) || `Slot #${idx + 1}`),
        role,
        classId,
        created: false,
        eligibleForImmediateSwap: false,
        hasPartyBuff: false,
        buffPotPct: 0,
        archetype: null,
        power: 0,
        survival: 0,
        farm: 0,
        burst: 0,
        ehp: 0,
        hp: 0,
        def: 0,
        mdef: 0,
        vit: 0,
        redGeralPct: 0,
        dmgRedPct: 0,
        guardMastery: 0,
        eleResPct: 0,
        hasHealSkill: false,
        hasShield: false,
      };
    }

    const st = (hero && isPlainObject(hero.stats)) ? hero.stats : {};
    const dist = getHeroDistributedStats(hero);
    const asc = parseAscensionBonus(hero, saveOpt || STATE.save);
    const loadout = parseLoadoutScale(hero);
    const archetype = evaluateHeroArchetype(hero, idx, invMap, saveOpt || STATE.save);
    const archScale = archetype && archetype.active ? Math.sqrt(Math.max(1, archetype.multiplier)) : 1.0;
    const lvl = Math.max(1, num(hero.level || hero.baseLevel, 1));
    const awkPerStar = num(BALANCE_CONFIG.archetypes && BALANCE_CONFIG.archetypes.awakeningPerStar, 0.08);
    let gearScore = 0;
    let zenyPct = 0;
    let expPct = 0;
    let dropPct = 0;
    let gearHp = 0;
    let gearHpPct = 0;
    let gearDef = 0;
    let gearMdef = 0;
    let redGeralPct = 0;
    let dmgRedPct = 0;
    let guardMastery = 0;
    let eleResPct = 0;
    let hasShield = false;

    for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
      const slot = CANONICAL_EQUIP_SLOTS[s];
      const item = resolveEquipEntry(hero, slot, invMap).item;
      if (!item) continue;
      if (slot === 'leftHand') hasShield = true;
      const sc = scoreItemForHero(hero, idx, item, slot, currentMap, saveOpt || STATE.save, mode);
      gearScore += sc.score;
      zenyPct += sc.zenyPct;
      expPct += sc.expPct;
      dropPct += sc.dropPct;
      const parsed = extractItemStatsAndConfidence(item).stats;
      const awkMul = 1 + getItemAwakening(item) * awkPerStar;
      gearHp += num(parsed.hp, 0) * awkMul;
      gearHpPct += num(parsed.hp_pct, 0) * awkMul;
      gearDef += num(parsed.def, 0) * awkMul;
      gearMdef += num(parsed.mdef, 0) * awkMul;
      redGeralPct += num(parsed.red_geral, 0) * awkMul;
      dmgRedPct += (num(parsed.dmg_red, 0) + num(parsed.dmgred, 0)) * awkMul;
      guardMastery += num(parsed.guard_mastery, 0) * awkMul;
      Object.keys(parsed).forEach((pk) => {
        if (/^(res_|ele_res|elem_res)/.test(pk)) eleResPct += num(parsed[pk], 0) * awkMul;
      });
    }

    const skillCodes = collectHeroSkillCodes(hero);
    let hasHealSkill = false;
    skillCodes.forEach((sk) => {
      if (/(HEAL|SANCTUARY|EPICLESIS|GOSPEL|RECOVERY|COLUCEO|HIGHNESS|RENEWAL)/.test(sk)) hasHealSkill = true;
    });

    const vit = num(dist.vit, num(st.vit, 0));
    const totalHp = Math.max(500, (num(st.maxHp, 0) || num(st.hp, 0) || (900 + lvl * 35 + vit * 48)) + gearHp) * (1 + Math.min(250, gearHpPct) / 100);
    const totalDef = Math.max(0, num(st.def, 0) + gearDef + vit * 1.4);
    const totalMdef = Math.max(0, num(st.mdef, 0) + gearMdef + num(dist.int, num(st.int, 0)) * 0.9);
    const cappedDr = Math.min(0.75, (redGeralPct + dmgRedPct + guardMastery * 1.2 + eleResPct * 0.35 + (asc.survival * 0.04)) / 100);
    const sentinelaMul = (archetype && archetype.active && archetype.id === 'sentinela') ? Math.min(2.2, archScale * 0.85) : 1.0;
    const ehp = Math.round((totalHp * (1 + totalDef / 300 + totalMdef / 350) / Math.max(0.25, 1 - cappedDr)) * sentinelaMul);

    const baseAtk = num(st.atk, 0) + num(st.matk, 0) + lvl * 6;
    const baseDef = totalDef + totalMdef + totalHp * 0.04 + lvl * 4;
    // Archetypes by real domain function:
    // - Offensive archetypes (Alcateia, Harmonia, Letalidade, Encadear) boost burst/DPS.
    // - Sentinela scales ONLY EHP/survival (NEVER personal DPS).
    // - Regencia scales ONLY party buff amplification onto DPS carries (NEVER personal DPS).
    const isOffensiveArch = !!(archetype && archetype.active && OFFENSIVE_ARCHETYPES.has(archetype.id));
    const isSentinelaArch = !!(archetype && archetype.active && archetype.id === 'sentinela');
    const isRegenciaArch = !!(archetype && archetype.active && archetype.id === 'regencia');
    const offArchScale = isOffensiveArch ? archScale : 1.0;
    const regenciaBuffBonusPct = isRegenciaArch ? Math.min(40, Math.round(num(archetype.channelPct, 0) * 0.08)) : 0;

    const burst = (baseAtk * loadout.combatMul + gearScore * 0.8 + asc.burst) * (role === 'dps' ? 1.25 : 1.0) * offArchScale;
    const survival = (baseDef + gearScore * 0.35 + asc.survival + (role === 'tank' ? 180 : 0) + (role === 'support' ? 120 : 0) + redGeralPct * 8 + dmgRedPct * 8 + guardMastery * 10)
      * (isSentinelaArch ? archScale : 1.0);
    const farm = gearScore + zenyPct * 2.5 + expPct * 1.8 + dropPct * 2.2 + asc.farm;

    return {
      heroIndex: idx,
      heroId: getHeroId(hero, idx),
      name: String(hero.name || hero.job || `Hero #${idx + 1}`),
      role,
      classId,
      damageType: isHeroMagicOriented(hero, classId) ? 'magic' : 'physical',
      isArchBishop: classId === 'arch_bishop',
      level: lvl,
      created: true,
      eligibleForImmediateSwap: true,
      hasPartyBuff: !!(archetype && archetype.hasPartyBuff),
      buffPotPct: archetype ? num(archetype.buffPotPct, 0) : 0,
      regenciaBuffBonusPct,
      archetype,
      power: isWbLikeMode(mode) ? (role === 'support' ? burst + (archetype ? num(archetype.buffPotPct, 0) : 0) * 5 + regenciaBuffBonusPct * 10 : burst) : (mode === 'torre' ? survival * 0.6 + burst * 0.5 : farm),
      survival,
      farm,
      burst,
      ehp,
      hp: Math.round(totalHp),
      def: Math.round(totalDef),
      mdef: Math.round(totalMdef),
      vit: Math.round(vit),
      redGeralPct: Math.round(redGeralPct),
      dmgRedPct: Math.round(dmgRedPct),
      guardMastery: Math.round(guardMastery),
      eleResPct: Math.round(eleResPct),
      hasHealSkill,
      hasShield,
    };
  }

  function humanSlotLabel(slotKey) {
    const k = String(slotKey || '');
    const map = {
      rightHand: L('Arma', 'Weapon'),
      leftHand: L('Mao Esq. / Escudo', 'Off-hand / Shield'),
      armor: L('Armadura', 'Armor'),
      garment: L('Capa', 'Garment'),
      shoes: L('Botas', 'Shoes'),
      headTop: L('Elmo (Topo)', 'Head (Top)'),
      headMid: L('Cabeca (Meio)', 'Head (Mid)'),
      headLow: L('Cabeca (Baixo)', 'Head (Low)'),
      acc1: L('Acessorio 1', 'Accessory 1'),
      acc2: L('Acessorio 2', 'Accessory 2'),
      'acc1+acc2': L('Par de Acessorios', 'Accessory Pair'),
      party4: L('Formacao (4 herois)', 'Party (4 heroes)'),
      loadout: 'Skills',
      stats: L('Atributos', 'Stats'),
    };
    return map[k] || k;
  }

  function humanRoleLabel(role) {
    const r = normalizeRole(role);
    if (r === 'tank') return 'Tank';
    if (r === 'support') return L('Suporte', 'Support');
    return 'DPS';
  }

  function humanConfidenceLabel(level) {
    const lv = String(level || 'medium').toLowerCase();
    if (lv === 'high') return L('Alta', 'High');
    if (lv === 'low') return L('Parcial', 'Partial');
    return L('Estimada', 'Estimated');
  }

  function humanCategoryLabel(cat) {
    const map = {
      equip: L('Equipamentos', 'Equipment'),
      gems: L('Gemas', 'Gems'),
      cards: L('Cartas', 'Cards'),
      skills: 'Skills',
      stats: L('Atributos', 'Attributes'),
      characters: L('Troca de Time', 'Team Swap'),
    };
    return map[cat] || cat;
  }

  function classifyFormationStrategy(members) {
    const list = Array.isArray(members) ? members.filter(Boolean) : [];
    const dps = list.filter((h) => normalizeRole(h.role) === 'dps').length;
    const sup = list.filter((h) => normalizeRole(h.role) === 'support').length;
    const tank = list.filter((h) => normalizeRole(h.role) === 'tank').length;
    if (dps === 1 && sup >= 2 && tank === 0) {
      return {
        pt: `Hypercarry (1 DPS + ${sup} Suportes)`,
        en: `Hypercarry (1 DPS + ${sup} Supports)`,
      };
    }
    if (dps === 2 && sup === 2 && tank === 0) {
      return { pt: 'Duplo DPS + 2 Suportes', en: 'Dual DPS + 2 Supports' };
    }
    if (tank >= 1 && sup >= 1 && dps >= 1) {
      return {
        pt: `Equilibrado (${tank} Tank · ${sup} Sup · ${dps} DPS)`,
        en: `Balanced (${tank} Tank · ${sup} Sup · ${dps} DPS)`,
      };
    }
    const parts = [];
    if (dps > 0) parts.push(`${dps} DPS`);
    if (sup > 0) parts.push(`${sup} Sup`);
    if (tank > 0) parts.push(`${tank} Tank`);
    const label = parts.join(' · ') || '-';
    return { pt: label, en: label };
  }

  function buildHumanWhyReason(mode, beforeMembers, bestMembers, beforeEval, afterEval, survivalVerdict) {
    const bestList = Array.isArray(bestMembers) ? bestMembers.filter(Boolean) : [];
    const dpsList = bestList.filter((h) => normalizeRole(h.role) === 'dps');
    const supCount = bestList.filter((h) => normalizeRole(h.role) === 'support').length;
    const tankCount = bestList.filter((h) => normalizeRole(h.role) === 'tank').length;
    const beforeDps = isWbLikeMode(mode) ? beforeEval.teamWbDps : beforeEval.teamModeDps;
    const afterDps = isWbLikeMode(mode) ? afterEval.teamWbDps : afterEval.teamModeDps;
    const gainPct = beforeDps > 0 ? Math.round(((afterDps - beforeDps) / beforeDps) * 100) : 0;
    const buffPct = afterEval.formulaBreakdown ? num(afterEval.formulaBreakdown.supportBuffPct, 0) : 0;
    const sv = survivalVerdict || null;
    const unifiedWipe = sv ? Math.round(num(sv.wipeProbPct, 0)) : Math.round(num(afterEval.wipeRiskPct, 0));
    const unifiedSurvives = sv ? !!sv.survives : (unifiedWipe <= (mode === 'torre' ? 20 : (mode === 'abismo' ? 25 : 30)));
    const fb = !!(sv && sv.frontlineBreak);

    if (sv && !unifiedSurvives && isWbLikeMode(mode)) {
      const tankNote = tankCount >= 1 ? ' Tank preservado no gate de sobrevivencia.' : '';
      const tankNoteEn = tankCount >= 1 ? ' Tank preserved by survival gate.' : '';
      return {
        pt: `Risco de wipe (${unifiedWipe}%${fb ? ' · Quebra de linha de frente' : ''}) — priorizando sobrevivencia antes de DPS.${tankNote}`,
        en: `Wipe risk (${unifiedWipe}%${fb ? ' · Frontline break' : ''}) — prioritizing survival before DPS.${tankNoteEn}`,
      };
    }

    if (isWbLikeMode(mode)) {
      if (dpsList.length === 1 && supCount >= 2 && tankCount === 0) {
        const carryName = dpsList[0].name;
        if (gainPct > 0) {
          return {
            pt: `No WB, ${supCount} suportes empilham buffs (+${buffPct}%) no seu principal DPS (${carryName}) sem precisar de Tank — gerando +${gainPct}% mais dano total.`,
            en: `In WB, ${supCount} supports stack buffs (+${buffPct}%) onto your main DPS (${carryName}) without needing a Tank — delivering +${gainPct}% total damage.`,
          };
        }
        return {
          pt: `Seu time ja usa Hypercarry no WB: ${supCount} suportes concentrando buffs (+${buffPct}%) em ${carryName}.`,
          en: `Your party already runs WB Hypercarry: ${supCount} supports funneling buffs (+${buffPct}%) into ${carryName}.`,
        };
      }
      if (gainPct > 0) {
        return {
          pt: `Esta formacao aproveita melhor os buffs de suporte (+${buffPct}%) no Boss — gerando +${gainPct}% mais dano no WB.`,
          en: `This formation gets more value from support buffs (+${buffPct}%) on the Boss — yielding +${gainPct}% WB damage.`,
        };
      }
      return {
        pt: `Seu time atual ja esta no melhor equilibrio de buffs e dano disponivel para o WB.`,
        en: `Your current party is already the best available balance of buffs and damage for WB.`,
      };
    }

    if (mode === 'torre' || mode === 'abismo') {
      const mName = mode === 'torre' ? 'Torre' : 'Abismo';
      const mNameEn = mode === 'torre' ? 'Tower' : 'Abyss';
      const tankNote = tankCount >= 1 ? ' (Tank preservado)' : '';
      const tankNoteEn = tankCount >= 1 ? ' (Tank preserved)' : '';
      if (mode === 'abismo') {
        const amCfg = ABYSS_MAP_CATALOG[getAbyssMap()] || ABYSS_MAP_CATALOG.magma_3;
        const adiff = getAbyssDifficulty();
        const ruleTag = adiff === 'abismo'
          ? ` (regra "${amCfg.specialRuleNamePt}" ativa)`
          : ` (${adiff === 'pesadelo' ? 'Pesadelo' : 'Normal'}: regra "${amCfg.specialRuleNamePt}" inativa)`;
        const ruleTagEn = adiff === 'abismo'
          ? ` (rule "${amCfg.specialRuleNameEn}" active)`
          : ` (${adiff === 'pesadelo' ? 'Nightmare' : 'Normal'}: rule "${amCfg.specialRuleNameEn}" inactive)`;
        return {
          pt: `No ${amCfg.labelPt}${ruleTag}: ${unifiedSurvives ? `sobrevivencia OK (wipe ${unifiedWipe}%) com foco em DPS` : `risco de wipe (${unifiedWipe}%${fb ? ' · Quebra de linha de frente' : ''})${tankNote} — priorizando sobrevivencia`}. ${amCfg.recPt}`,
          en: `In ${amCfg.labelEn}${ruleTagEn}: ${unifiedSurvives ? `survival OK (wipe ${unifiedWipe}%) with DPS focus` : `wipe risk (${unifiedWipe}%${fb ? ' · Frontline break' : ''})${tankNoteEn} — prioritizing survival`}. ${amCfg.recEn}`,
        };
      }
      if (!unifiedSurvives) {
        return {
          pt: `Na ${mName}, risco de wipe (${unifiedWipe}%${fb ? ' · Quebra de linha de frente' : ''})${tankNote} — priorizando sobrevivencia antes de DPS.`,
          en: `In ${mNameEn}, wipe risk (${unifiedWipe}%${fb ? ' · Frontline break' : ''})${tankNoteEn} — prioritizing survival before DPS.`,
        };
      }
      if (tankCount >= 1 && supCount >= 1) {
        return {
          pt: `Na ${mName}, manter Tank + Suporte reduz o risco de wipe para ${unifiedWipe}% enquanto os buffs elevam o dano do grupo.`,
          en: `In ${mNameEn}, keeping Tank + Support lowers wipe risk to ${unifiedWipe}% while buffs boost party damage.`,
        };
      }
      return {
        pt: `Sobrevivencia OK na ${mName} (wipe ${unifiedWipe}%) com foco em DPS.`,
        en: `Survival OK in ${mNameEn} (wipe ${unifiedWipe}%) with DPS focus.`,
      };
    }

    if (sv && !unifiedSurvives) {
      return {
        pt: `No Covil, risco de wipe (${unifiedWipe}%${fb ? ' · Quebra de linha de frente' : ''})${tankCount >= 1 ? ' (Tank preservado)' : ''} — priorizando sobrevivencia antes de farm/DPS.`,
        en: `In Lair, wipe risk (${unifiedWipe}%${fb ? ' · Frontline break' : ''})${tankCount >= 1 ? ' (Tank preserved)' : ''} — prioritizing survival before farm/DPS.`,
      };
    }

    if (gainPct > 0) {
      return {
        pt: `No Covil, esta combinacao limpa mais rapido (+${gainPct}% DPS) com bom retorno de XP, Zeny e itens.`,
        en: `In Lair, this lineup clears faster (+${gainPct}% DPS) with strong XP, Zeny and drop returns.`,
      };
    }
    return {
      pt: `Seu time atual ja esta entre os melhores para farmar o Covil com os herois criados.`,
      en: `Your current party is already among the best Lair farming setups with your created heroes.`,
    };
  }

  function evaluateFormationMetrics(team, mode, targetNum, perHeroBonusPctMap, objective) {
    const list = Array.isArray(team) ? team.filter(Boolean) : [];
    const safeMode = BALANCE_CONFIG.modes[mode] ? mode : 'covil';
    const objMode = objective === 'survival_adaptive' ? 'survival_adaptive' : 'dps_first';
    const mCfg = BALANCE_CONFIG.modes[safeMode];
    const wbCfg = BALANCE_CONFIG.modes.wb;
    const targetCount = Math.max(1, Math.min(50, Math.round(num(targetNum, 1))));
    const bonusMap = isPlainObject(perHeroBonusPctMap) ? perHeroBonusPctMap : {};

    const tankCount = list.filter((h) => normalizeRole(h.role) === 'tank').length;
    const supportCount = list.filter((h) => normalizeRole(h.role) === 'support').length;
    const dpsCount = list.filter((h) => normalizeRole(h.role) === 'dps').length;
    const hasTank = tankCount > 0;
    const hasSupport = supportCount > 0;

    // Dedicated supports carry full 1.0 buff-stack weight (+ Regencia amplification).
    // Hybrid non-support party-buffers (e.g., Tank with PA_GOSPEL) carry fractional weight (<= 0.35).
    const hybridW = Math.min(0.35, Math.max(0, num(wbCfg.hybridTankBuffWeight, 0.35)));
    const dedicatedSupports = list.filter((h) => normalizeRole(h.role) === 'support');
    const hybridBuffers = list.filter((h) => normalizeRole(h.role) !== 'support' && h.hasPartyBuff === true);
    const rawSupportWeight = dedicatedSupports.length * 1.0 + hybridBuffers.length * hybridW;
    const effectiveSupportWeight = Math.min(3, rawSupportWeight);
    const uniqueSupportClasses = new Set(dedicatedSupports.map((h) => h.classId || h.heroId)).size;
    const totalBuffPotPct =
      dedicatedSupports.reduce((acc, h) => acc + Math.max(0, num(h.buffPotPct, 0)) + Math.max(0, num(h.regenciaBuffBonusPct, 0)), 0)
      + hybridBuffers.reduce((acc, h) => acc + Math.max(0, num(h.buffPotPct, 0)) * hybridW, 0);
    const buffPotMul = 1 + Math.min(0.45, totalBuffPotPct / 200);

    // WB Hypercarry model: linearly interpolate fractional support weight along [1.00, 1.55, 2.35, 3.55]
    const supStackArr = Array.isArray(wbCfg.supportStackOnDps) ? wbCfg.supportStackOnDps : [1.00, 1.55, 2.35, 3.55];
    const wLo = Math.floor(effectiveSupportWeight);
    const wHi = Math.min(supStackArr.length - 1, Math.ceil(effectiveSupportWeight));
    const wFrac = effectiveSupportWeight - wLo;
    const wbSupportStack = (supStackArr[wLo] || 1.0) + ((supStackArr[wHi] || supStackArr[wLo] || 1.0) - (supStackArr[wLo] || 1.0)) * wFrac;
    const wbUniqueSupMul = 1 + Math.max(0, uniqueSupportClasses - 1) * num(wbCfg.uniqueSupportBonus, 0.10) + (hybridBuffers.length > 0 ? 0.03 : 0);
    const wbFunnelMul = (dpsCount === 1 && dedicatedSupports.length >= 2 && tankCount === 0)
      ? num(wbCfg.hypercarryFunnelBonus, 1.18)
      : ((dpsCount === 1 && effectiveSupportWeight >= 2 && tankCount > 0) ? 1.06 : 1.0);
    const dpsShareArr = Array.isArray(wbCfg.dpsShareFactors) ? wbCfg.dpsShareFactors : [0.00, 1.00, 0.78, 0.64, 0.56];
    const wbDpsShareMul = dpsShareArr[Math.min(dpsShareArr.length - 1, dpsCount)] || 0.56;
    const wbCarryTotalMul = wbSupportStack * wbUniqueSupMul * wbFunnelMul * buffPotMul * wbDpsShareMul;
    const wbSupportBuffPct = Math.round((wbSupportStack * wbUniqueSupMul * wbFunnelMul * buffPotMul - 1) * 100);
    const wbModeBonusMul = (wbCfg.burstWeight + wbCfg.sustainedWeight * 0.85) * (isWbLikeMode(safeMode) ? (1 + Math.max(0, targetCount - 1) * (safeMode === 'wb_morroc' ? 0.22 : 0.16)) : 1.0);
    const wbSupPersonal = num(wbCfg.supportPersonalDpsFactor, 0.55);
    const wbTankPersonal = num(wbCfg.tankPersonalDpsFactor, 0.40);

    // Zero artificial Tank DPS bias in dps_first across ALL modes (wb_freya, wb_morroc, guild_boss, torre, covil, abismo).
    // Tank bonus applies ONLY in survival_adaptive mode.
    const tankMul = objMode === 'survival_adaptive' ? (hasTank ? 1.08 : 0.94) : 1.0;
    const dpsMul = dpsCount >= 1 ? 1.05 : 0.85;
    const modeSupportMul = safeMode === 'covil'
      ? (1 + effectiveSupportWeight * 0.18)
      : (1 + effectiveSupportWeight * 0.16);
    const synergyMul = isWbLikeMode(safeMode)
      ? (wbSupportStack * wbUniqueSupMul * wbFunnelMul * buffPotMul)
      : (tankMul * modeSupportMul * dpsMul);

    // Official Abismo special rules apply ONLY when safeMode === 'abismo' && difficulty === 'abismo'
    // (NEVER in 'normal' or 'pesadelo').
    const abyssMapId = getAbyssMap();
    const abyssDiff = getAbyssDifficulty();
    const abyssSpecialActive = safeMode === 'abismo' && abyssDiff === 'abismo';
    const abyssMapCfg = ABYSS_MAP_CATALOG[abyssMapId] || ABYSS_MAP_CATALOG.magma_3;
    const abyssDom = safeMode === 'abismo' ? scanAbyssDomVerdict() : { verdict: 'none' };

    let modeBonusMul = 1.0;
    const catalogTarget = resolveCatalogTargetProfile(safeMode, targetCount);
    let harmonicWeightUsed = 0;
    let avgTargetMit = 1.0;
    if (isWbLikeMode(safeMode)) {
      modeBonusMul = wbModeBonusMul;
    } else if (safeMode === 'torre') {
      modeBonusMul = mCfg.clearSpeedWeight * (1 + Math.min(10, Math.max(0, targetCount - 1)) * 0.12);
    } else if (safeMode === 'abismo') {
      const depthPenalty = Math.max(0.55, 1 - Math.max(0, targetCount - 1) * mCfg.depthPenaltyPerLevel);
      const diffScale = abyssDiff === 'normal' ? 1.08 : (abyssDiff === 'pesadelo' ? 0.96 : 0.88);
      modeBonusMul = mCfg.sustainedDpsWeight * depthPenalty * diffScale * (1 + Math.min(10, Math.max(0, targetCount - 1)) * 0.10);
    } else {
      modeBonusMul = 1 + Math.min(10, Math.max(0, targetCount - 1)) * 0.15;
    }

    let sumSurv = 0;
    let sumFarm = 0;
    let teamEhp = 0;
    let teamModeDps = 0;
    let teamWbDps = 0;
    const heroBreakdown = [];

    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const role = normalizeRole(h.role);
      const bonusPct = Math.min(60, Math.max(0, num(bonusMap[h.heroId], 0)));
      let baseHeroDps = Math.max(0, num(h.burst, 0)) * (1 + bonusPct / 100);
      if (catalogTarget) {
        const tMit = h.damageType === 'magic' ? catalogTarget.mdefMitigation : catalogTarget.defMitigation;
        baseHeroDps *= tMit;
        avgTargetMit = i === 0 ? tMit : ((avgTargetMit * i + tMit) / (i + 1));
      }
      if (abyssSpecialActive) {
        const isMagic = h.damageType === 'magic';
        if (abyssMapId === 'rudus_3') {
          // Nevoa: swallows physical/crit hits; magic always hits
          baseHeroDps *= isMagic ? 1.25 : 0.45;
        } else if (abyssMapId === 'verus_3') {
          // Couraca Arcana: shielded against magic; asks for physical damage
          baseHeroDps *= isMagic ? 0.45 : 1.25;
        }
      }

      let effectiveWbDps = 0;
      if (role === 'dps') {
        effectiveWbDps = Math.round(baseHeroDps * wbCarryTotalMul * wbModeBonusMul);
      } else if (role === 'support') {
        effectiveWbDps = Math.round(baseHeroDps * wbSupPersonal * wbModeBonusMul);
      } else {
        effectiveWbDps = Math.round(baseHeroDps * wbTankPersonal * wbModeBonusMul);
      }

      const effectiveModeDps = isWbLikeMode(safeMode)
        ? effectiveWbDps
        : Math.round(baseHeroDps * synergyMul * modeBonusMul);

      teamModeDps += effectiveModeDps;
      teamWbDps += effectiveWbDps;
      sumSurv += num(h.survival, 0) * (1 + bonusPct / 200);
      teamEhp += Math.max(0, num(h.ehp, 0));
      sumFarm += num(h.farm, 0) * (1 + bonusPct / 100);
      heroBreakdown.push({
        heroId: h.heroId,
        name: h.name,
        role,
        bonusPct,
        effectiveModeDps,
        effectiveWbDps,
        supportBuffPct: role === 'support' ? wbSupportBuffPct : 0,
      });
    }

    let score = teamModeDps;
    let wipeRiskPct = 0;
    let metricLabel = `DPS est.: ${fmtInt(teamModeDps)}`;
    let threat = 0;
    let netPerHour = 0;

    if (safeMode === 'torre') {
      if (catalogTarget && catalogTarget.areaTarget && catalogTarget.bossTarget && teamModeDps > 0) {
        const areaHpFactor = Math.max(0.4, Math.min(2.5, catalogTarget.areaTarget.hp / Math.max(1, catalogTarget.bossTarget.hp)));
        const areaDps = teamModeDps * (1 + Math.min(0.35, (1 / areaHpFactor) * 0.08));
        const bossDps = teamModeDps * Math.max(0.55, Math.min(1.0, avgTargetMit));
        teamModeDps = Math.round((2 * areaDps * bossDps) / Math.max(1, areaDps + bossDps));
        harmonicWeightUsed = catalogTarget.harmonicWeight;
      }
      const catThreatScale = catalogTarget && catalogTarget.hp
        ? Math.max(0.75, Math.min(2.5, Math.log10(Math.max(10, catalogTarget.hp)) / 5.0))
        : 1.0;
      threat = (mCfg.baseFloorThreat + targetCount * mCfg.threatPerFloor) * catThreatScale;
      const survMargin = (sumSurv * (hasTank ? 1.25 : 0.88) * (hasSupport ? 1.22 : 0.90)) / Math.max(1, threat);
      wipeRiskPct = Math.max(0, Math.min(99, (1.35 - survMargin) * 65));
      // DPS-first: rank by effective DPS/s first; survival_adaptive blends mitigation + wipe penalty
      score = objMode === 'survival_adaptive'
        ? (survMargin * 260 * mCfg.survivalWeight) + teamModeDps - (wipeRiskPct * 8 * mCfg.wipePenaltyWeight)
        : teamModeDps;
      metricLabel = `${fmtInt(teamModeDps)} DPS/s · Wipe: ${wipeRiskPct.toFixed(0)}%`;
    } else if (safeMode === 'abismo') {
      const shortPartyMul = (abyssDiff === 'abismo' && list.length > 0 && list.length < PARTY_SIZE) ? 1.35 : 1.0;
      const diffThreatMul = abyssDiff === 'normal' ? 0.55 : (abyssDiff === 'pesadelo' ? 0.85 : 1.0);
      threat = (mCfg.baseDepthThreat + targetCount * mCfg.threatPerDepth) * diffThreatMul * shortPartyMul;
      const mitMargin = (sumSurv * (hasTank ? 1.30 : 0.85) * (hasSupport ? 1.25 : 0.88)) / Math.max(1, threat);
      wipeRiskPct = Math.max(0, Math.min(99, (1.45 - mitMargin) * 68));
      if (abyssSpecialActive) {
        const hasAbOrHeal = list.some((m) => normalizeRole(m.role) === 'support' || m.isArchBishop === true || m.hasHealSkill === true);
        if (abyssMapId === 'magma_3' && !hasAbOrHeal) {
          wipeRiskPct = Math.max(wipeRiskPct, 45);
        }
        if (abyssMapId === 'varmundt_1' && !hasTank) {
          wipeRiskPct = Math.max(wipeRiskPct, 45);
        }
      }
      if (abyssDom.verdict === 'failing_paying_normal' && abyssDiff !== 'normal') {
        wipeRiskPct = Math.max(wipeRiskPct, 65);
      }
      score = objMode === 'survival_adaptive'
        ? (mitMargin * 280 * mCfg.mitigationWeight) + teamModeDps - (wipeRiskPct * 9 * mCfg.wipePenaltyWeight)
        : teamModeDps;
      metricLabel = `${fmtInt(teamModeDps)} DPS/s · Wipe: ${wipeRiskPct.toFixed(0)}%`;
    } else if (isWbLikeMode(safeMode)) {
      score = teamModeDps;
      metricLabel = `DPS est.: ${fmtInt(teamModeDps)}`;
    } else {
      const covil = BALANCE_CONFIG.modes.covil;
      const presetCfg = (getEffectiveBalanceConfig().presets[getPreset()] || BALANCE_CONFIG.presets.balanced);
      const gross = (covil.baseKillsPerHour + sumFarm * covil.scoreToKillsFactor) * (covil.zenyPerKill + covil.expValuePerKill + covil.materialValuePerKill) * presetCfg.zenyWeight * (1 + Math.min(8, Math.max(0, targetCount - 1)) * 0.08);
      const upkeep = (covil.potionCostPerHour + covil.afkCompraCostPerHour) * presetCfg.potionBias;
      netPerHour = (gross - upkeep) * getCalibrationFactor();
      score = objMode === 'dps_first' ? (teamModeDps + Math.max(0, netPerHour) * 0.0001) : netPerHour;
      metricLabel = `${fmtInt(teamModeDps)} DPS/s · ${fmtInt(netPerHour)}/h`;
    }

    const strategy = classifyFormationStrategy(list);

    return {
      mode: safeMode,
      objective: objMode,
      targetCount,
      score,
      wipeRiskPct,
      teamEhp: Math.round(teamEhp),
      metricLabel,
      threat,
      netPerHour,
      teamModeDps,
      teamWbDps,
      strategy,
      heroBreakdown,
      formulaBreakdown: {
        hasTank,
        hasSupport,
        tankCount,
        supportCount,
        uniqueSupportClasses,
        dpsCount,
        tankMul: safeMode === 'wb' ? 1.0 : tankMul,
        dpsMul: safeMode === 'wb' ? wbDpsShareMul : dpsMul,
        supportMul: safeMode === 'wb' ? (wbSupportStack * wbUniqueSupMul * wbFunnelMul * buffPotMul) : modeSupportMul,
        supportBuffPct: wbSupportBuffPct,
        buffPotPct: Math.round(totalBuffPotPct),
        synergyMul,
        modeBonusMul,
        wbSynergyMul: wbSupportStack * wbUniqueSupMul * wbFunnelMul * buffPotMul,
        wbModeBonusMul,
        targetCount,
        abyssMapId: safeMode === 'abismo' ? abyssMapId : null,
        abyssDifficulty: safeMode === 'abismo' ? abyssDiff : null,
        abyssSpecialActive,
        abyssRuleTag: abyssSpecialActive ? abyssMapCfg.specialRuleNamePt : null,
        catalogTargetUsed: !!catalogTarget,
        catalogTargetId: catalogTarget ? catalogTarget.id : null,
        targetDefMitigation: Number(avgTargetMit.toFixed(3)),
        harmonicWeightUsed,
        strategyPt: strategy.pt,
        strategyEn: strategy.en,
      },
    };
  }

  function scoreQuartet(team, mode, targetNum) {
    return evaluateFormationMetrics(team, mode, targetNum, null);
  }

  function matchHeroClassId(hero) {
    if (!hero || typeof hero !== 'object') return '';
    // Check official Builder v3 key (Base|Branch|Tier) FIRST, then job + classBranch
    const rawKey = String(hero.classKey || hero.c || hero.builderKey || '').trim().toLowerCase();
    if (rawKey) {
      for (let i = 0; i < RAGNAIDLE_CLASSES.length; i++) {
        if (RAGNAIDLE_CLASSES[i].builderKey.toLowerCase() === rawKey) return RAGNAIDLE_CLASSES[i].id;
      }
    }
    if (hero.job && hero.classBranch) {
      const prefix = `${String(hero.job).trim().toLowerCase()}|${String(hero.classBranch).trim().toLowerCase()}|`;
      for (let i = 0; i < RAGNAIDLE_CLASSES.length; i++) {
        if (RAGNAIDLE_CLASSES[i].builderKey.toLowerCase().startsWith(prefix)) return RAGNAIDLE_CLASSES[i].id;
      }
    }
    const raw = `${hero.classId || ''} ${hero.className || ''} ${hero.job || ''} ${hero.name || ''}`.toLowerCase();
    for (let i = 0; i < RAGNAIDLE_CLASSES.length; i++) {
      const cls = RAGNAIDLE_CLASSES[i];
      if (raw.includes(cls.id)) return cls.id;
      if (raw.includes(cls.builderKey.toLowerCase())) return cls.id;
      for (let j = 0; j < cls.aliases.length; j++) {
        if (raw.includes(cls.aliases[j])) return cls.id;
      }
    }
    return '';
  }

  function computeMilestoneGap(bestQuartet, mode, targetNum) {
    if (!bestQuartet || !bestQuartet.members || !bestQuartet.members.length) {
      return {
        nextTarget: String(targetNum),
        ready: false,
        gapTextPt: 'Crie ou ative ate 4 herois para iniciar a simulacao.',
        gapTextEn: 'Create or activate up to 4 heroes to start simulating.',
      };
    }
    const nextNum = targetNum + 1;
    if (mode === 'torre') {
      const nextEval = scoreQuartet(bestQuartet.members, 'torre', nextNum);
      const ready = nextEval.wipeRiskPct <= 20;
      return {
        nextTarget: `${L('Andar', 'Floor')} ${nextNum}`,
        ready,
        gapTextPt: ready
          ? `Pronto para o andar ${nextNum} (risco de wipe ${nextEval.wipeRiskPct.toFixed(0)}%).`
          : `Falta mitigacao/DPS para andar ${nextNum}: reduza wipe de ${nextEval.wipeRiskPct.toFixed(0)}% para <= 20%.`,
        gapTextEn: ready
          ? `Ready for floor ${nextNum} (wipe risk ${nextEval.wipeRiskPct.toFixed(0)}%).`
          : `Need mitigation/DPS for floor ${nextNum}: lower wipe risk from ${nextEval.wipeRiskPct.toFixed(0)}% to <= 20%.`,
      };
    }
    if (mode === 'abismo') {
      const nextEval = scoreQuartet(bestQuartet.members, 'abismo', nextNum);
      const ready = nextEval.wipeRiskPct <= 25;
      return {
        nextTarget: `${L('Camada', 'Depth')} ${nextNum}`,
        ready,
        gapTextPt: ready
          ? `Pronto para camada ${nextNum} do Abismo (wipe ${nextEval.wipeRiskPct.toFixed(0)}%).`
          : `Falta resistencia/sustained DPS para camada ${nextNum}: wipe atual ${nextEval.wipeRiskPct.toFixed(0)}% (meta <= 25%).`,
        gapTextEn: ready
          ? `Ready for Abyss depth ${nextNum} (wipe ${nextEval.wipeRiskPct.toFixed(0)}%).`
          : `Need mitigation/sustained DPS for depth ${nextNum}: wipe ${nextEval.wipeRiskPct.toFixed(0)}% (target <= 25%).`,
      };
    }
    if (isWbLikeMode(mode)) {
      const modeLbl = (BALANCE_CONFIG.modes[mode] && (getLang() === 'en' ? BALANCE_CONFIG.modes[mode].labelEn : BALANCE_CONFIG.modes[mode].labelPt)) || 'WB';
      const nextTierScore = Math.max(1000, targetNum * 1200);
      const diff = nextTierScore - bestQuartet.score;
      const ready = diff <= 0;
      return {
        nextTarget: `Tier ${nextNum}`,
        ready,
        gapTextPt: ready
          ? `Meta de dano em ${modeLbl} atingida (+${fmtInt(-diff)} acima do tier ${targetNum}).`
          : `Faltam ~${fmtInt(diff)} de DPS/burst estimado para o marco ${modeLbl} tier ${targetNum}.`,
        gapTextEn: ready
          ? `${modeLbl} damage milestone reached (+${fmtInt(-diff)} above tier ${targetNum}).`
          : `Need ~${fmtInt(diff)} more est. burst/DPS for ${modeLbl} tier ${targetNum}.`,
      };
    }
    if (mode === 'covil') {
      const targetNet = Math.max(5000, targetNum * 8000);
      const diff = targetNet - bestQuartet.score;
      const ready = diff <= 0;
      return {
        nextTarget: `${fmtInt(targetNet)}/h`,
        ready,
        gapTextPt: ready
          ? `Covil acima da meta liquida (${fmtInt(bestQuartet.score)}/h >= ${fmtInt(targetNet)}/h).`
          : `Faltam ~${fmtInt(diff)}/h de ganho liquido para atingir a meta do Covil.`,
        gapTextEn: ready
          ? `Lair above net target (${fmtInt(bestQuartet.score)}/h >= ${fmtInt(targetNet)}/h).`
          : `Need ~${fmtInt(diff)}/h more net gain to hit Lair target.`,
      };
    }
    return {
      nextTarget: `${L('Alvo', 'Target')} ${nextNum}`,
      ready: false,
      gapTextPt: 'Selecione um modo para calcular o marco.',
      gapTextEn: 'Select a mode to compute the milestone.',
    };
  }

  function buildImprovementSuggestions(save, bestQuartet, mode) {
    const out = [];
    const members = (bestQuartet && bestQuartet.members) || [];
    const hasTank = members.some((m) => m.role === 'tank');
    const hasSupport = members.some((m) => m.role === 'support');
    const equipCands = STATE.lastPlan && Array.isArray(STATE.lastPlan.candidates) ? STATE.lastPlan.candidates.length : 0;

    if (equipCands > 0) {
      out.push({ category: 'equip', pt: `${equipCands} upgrade(s) de equipamento disponivel(is) nos 10 slots (use Otimizar).`, en: `${equipCands} free gear upgrade(s) available across 10 slots (use Optimize).` });
    } else {
      out.push({ category: 'equip', pt: 'Revise slots vazios ou par acc1/acc2 livre acima do limiar de histerese.', en: 'Check empty slots or free acc1/acc2 pair above hysteresis threshold.' });
    }
    if (!hasTank && (mode === 'torre' || mode === 'abismo')) {
      out.push({ category: 'stats', pt: 'Priorize VIT/DEF/MDEF ou trave um Tank em papeis manuais para reduzir wipe.', en: 'Prioritize VIT/DEF/MDEF or lock a Tank in manual role overrides to lower wipe risk.' });
    } else {
      out.push({ category: 'stats', pt: 'Distribua atributos alinhados ao papel (STR/DEX DPS, INT/VIT Suporte, VIT Tank).', en: 'Align stats to role (STR/DEX DPS, INT/VIT Support, VIT Tank).' });
    }
    if (!hasSupport && (mode === 'torre' || mode === 'abismo' || isWbLikeMode(mode))) {
      out.push({ category: 'skills', pt: 'Inclua Suporte (Arcebispo/Feiticeiro/Trovador) e eleve levels/cores do loadout.', en: 'Include Support (Arch Bishop/Sorcerer/Minstrel) and level loadout cores.' });
    } else {
      out.push({ category: 'skills', pt: 'Ajuste branch e levels de skills no loadout para o conteudo selecionado.', en: 'Tune loadout branch and skill levels for the selected content mode.' });
    }
    if (isWbLikeMode(mode)) {
      out.push({ category: 'ascension', pt: 'Foque ascension ofensiva: lethal, slayer, rc_* e sz_*.', en: 'Focus offensive ascension: lethal, slayer, rc_*, and sz_*.' });
    } else if (mode === 'covil') {
      out.push({ category: 'ascension', pt: 'Foque ascension de farm: greed e fortune (respeitando matFav).', en: 'Focus farm ascension: greed and fortune (respecting matFav).' });
    } else {
      out.push({ category: 'ascension', pt: 'Foque ascension defensiva: bulwark e endure para segurar o andar/camada.', en: 'Focus defensive ascension: bulwark and endure to hold floor/depth.' });
    }
    out.push({
      category: 'refine',
      pt: `Considere refino seguro ate +${getMinRefineProtect() - 1} nos slots principais (protegendo +${getMinRefineProtect()}+ e matFav).`,
      en: `Consider safe refining up to +${Math.max(0, getMinRefineProtect() - 1)} on main slots (protecting +${getMinRefineProtect()}+ and matFav).`,
    });
    return out;
  }

  function evaluateSurvivalGateContext(save, mode, targetNum, roster, currentParty) {
    const safeMode = BALANCE_CONFIG.modes[mode] ? mode : 'covil';
    const wipeThresh = safeMode === 'torre' ? 20 : (safeMode === 'abismo' ? 25 : 30);
    const recentFailures = getCombatTelemetry(safeMode).filter((e) => e && e.outcome !== 'clear');
    const hasLoggedFailure = recentFailures.length > 0;
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const anyDeadHero = heroes.some((h) => h && h.alive === false);
    const abyssState = safeMode === 'abismo'
      ? safeSection('abyssGateState', () => evaluateAbyssState(save, currentParty), null)
      : null;
    const abyssFailingDom = !!(abyssState && abyssState.liveVerdict === 'failing_paying_normal' && abyssState.difficulty !== 'normal');
    const abyssNeedsTank = !!(abyssState && abyssState.specialRuleActive && abyssState.mapId === 'varmundt_1');
    const probableCause = (hasLoggedFailure || abyssFailingDom || anyDeadHero)
      ? safeSection('gateDeathCause', () => classifyDeathCause(save, safeMode, targetNum, recentFailures, currentParty, INVENTORY_INDEX.map), null)
      : null;
    const frontlineBreak = Boolean((probableCause && probableCause.code === 'frontline_break') || abyssNeedsTank);

    let minTeamEhp = 0;
    if (safeMode === 'torre') {
      minTeamEhp = 45000 + targetNum * 4500;
    } else if (safeMode === 'abismo') {
      const diffScale = abyssState && abyssState.difficulty === 'normal'
        ? 0.60
        : (abyssState && abyssState.difficulty === 'pesadelo' ? 0.85 : 1.0);
      minTeamEhp = Math.round((65000 + targetNum * 6000) * diffScale);
    } else if (safeMode === 'covil') {
      minTeamEhp = 28000 + targetNum * 1800;
    }

    const eligibleTanks = (Array.isArray(roster) ? roster : []).filter((h) => h && h.created && normalizeRole(h.role) === 'tank');
    return {
      wipeThresh,
      hasLoggedFailure,
      failuresCount: recentFailures.length,
      anyDeadHero,
      abyssFailingDom,
      abyssNeedsTank,
      probableCause,
      frontlineBreak,
      minTeamEhp,
      hasEligibleTank: eligibleTanks.length > 0,
    };
  }

  function simulateQuartets(save, opts) {
    const o = opts || {};
    const mode = BALANCE_CONFIG.modes[o.mode] ? o.mode : getMode();
    const objective = o.objective === 'survival_adaptive' ? 'survival_adaptive' : 'dps_first';
    const target = String(o.target !== undefined ? o.target : getTarget());
    const targetNum = Math.max(1, num(target, 1));
    const whoGoes = o.whoGoesMode || getWhoGoesMode();
    const pickedIds = Array.isArray(o.pickedHeroIds) ? o.pickedHeroIds : getPickedHeroIds();
    const cacheKey = `${getProfileId()}|${STATE.saveSeq}|${STATE.worldEpoch}|${mode}|${target}|${getRoleLocksHash()}|${PARTY_SIZE}|${objective}|${getCombatTelemetrySig()}|${getLiveContentSig()}|${getAbyssMap()}|${getAbyssDifficulty()}|${getGuildBossOverride()}|${whoGoes}|${pickedIds.join(',')}`;

    if (!o.force && quartetCache.has(cacheKey)) {
      return quartetCache.get(cacheKey);
    }

    const invMap = INVENTORY_INDEX.map;
    const currentMap = extractSaveMeta(save).currentMap;
    const rawHeroes = Array.isArray(save && save.heroes) ? save.heroes.slice(0, MAX_ROSTER) : [];
    const roster = rawHeroes.map((h, i) => {
      const ev = evaluateSingleHeroForMode(h, i, mode, targetNum, invMap, currentMap, save);
      ev.classId = matchHeroClassId(h);
      return ev;
    });
    const matchedClassIds = new Set(roster.map((r) => r.classId).filter(Boolean));
    const uncreatedClasses = RAGNAIDLE_CLASSES
      .filter((c) => !matchedClassIds.has(c.id))
      .map((c) => ({
        classId: c.id,
        name: getLang() === 'en' ? c.en : c.pt,
        defaultRole: c.defaultRole,
        created: false,
        eligibleForImmediateSwap: false,
      }));

    const createdHeroes = roster.filter((h) => h.created);
    const activePartyForFilter = resolveCurrentActiveParty(save, roster);

    // Apply "Quem vai?" filter (current_party / pick_heroes / best_comp)
    let scopedCreated = createdHeroes;
    if (whoGoes === 'current_party' && activePartyForFilter.length > 0) {
      const curSet = new Set(activePartyForFilter.map((h) => h.heroId));
      scopedCreated = createdHeroes.filter((h) => curSet.has(h.heroId));
    } else if (whoGoes === 'pick_heroes' && pickedIds.length > 0) {
      const pickSet = new Set(pickedIds);
      const pickedMatches = createdHeroes.filter((h) => pickSet.has(h.heroId));
      if (pickedMatches.length > 0) scopedCreated = pickedMatches;
    }

    // Strict 3-role pruning: keep top candidates per role bucket (tank, support, dps)
    const byRole = { tank: [], support: [], dps: [] };
    scopedCreated.forEach((h) => {
      const r = normalizeRole(h.role);
      h.role = r;
      byRole[r].push(h);
    });
    Object.keys(byRole).forEach((r) => byRole[r].sort((a, b) => b.power - a.power));

    const pruned = []
      .concat(byRole.tank.slice(0, 4))
      .concat(byRole.support.slice(0, 4))
      .concat(byRole.dps.slice(0, 6));
    const seenIds = new Set();
    const pool = pruned.filter((h) => {
      if (seenIds.has(h.heroId)) return false;
      seenIds.add(h.heroId);
      return true;
    }).slice(0, 12);

    const results = [];
    const needSize = Math.min(PARTY_SIZE, pool.length);
    const cur = [];
    function combine(start) {
      if (cur.length === needSize) {
        const evalRes = evaluateFormationMetrics(cur, mode, targetNum, null, objective);
        results.push({
          members: cur.slice(),
          score: evalRes.score,
          wipeRiskPct: evalRes.wipeRiskPct,
          teamEhp: evalRes.teamEhp,
          metricLabel: evalRes.metricLabel,
          teamModeDps: evalRes.teamModeDps,
          teamWbDps: evalRes.teamWbDps,
          formulaBreakdown: evalRes.formulaBreakdown,
          uncreatedSlots: Math.max(0, PARTY_SIZE - needSize),
        });
        return;
      }
      for (let i = start; i <= pool.length - (needSize - cur.length); i++) {
        cur.push(pool[i]);
        combine(i + 1);
        cur.pop();
      }
    }
    if (needSize > 0) combine(0);

    const currentParty = resolveCurrentActiveParty(save, roster);
    const currentEval = currentParty.length
      ? evaluateFormationMetrics(currentParty, mode, targetNum, null, objective)
      : { score: 0, wipeRiskPct: 0, teamEhp: 0, metricLabel: '-', teamModeDps: 0, teamWbDps: 0, heroBreakdown: [], formulaBreakdown: null };

    // Survival Hard-Gate BEFORE DPS-first ranking: preserve an eligible Tank on wipe risk / frontlineBreak / EHP gap.
    const gateCtx = evaluateSurvivalGateContext(save, mode, targetNum, roster, currentParty);
    const empiricalFloor = gateCtx.hasLoggedFailure ? Math.min(92, 42 + gateCtx.failuresCount * 10) : 0;
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      r.hasTank = r.members.some((m) => normalizeRole(m.role) === 'tank');
      r.ehpGap = gateCtx.minTeamEhp > 0 && r.teamEhp < gateCtx.minTeamEhp;
      if (gateCtx.hasLoggedFailure && !isWbLikeMode(mode)) {
        r.effectiveWipePct = r.hasTank
          ? Math.max(Math.round(r.wipeRiskPct), Math.round(empiricalFloor * 0.65))
          : Math.max(Math.round(r.wipeRiskPct), empiricalFloor);
      } else {
        r.effectiveWipePct = Math.round(r.wipeRiskPct);
      }
      r.passesSurvivalGate = (r.effectiveWipePct <= gateCtx.wipeThresh)
        && !r.ehpGap
        && !gateCtx.abyssFailingDom
        && (!gateCtx.frontlineBreak || r.hasTank)
        && (!(gateCtx.hasLoggedFailure && gateCtx.hasEligibleTank && !isWbLikeMode(mode)) || r.hasTank);
    }

    const dpsLeader = results.slice().sort((a, b) => b.score - a.score)[0] || null;
    const hardGateActive = !!(
      gateCtx.frontlineBreak
      || gateCtx.hasLoggedFailure
      || gateCtx.abyssFailingDom
      || gateCtx.anyDeadHero
      || (dpsLeader && (!dpsLeader.passesSurvivalGate || dpsLeader.effectiveWipePct > gateCtx.wipeThresh || dpsLeader.ehpGap))
    );

    if (!hardGateActive) {
      results.sort((a, b) => b.score - a.score);
    } else {
      const tierOf = (r) => {
        if (r.passesSurvivalGate && (!gateCtx.hasEligibleTank || r.hasTank || (isWbLikeMode(mode) && !gateCtx.frontlineBreak))) return 3;
        if (gateCtx.hasEligibleTank && r.hasTank) return 2;
        return 1;
      };
      results.sort((a, b) => {
        const ta = tierOf(a);
        const tb = tierOf(b);
        if (tb !== ta) return tb - ta;
        if (ta === 3) return b.score - a.score;
        if (a.effectiveWipePct !== b.effectiveWipePct) return a.effectiveWipePct - b.effectiveWipePct;
        if (b.teamEhp !== a.teamEhp) return b.teamEhp - a.teamEhp;
        return b.teamModeDps - a.teamModeDps;
      });
    }

    const best = results[0] || null;
    const fromTo = {
      fromNames: currentParty.map((m) => m.name),
      toNames: best ? best.members.map((m) => m.name) : [],
      fromIds: currentParty.map((m) => m.heroId),
      toIds: best ? best.members.map((m) => m.heroId) : [],
      fromMetric: currentEval.metricLabel,
      toMetric: best ? best.metricLabel : '-',
      scoreDelta: best ? (best.score - currentEval.score) : 0,
    };
    const payloadCurrent = {
      members: currentParty,
      eval: currentEval,
    };
    const milestoneGap = computeMilestoneGap(best, mode, targetNum);
    const improvementSuggestions = buildImprovementSuggestions(save, best, mode);

    const payload = {
      mode,
      objective,
      target,
      partySize: PARTY_SIZE,
      classCatalogCount: RAGNAIDLE_CLASSES.length,
      rosterCount: roster.length,
      roster,
      currentParty: payloadCurrent.members,
      currentEval: payloadCurrent.eval,
      uncreatedClasses,
      top: results.slice(0, 3),
      fromTo,
      milestoneGap,
      improvementSuggestions,
      hardGate: {
        active: hardGateActive,
        enforcedTank: Boolean(hardGateActive && gateCtx.hasEligibleTank && best && best.hasTank),
        frontlineBreak: gateCtx.frontlineBreak,
        probableCause: gateCtx.probableCause,
        wipeThresh: gateCtx.wipeThresh,
        minTeamEhp: gateCtx.minTeamEhp,
      },
      cacheKey,
      computedAt: new Date().toISOString(),
    };

    if (quartetCache.size >= QUARTET_CACHE_LIMIT) {
      const oldestKey = quartetCache.keys().next().value;
      quartetCache.delete(oldestKey);
    }
    quartetCache.set(cacheKey, payload);
    STATE.lastQuartets = payload;
    return payload;
  }

  // ------------------------------ Schema Drift Detection + Fingerprint Diff
  function buildSchemaFingerprint(save) {
    const fp = {};
    if (!save || typeof save !== 'object') return fp;

    const tagOf = (v) => {
      if (v === null) return 'null';
      if (Array.isArray(v)) return 'array';
      return typeof v;
    };

    const topKeys = Object.keys(save).sort().slice(0, 120);
    for (let i = 0; i < topKeys.length; i++) {
      const k = topKeys[i];
      fp[k] = tagOf(save[k]);
    }
    const heroes = Array.isArray(save.heroes) ? save.heroes : [];
    if (heroes[0] && isPlainObject(heroes[0])) {
      Object.keys(heroes[0]).sort().slice(0, 40).forEach((hk) => {
        fp[`heroes[].${hk}`] = tagOf(heroes[0][hk]);
      });
      if (isPlainObject(heroes[0].equip)) {
        Object.keys(heroes[0].equip).sort().slice(0, 20).forEach((ek) => {
          fp[`heroes[].equip.${ek}`] = tagOf(heroes[0].equip[ek]);
        });
      }
    }
    if (Array.isArray(save.inventory) && save.inventory[0] && isPlainObject(save.inventory[0])) {
      Object.keys(save.inventory[0]).sort().slice(0, 30).forEach((ik) => {
        fp[`inventory[].${ik}`] = tagOf(save.inventory[0][ik]);
      });
    }
    return fp;
  }

  function diffFingerprints(prevFp, curFp) {
    const prev = isPlainObject(prevFp) ? prevFp : {};
    const cur = isPlainObject(curFp) ? curFp : {};
    const added = [];
    const removed = [];
    const typeChanged = [];

    Object.keys(cur).forEach((k) => {
      if (!Object.prototype.hasOwnProperty.call(prev, k)) added.push(k);
      else if (prev[k] !== cur[k]) typeChanged.push({ path: k, prevType: prev[k], nextType: cur[k] });
    });
    Object.keys(prev).forEach((k) => {
      if (!Object.prototype.hasOwnProperty.call(cur, k)) removed.push(k);
    });
    return { added, removed, typeChanged };
  }

  const CRITICAL_SCHEMA_KEYS = new Set(['saveSeq', 'worldEpoch', 'heroes', 'inventory', 'party']);

  const BENIGN_OPTIONAL_SAVE_KEYS = new Set([
    'leaderId', 'spPotionsStraw', 'foodBuffs', 'achSeen', 'gearClaimsPending',
    'achAguardando', 'potionsOrange', 'potionsSlim', 'magnifiers', 'battlePass',
    'dropQueue', 'stackCursor', 'stackOutbox', 'statAutoPorHeroi', 'tally',
    'totalKills', 'towerBest', 'tutorial', 'unlockedClasses', 'vipTier',
    'vipUntil', 'visitedMaps', 'vocationCrystals', 'vocationShards', 'yggBerries', 'zeny',
  ]);

  function isCriticalSchemaPath(pathStr) {
    const p = String(pathStr || '').trim();
    if (!p) return false;
    if (CRITICAL_SCHEMA_KEYS.has(p)) return true;
    if (p.startsWith('heroes[].') || p.startsWith('equip.')) return true;
    return false;
  }

  function detectSchemaDrift(save, opts) {
    const o = opts || {};
    const modulesAffected = new Set();
    const missingFields = [];
    const invalidValues = [];
    const addMissing = (mod, field) => {
      modulesAffected.add(mod);
      const t = `${mod}.${field}`;
      if (!missingFields.includes(t)) missingFields.push(t);
    };
    const addInvalid = (mod, field, detail) => {
      modulesAffected.add(mod);
      const t = `${mod}.${field}: ${detail}`;
      if (!invalidValues.includes(t) && invalidValues.length < 30) invalidValues.push(t);
    };

    const curFp = buildSchemaFingerprint(save);
    let diff = { added: [], removed: [], typeChanged: [] };

    if (!save || typeof save !== 'object') {
      addMissing('save', SAVE_PREFIX + '<uuid>');
    } else {
      const meta = extractSaveMeta(save);
      if (meta.saveSeq === null) addMissing('save', 'saveSeq');
      if (meta.worldEpoch === null) addMissing('save', 'worldEpoch');
      if (!Array.isArray(save.heroes)) {
        addMissing('heroes', 'heroes[]');
      } else {
        for (let i = 0; i < Math.min(save.heroes.length, MAX_ROSTER); i++) {
          const h = save.heroes[i];
          if (!isPlainObject(h)) { addInvalid('heroes', `heroes[${i}]`, 'non-object'); continue; }
          if (!isPlainObject(h.equip)) addMissing('equip', `heroes[${i}].equip`);
        }
      }
      if (save.inventory === undefined || save.inventory === null || typeof save.inventory !== 'object') {
        addMissing('inventory', 'inventory');
      }

      const savedFp = PROFILE_CONFIG.schemaFingerprint;
      if (isPlainObject(savedFp) && Object.keys(savedFp).length > 0) {
        diff = diffFingerprints(savedFp, curFp);
        const breakingRemoved = diff.removed.filter((k) => !BENIGN_OPTIONAL_SAVE_KEYS.has(k) && isCriticalSchemaPath(k));
        const breakingTypeChanged = diff.typeChanged.filter((tc) => {
          if (!tc) return false;
          if (tc.prevType === 'null' || tc.nextType === 'null') return false;
          return isCriticalSchemaPath(tc.path);
        });
        if (breakingRemoved.length > 0 || breakingTypeChanged.length > 0) {
          modulesAffected.add('schemaFingerprint');
        } else if (!o.dryRun && missingFields.length === 0 && invalidValues.length === 0 && (diff.added.length > 0 || diff.removed.length > 0 || diff.typeChanged.length > 0)) {
          patchProfileConfig({ schemaFingerprint: curFp });
        }
      } else if (!o.dryRun && missingFields.length === 0 && invalidValues.length === 0) {
        patchProfileConfig({ schemaFingerprint: curFp });
      }
    }

    const breakingRemovedFinal = diff.removed.filter((k) => !BENIGN_OPTIONAL_SAVE_KEYS.has(k) && isCriticalSchemaPath(k));
    const breakingTypeChangedFinal = diff.typeChanged.filter((tc) => {
      if (!tc) return false;
      if (tc.prevType === 'null' || tc.nextType === 'null') return false;
      return isCriticalSchemaPath(tc.path);
    });
    const ok = missingFields.length === 0 && invalidValues.length === 0 && breakingRemovedFinal.length === 0 && breakingTypeChangedFinal.length === 0;
    const report = {
      ok,
      checkedAt: new Date().toISOString(),
      modulesAffected: Array.from(modulesAffected),
      missingFields,
      invalidValues,
      diff,
      currentFingerprint: curFp,
    };

    if (!ok) {
      pushDriftEntry({
        ts: report.checkedAt,
        code: 'SCHEMA_DRIFT',
        modules: report.modulesAffected,
        detail: maskSensitiveText(missingFields.concat(invalidValues).slice(0, 5).join('; ') || `+${diff.added.length}/-${diff.removed.length}/~${diff.typeChanged.length}`),
      });
    }
    STATE.lastDriftReport = report;
    return report;
  }

  function acceptCurrentFingerprint() {
    if (!STATE.save) return;
    const fp = buildSchemaFingerprint(STATE.save);
    patchProfileConfig({ schemaFingerprint: fp });
    detectSchemaDrift(STATE.save, { dryRun: true });
    showToast(L('Formato do save atualizado.', 'Save format updated.'), 'ok');
    scheduleRender();
  }

  function buildDriftDiagnosticJson() {
    const report = STATE.lastDriftReport || detectSchemaDrift(STATE.save, { dryRun: true });
    const rawJson = JSON.stringify({
      scriptVersion: VERSION,
      legacyAuto: LEGACY_AUTO,
      profileId: getProfileId(),
      timestamp: new Date().toISOString(),
      saveMeta: {
        hasSave: !!STATE.save,
        uuidMasked: STATE.saveUuidMasked || '(none)',
        saveSeq: STATE.saveSeq,
        worldEpoch: STATE.worldEpoch,
        currentMap: STATE.currentMap,
        rawLength: STATE.rawLength,
        rawHash: STATE.rawHash,
      },
      preset: getPreset(),
      mode: getMode(),
      target: getTarget(),
      minRefineProtect: getMinRefineProtect(),
      calibrationFactor: Number(getCalibrationFactor().toFixed(3)),
      inventorySummary: summarizeInventoryGuards(STATE.save),
      executionMode: STATE.executionMode,
      lastExecutionLog: STATE.lastExecutionLog,
      lastLiveSyncDiagnostics: STATE.lastLiveSyncDiagnostics,
      storageAudit: STATE.lastStorageAudit,
      catalogStatus: STATE.catalogStatus,
      lastCatalogSyncRejection: STATE.lastCatalogSyncRejection,
      lastAccountSnapshotAudit: STATE.lastAccountSnapshotAudit,
      esmStoreLoaded: !!getCachedGameEsmModule(),
      bazarProtectedCount: STATE.activeBazarUidSet ? STATE.activeBazarUidSet.size : 0,
      modulesAffected: report.modulesAffected,
      missingFields: report.missingFields,
      invalidValues: report.invalidValues,
      fingerprintDiff: report.diff,
      formulaProvenance: FORMULA_PROVENANCE,
      liveContentState: STATE.liveContentState,
      updateDiagnostics: STATE.updateDiagnostics,
      combatTelemetrySummary: {
        totalEvents: getCombatTelemetry().length,
        byMode: ['wb', 'torre', 'covil', 'abismo'].reduce((acc, mk) => {
          acc[mk] = getCombatTelemetry(mk).filter((e) => e.outcome !== 'clear').length;
          return acc;
        }, {}),
      },
      schemaKeysOnly: {
        topSaveKeys: STATE.save && isPlainObject(STATE.save) ? Object.keys(STATE.save).slice(0, 40) : [],
        sampleHeroKeys: STATE.save && Array.isArray(STATE.save.heroes) && isPlainObject(STATE.save.heroes[0]) ? Object.keys(STATE.save.heroes[0]).slice(0, 40) : [],
        sampleEquipKeys: STATE.save && Array.isArray(STATE.save.heroes) && STATE.save.heroes[0] && isPlainObject(STATE.save.heroes[0].equip) ? Object.keys(STATE.save.heroes[0].equip).slice(0, 20) : [],
        sampleItemKeys: (() => {
          const entries = extractRawInventoryEntries(STATE.save);
          return entries[0] && isPlainObject(entries[0].item) ? Object.keys(entries[0].item).slice(0, 30) : [];
        })(),
      },
      recentErrors: ERROR_RING.getAll().slice(-10),
    }, null, 2);
    return maskSensitiveText(rawJson);
  }

  function copyDriftDiagnostic() {
    const text = buildDriftDiagnosticJson();
    const ok = () => showToast(L('Diagnostico copiado (sem tokens/UUIDs crus)!', 'Diagnostics copied (no raw tokens/UUIDs)!'), 'ok');
    const fail = () => showToast(L('Falha ao copiar diagnostico.', 'Failed to copy diagnostics.'), 'err');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(ok).catch(() => { fallbackCopy(text) ? ok() : fail(); });
        return text;
      }
    } catch (_) { /* fallback */ }
    fallbackCopy(text) ? ok() : fail();
    return text;
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  // ------------------------------------------------ Atomic Approval Queue
  function postApprovalState() {
    const items = STATE.queue.slice(0, 5).map((q) => ({
      category: q.slotKey,
      title: `${q.heroName}: ${q.fromLabel} -> ${q.toLabel} (${fmtSigned(q.netGainDeltaPct, 1)}%)`,
    }));
    postDesktop('approval_pending', {
      count: STATE.queue.length,
      summary: items.map((x) => `${x.category}: ${x.title}`).join('; '),
      items,
    });
  }

  function optimizeAndQueueAll() {
    if (!STATE.save) {
      showToast(L('Nenhum save v3 ativo encontrado.', 'No active v3 save found.'), 'warn');
      return 0;
    }
    const plan = analyzeEquipOptimizations(STATE.save);
    STATE.lastPlan = plan;
    let added = 0;
    for (let i = 0; i < plan.candidates.length; i++) {
      const c = plan.candidates[i];
      if (!STATE.queue.some((q) => q.id === c.id)) {
        // Explicit opt-in only: ALWAYS false when queued
        STATE.queue.push(Object.assign({}, c, { autoEquip: false, queuedAt: new Date().toISOString() }));
        added++;
      }
    }
    postApprovalState();
    showToast(
      added > 0
        ? L(`${added} acao(oes) calculada(s) e enviada(s) para a Fila.`, `${added} action(s) calculated and queued.`)
        : L('Nenhuma melhoria relevante encontrada agora.', 'No significant upgrade found right now.'),
      added > 0 ? 'ok' : 'warn'
    );
    scheduleRender();
    return added;
  }

  function enqueueCandidate(candidateId) {
    const plan = STATE.lastPlan;
    if (!plan || !Array.isArray(plan.candidates)) return false;
    const cand = plan.candidates.find((c) => c.id === candidateId);
    if (!cand) return false;
    if (STATE.queue.some((q) => q.id === cand.id)) return false;
    STATE.queue.push(Object.assign({}, cand, { autoEquip: false, queuedAt: new Date().toISOString() }));
    postApprovalState();
    showToast(L('Acao enviada para a Fila.', 'Action sent to Queue.'), 'ok');
    scheduleRender();
    return true;
  }

  function toggleQueueItemAutoEquip(actionId, enabled) {
    for (let i = 0; i < STATE.queue.length; i++) {
      if (STATE.queue[i].id === actionId) {
        STATE.queue[i].autoEquip = !!enabled;
        break;
      }
    }
    scheduleRender();
  }

  function toggleQueueBatchAutoEquip(enabled) {
    const flag = !!enabled;
    for (let i = 0; i < STATE.queue.length; i++) {
      STATE.queue[i].autoEquip = flag;
    }
    scheduleRender();
  }

  function removeQueueItem(actionId) {
    STATE.queue = STATE.queue.filter((q) => q.id !== actionId);
    postApprovalState();
    scheduleRender();
  }

  function clearQueue() {
    STATE.queue = [];
    postApprovalState();
    scheduleRender();
  }

  // ----------------------- Detailed Before -> After Simulation Report (6 Domains)
  const SIM_CATEGORIES = ['equip', 'gems', 'cards', 'skills', 'stats', 'characters'];

  function computeGapSnapshot(mode, targetNum, scoreValue, wipeRiskPct) {
    const nextNum = targetNum + 1;
    if (mode === 'torre') {
      const gap = Math.max(0, wipeRiskPct - 20);
      return { value: gap, unit: '% wipe', ready: gap <= 0, label: `Andar ${nextNum}: wipe ${wipeRiskPct.toFixed(0)}%` };
    }
    if (mode === 'abismo') {
      const gap = Math.max(0, wipeRiskPct - 25);
      return { value: gap, unit: '% wipe', ready: gap <= 0, label: `Camada ${nextNum}: wipe ${wipeRiskPct.toFixed(0)}%` };
    }
    if (mode === 'wb') {
      const targetScore = Math.max(1000, targetNum * 1200);
      const gap = Math.max(0, targetScore - scoreValue);
      return { value: gap, unit: 'DPS', ready: gap <= 0, label: `Tier ${nextNum}: ${fmtInt(gap)} DPS` };
    }
    const targetNet = Math.max(5000, targetNum * 8000);
    const gap = Math.max(0, targetNet - scoreValue);
    return { value: gap, unit: '/h', ready: gap <= 0, label: `${fmtInt(targetNet)}/h` };
  }

  function formatGapDelta(deltaGainPct, gapBefore, mode) {
    const deltaRatio = Math.max(0, num(deltaGainPct, 0)) / 100;
    const estReduction = gapBefore.value * Math.min(0.85, deltaRatio * 1.4);
    const gapAfterVal = Math.max(0, gapBefore.value - estReduction);
    if (mode === 'torre' || mode === 'abismo') {
      const red = Math.max(0.1, estReduction).toFixed(1);
      return {
        before: gapBefore.value,
        after: gapAfterVal,
        pt: gapBefore.ready ? 'Marco alcancado' : `-${red}% risco de wipe p/ proximo marco`,
        en: gapBefore.ready ? 'Milestone reached' : `-${red}% wipe risk toward next milestone`,
      };
    }
    const redInt = Math.round(estReduction);
    return {
      before: gapBefore.value,
      after: gapAfterVal,
      pt: gapBefore.ready ? 'Marco alcancado' : `-${fmtInt(redInt)} ${gapBefore.unit} p/ proximo marco`,
      en: gapBefore.ready ? 'Milestone reached' : `-${fmtInt(redInt)} ${gapBefore.unit} toward next milestone`,
    };
  }

  function isPartialSimulationActive() {
    return !!(STATE && STATE.catalogStatus ? STATE.catalogStatus.partialSimulation : true);
  }

  function buildCovilThreePhasePlan(save, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save;
    const catTarget = resolveCatalogTargetProfile('covil', o.bossTarget || 1);
    const makePhase = (phaseId, labelPt, labelEn, targetCount, focus) => {
      const sim = simulateQuartets(s, { mode: 'covil', target: targetCount, objective: o.objective || 'dps_first' });
      const top = sim && Array.isArray(sim.top) && sim.top[0] ? sim.top[0] : null;
      const members = top && Array.isArray(top.members) ? top.members : [];
      return {
        phaseId,
        labelPt,
        labelEn,
        targetCount,
        focus,
        members: members.map((m) => ({
          heroId: m.heroId,
          name: m.name,
          role: normalizeRole(m.role),
          classId: m.classId || '',
        })),
        estimatedDps: top ? Math.round(num(top.teamModeDps, 0)) : 0,
        wipeRiskPct: top ? Math.round(num(top.wipeRiskPct, 0)) : 0,
        teamEhp: top ? Math.round(num(top.teamEhp, 0)) : 0,
        catalogTargetUsed: !!(top && top.formulaBreakdown && top.formulaBreakdown.catalogTargetUsed),
      };
    };

    const phase1 = makePhase('covil_phase1', 'Fase 1: Limpeza de Horda', 'Phase 1: Horde Clear', 5, 'aoe_farm');
    const phase2 = makePhase('covil_phase2', 'Fase 2: Ponte / Elites', 'Phase 2: Elite Bridge', 3, 'sustain_bridge');
    const phase3 = makePhase('covil_phase3', 'Fase 3: Boss Final', 'Phase 3: Final Boss', 1, 'boss_burst');
    const phase3Deck = {
      deckId: 'covil_phase3',
      mode: 'covil',
      phase: 3,
      partySize: PARTY_SIZE,
      members: phase3.members.slice(0, PARTY_SIZE),
      targetProfile: catTarget ? {
        id: catTarget.id,
        name: catTarget.name,
        hp: catTarget.hp,
        def: catTarget.def,
        mdef: catTarget.mdef,
        element: catTarget.element,
        race: catTarget.race,
        size: catTarget.size,
      } : null,
      priority: ['boss_burst', 'card_race_size_element', 'single_target_skills'],
      estimatedDps: phase3.estimatedDps,
      wipeRiskPct: phase3.wipeRiskPct,
    };

    return {
      mode: 'covil',
      phases: [phase1, phase2, phase3],
      phase1,
      phase2,
      phase3,
      phase3Deck,
      catalogTargetUsed: Boolean(catTarget || phase1.catalogTargetUsed || phase2.catalogTargetUsed || phase3.catalogTargetUsed),
      partialSimulation: isPartialSimulationActive(),
    };
  }

  function buildAbyssNightmarePlan(save, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save;
    const activeMapId = ABYSS_MAP_CATALOG[o.mapId] ? o.mapId : getAbyssMap();
    const activeDifficulty = ABYSS_DIFFICULTIES.indexOf(o.difficulty) >= 0 ? o.difficulty : getAbyssDifficulty();
    const prevMap = PROFILE_CONFIG.abyssMap;
    const prevDiff = PROFILE_CONFIG.abyssDifficulty;
    const maps = [];

    try {
      for (let mi = 0; mi < ABYSS_MAP_ORDER.length; mi++) {
        const mapId = ABYSS_MAP_ORDER[mi];
        const cfg = ABYSS_MAP_CATALOG[mapId];
        const difficulties = [];
        for (let di = 0; di < ABYSS_DIFFICULTIES.length; di++) {
          const diff = ABYSS_DIFFICULTIES[di];
          const specialRuleActive = diff === 'abismo';
          PROFILE_CONFIG.abyssMap = mapId;
          PROFILE_CONFIG.abyssDifficulty = diff;
          const catTarget = resolveCatalogTargetProfile('abismo', di + 1);
          const sim = simulateQuartets(s, { mode: 'abismo', target: di + 1, objective: o.objective || 'survival_adaptive' });
          const top = sim && Array.isArray(sim.top) && sim.top[0] ? sim.top[0] : null;
          difficulties.push({
            difficulty: diff,
            specialRuleActive,
            specialRuleNamePt: specialRuleActive ? cfg.specialRuleNamePt : '',
            specialRuleNameEn: specialRuleActive ? cfg.specialRuleNameEn : '',
            recommendedParty: top && Array.isArray(top.members)
              ? top.members.map((m) => ({ heroId: m.heroId, name: m.name, role: normalizeRole(m.role) }))
              : [],
            estimatedDps: top ? Math.round(num(top.teamModeDps, 0)) : 0,
            wipeRiskPct: top ? Math.round(num(top.wipeRiskPct, 0)) : 0,
            catalogTargetId: catTarget ? catTarget.id : null,
          });
        }
        maps.push({
          mapId,
          mvp: cfg.mvp,
          specialRuleNamePt: cfg.specialRuleNamePt,
          specialRuleNameEn: cfg.specialRuleNameEn,
          difficulties,
        });
      }
    } finally {
      if (prevMap === undefined) delete PROFILE_CONFIG.abyssMap;
      else PROFILE_CONFIG.abyssMap = prevMap;
      if (prevDiff === undefined) delete PROFILE_CONFIG.abyssDifficulty;
      else PROFILE_CONFIG.abyssDifficulty = prevDiff;
    }

    return {
      mode: 'abismo',
      activeMapId,
      activeDifficulty,
      maps,
      partialSimulation: isPartialSimulationActive(),
    };
  }

  function buildWorldAndGuildBossPlan(save, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save;
    const evalBoss = (bossMode, label, extra) => {
      const profile = getActiveContentBossProfile(bossMode, 1);
      const catTarget = resolveCatalogTargetProfile(bossMode, 1);
      const sim = simulateQuartets(s, { mode: bossMode, target: 1, objective: 'dps_first' });
      const top = sim && Array.isArray(sim.top) && sim.top[0] ? sim.top[0] : null;
      return Object.assign({
        mode: bossMode,
        label,
        element: (catTarget && catTarget.element) || (profile && profile.element) || 'neutral',
        race: (catTarget && catTarget.race) || (profile && profile.race) || 'formless',
        size: (catTarget && catTarget.size) || (profile && profile.size) || 'large',
        estimatedDps: top ? Math.round(num(top.teamWbDps || top.teamModeDps, 0)) : 0,
        wipeRiskPct: top ? Math.round(num(top.wipeRiskPct, 0)) : 0,
        recommendedParty: top && Array.isArray(top.members)
          ? top.members.map((m) => ({ heroId: m.heroId, name: m.name, role: normalizeRole(m.role) }))
          : [],
        catalogTargetId: catTarget ? catTarget.id : null,
      }, extra || {});
    };

    const worldBosses = [
      evalBoss('wb_freya', 'World Boss: Freya'),
      evalBoss('wb_morroc', 'World Boss: Morroc'),
    ];
    const prevGb = PROFILE_CONFIG.guildBossOverride;
    let guildBosses = [];
    try {
      guildBosses = GUILD_BOSS_TYPE_ORDER.map((typeId) => {
        PROFILE_CONFIG.guildBossOverride = typeId;
        const typeCfg = GUILD_BOSS_TYPES[typeId] || {};
        return evalBoss('guild_boss', typeCfg.namePt || typeId, {
          guildBossTypeId: typeId,
          element: typeCfg.element || 'neutral',
          race: typeCfg.race || 'formless',
          size: typeCfg.size || 'large',
        });
      });
    } finally {
      if (prevGb === undefined) delete PROFILE_CONFIG.guildBossOverride;
      else PROFILE_CONFIG.guildBossOverride = prevGb;
    }

    const bestWb = worldBosses.slice().sort((a, b) => b.estimatedDps - a.estimatedDps)[0] || null;
    return {
      worldBosses,
      guildBosses,
      recommendedMode: bestWb ? bestWb.mode : 'wb_morroc',
      partialSimulation: isPartialSimulationActive(),
    };
  }

  function buildDeckRotationPlan(save, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save;
    const covilPlan = o.covilPhases || buildCovilThreePhasePlan(s, o);
    const torreSim = simulateQuartets(s, { mode: 'torre', target: num(o.torreFloor, 50), objective: 'dps_first' });
    const torreTop = torreSim && Array.isArray(torreSim.top) && torreSim.top[0] ? torreSim.top[0] : null;
    const bossPlan = o.bossPlan || buildWorldAndGuildBossPlan(s, o);
    const abyssPlan = o.abyssPlan || buildAbyssNightmarePlan(s, o);
    const activeAbyssMap = abyssPlan.maps.find((m) => m.mapId === abyssPlan.activeMapId) || abyssPlan.maps[0];
    const activeAbyssDiff = activeAbyssMap
      ? (activeAbyssMap.difficulties.find((d) => d.difficulty === abyssPlan.activeDifficulty) || activeAbyssMap.difficulties[0])
      : null;

    const decks = {
      torre: {
        deckId: 'torre',
        mode: 'torre',
        members: torreTop && Array.isArray(torreTop.members)
          ? torreTop.members.map((m) => ({ heroId: m.heroId, name: m.name, role: normalizeRole(m.role) }))
          : [],
        estimatedDps: torreTop ? Math.round(num(torreTop.teamModeDps, 0)) : 0,
      },
      covil_phase1: { deckId: 'covil_phase1', mode: 'covil', members: covilPlan.phase1.members, estimatedDps: covilPlan.phase1.estimatedDps },
      covil_phase2: { deckId: 'covil_phase2', mode: 'covil', members: covilPlan.phase2.members, estimatedDps: covilPlan.phase2.estimatedDps },
      covil_phase3: covilPlan.phase3Deck,
      abismo: {
        deckId: 'abismo',
        mode: 'abismo',
        members: activeAbyssDiff ? activeAbyssDiff.recommendedParty : [],
        estimatedDps: activeAbyssDiff ? activeAbyssDiff.estimatedDps : 0,
      },
      wb_freya: { deckId: 'wb_freya', mode: 'wb_freya', members: bossPlan.worldBosses[0].recommendedParty, estimatedDps: bossPlan.worldBosses[0].estimatedDps },
      wb_morroc: { deckId: 'wb_morroc', mode: 'wb_morroc', members: bossPlan.worldBosses[1].recommendedParty, estimatedDps: bossPlan.worldBosses[1].estimatedDps },
      guild_boss: { deckId: 'guild_boss', mode: 'guild_boss', members: bossPlan.guildBosses[0].recommendedParty, estimatedDps: bossPlan.guildBosses[0].estimatedDps },
    };

    const rotationSteps = [
      { order: 1, deckId: 'wb_freya', reasonPt: 'Janela de World Boss (Freya)', reasonEn: 'World Boss window (Freya)' },
      { order: 2, deckId: 'wb_morroc', reasonPt: 'Janela de World Boss (Morroc)', reasonEn: 'World Boss window (Morroc)' },
      { order: 3, deckId: 'guild_boss', reasonPt: 'Boss do Cla diario', reasonEn: 'Daily Guild Boss' },
      { order: 4, deckId: 'torre', reasonPt: 'Subida da Torre de Thanatos', reasonEn: 'Thanatos Tower climb' },
      { order: 5, deckId: 'covil_phase1', reasonPt: 'Covil Fase 1 (Horda)', reasonEn: 'Lair Phase 1 (Horde)' },
      { order: 6, deckId: 'covil_phase2', reasonPt: 'Covil Fase 2 (Elites)', reasonEn: 'Lair Phase 2 (Elites)' },
      { order: 7, deckId: 'covil_phase3', reasonPt: 'Covil Fase 3 (Deck Boss)', reasonEn: 'Lair Phase 3 (Boss Deck)' },
      { order: 8, deckId: 'abismo', reasonPt: 'Abismo / Pesadelo ao vivo', reasonEn: 'Live Abyss / Nightmare' },
    ];

    const heroDeckUsage = Object.create(null);
    Object.keys(decks).forEach((dk) => {
      (decks[dk].members || []).forEach((m) => {
        if (!heroDeckUsage[m.heroId]) heroDeckUsage[m.heroId] = [];
        heroDeckUsage[m.heroId].push(dk);
      });
    });
    const sharedResourceWarnings = [];
    Object.keys(heroDeckUsage).forEach((hid) => {
      if (heroDeckUsage[hid].length > 1) {
        sharedResourceWarnings.push({ heroId: hid, decks: heroDeckUsage[hid] });
      }
    });

    return {
      decks,
      rotationSteps,
      sharedResourceWarnings,
      partialSimulation: isPartialSimulationActive(),
    };
  }

  function buildCardReleaseAndSwapPlan(save, targetHeroIdsOpt, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save;
    const heroes = Array.isArray(s && s.heroes) ? s.heroes : [];
    const minRefine = o.minRefineProtect !== undefined ? num(o.minRefineProtect, getMinRefineProtect()) : getMinRefineProtect();
    const bazarSet = extractActiveBazarUidSet(s, getCachedGameEsmModule());
    const combatLock = detectActiveCombatOrInstanceLock(s);
    const activePartyIds = new Set(
      Array.isArray(targetHeroIdsOpt) && targetHeroIdsOpt.length > 0
        ? targetHeroIdsOpt.map((id) => String(id))
        : (Array.isArray(s && s.party) ? s.party.map((id) => String(id)) : [])
    );

    const liberar = [];
    const blocked = [];
    const usedSourceCardUids = new Set();
    const filledTargets = new Set();

    const targetHeroes = [];
    const donorHeroes = [];
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i];
      if (!h || typeof h !== 'object') continue;
      const hid = String(getHeroId(h, i));
      const wrap = { hero: h, heroIdx: i, heroId: hid, heroName: String(h.name || hid) };
      if (activePartyIds.has(hid)) targetHeroes.push(wrap);
      else donorHeroes.push(wrap);
    }

    const slotCandidates = CANONICAL_EQUIP_SLOTS.slice();
    const targetOpenSlots = [];
    for (let ti = 0; ti < targetHeroes.length; ti++) {
      const th = targetHeroes[ti];
      const eqMap = isPlainObject(th.hero.equip) ? th.hero.equip : {};
      for (let si = 0; si < slotCandidates.length; si++) {
        const slotKey = slotCandidates[si];
        const eqItem = eqMap[slotKey];
        if (!eqItem || typeof eqItem !== 'object') continue;
        const eqSafety = classifyItemSafety(eqItem, minRefine, bazarSet);
        const cardsArr = Array.isArray(eqItem.cards) ? eqItem.cards.filter(Boolean) : [];
        const maxCards = Math.max(1, num(eqItem.maxCards || eqItem.slots, 1));
        if (cardsArr.length >= maxCards) continue;
        targetOpenSlots.push({
          heroId: th.heroId,
          heroName: th.heroName,
          slotKey,
          equipUid: String(eqItem.uid || eqItem.id || `${th.heroId}:${slotKey}`),
          equipItem: eqItem,
          safety: eqSafety,
        });
      }
    }

    for (let di = 0; di < donorHeroes.length; di++) {
      const dh = donorHeroes[di];
      const eqMap = isPlainObject(dh.hero.equip) ? dh.hero.equip : {};
      for (let si = 0; si < slotCandidates.length; si++) {
        const slotKey = slotCandidates[si];
        const eqItem = eqMap[slotKey];
        if (!eqItem || typeof eqItem !== 'object') continue;
        const eqSafety = classifyItemSafety(eqItem, minRefine, bazarSet);
        const cardsArr = Array.isArray(eqItem.cards) ? eqItem.cards : [];
        for (let ci = 0; ci < cardsArr.length; ci++) {
          const cardObj = cardsArr[ci];
          if (!cardObj || typeof cardObj !== 'object') continue;
          const cardUid = String(cardObj.uid || cardObj.id || `${dh.heroId}:${slotKey}:c${ci}`);
          const cardAegis = String(cardObj.aegis || cardObj.defId || cardObj.name || cardUid);
          if (usedSourceCardUids.has(cardUid)) continue;

          if (!eqSafety.eligible) {
            blocked.push({ cardUid, cardAegis, fromHeroName: dh.heroName, fromSlotKey: slotKey, reason: `source_equip:${eqSafety.vetoReason}` });
            continue;
          }
          const cardSafety = classifyItemSafety(cardObj, minRefine, bazarSet);
          if (!cardSafety.eligible) {
            blocked.push({ cardUid, cardAegis, fromHeroName: dh.heroName, fromSlotKey: slotKey, reason: `card:${cardSafety.vetoReason}` });
            continue;
          }

          let matchedSlot = null;
          let hadIncompatibleTarget = false;
          for (let oi = 0; oi < targetOpenSlots.length; oi++) {
            const cand = targetOpenSlots[oi];
            const tgtKey = `${cand.heroId}:${cand.slotKey}`;
            if (filledTargets.has(tgtKey)) continue;
            if (!cand.safety.eligible) {
              blocked.push({ cardUid, cardAegis, fromHeroName: dh.heroName, fromSlotKey: slotKey, reason: `target_equip:${cand.safety.vetoReason}` });
              continue;
            }
            if (!isCardCompatibleWithSlot(cardObj, cand.slotKey)) {
              hadIncompatibleTarget = true;
              continue;
            }
            matchedSlot = cand;
            break;
          }

          if (!matchedSlot) {
            if (hadIncompatibleTarget) {
              blocked.push({ cardUid, cardAegis, fromHeroName: dh.heroName, fromSlotKey: slotKey, reason: 'slot_incompatible' });
            }
            continue;
          }

          usedSourceCardUids.add(cardUid);
          filledTargets.add(`${matchedSlot.heroId}:${matchedSlot.slotKey}`);
          const slotGroup = getCardTargetSlotGroup(cardObj) || normalizeCardSlotGroup(matchedSlot.slotKey);
          liberar.push({
            cardUid,
            cardAegis,
            slotGroup,
            fromHeroId: dh.heroId,
            fromHeroName: dh.heroName,
            fromSlotKey: slotKey,
            fromEquipUid: String(eqItem.uid || eqItem.id || `${dh.heroId}:${slotKey}`),
            toHeroId: matchedSlot.heroId,
            toHeroName: matchedSlot.heroName,
            toSlotKey: matchedSlot.slotKey,
            toEquipUid: matchedSlot.equipUid,
            estimatedGain: 120,
            actionSeq: ['inv_unsocket_card', 'inv_socket_card'].filter((a) => PERMITIDAS.has(a)),
          });
        }
      }
    }

    return {
      liberar,
      blocked,
      combatLocked: !!(combatLock && combatLock.locked),
      combatLockReason: combatLock && combatLock.locked ? combatLock.reasonCode : '',
      partialSimulation: isPartialSimulationActive(),
    };
  }

  const AWAKENING_CURVE = Object.freeze([
    { star: 1, copies: 1, zeny: 400000, chancePct: 100, gainPct: 7.0, milestone: '' },
    { star: 2, copies: 1, zeny: 800000, chancePct: 90, gainPct: 7.0, milestone: '' },
    { star: 3, copies: 1, zeny: 1400000, chancePct: 80, gainPct: 7.5, milestone: 'Marco ★3' },
    { star: 4, copies: 1, zeny: 2200000, chancePct: 70, gainPct: 7.5, milestone: '' },
    { star: 5, copies: 1, zeny: 3500000, chancePct: 60, gainPct: 8.0, milestone: '' },
    { star: 6, copies: 1, zeny: 5200000, chancePct: 50, gainPct: 8.5, milestone: 'Marco ★6' },
    { star: 7, copies: 1, zeny: 7200000, chancePct: 40, gainPct: 8.5, milestone: '' },
    { star: 8, copies: 1, zeny: 8500000, chancePct: 35, gainPct: 8.9, milestone: '' },
    { star: 9, copies: 2, zeny: 9800000, chancePct: 30, gainPct: 1.1, milestone: 'Regencia' },
    { star: 10, copies: 2, zeny: 15000000, chancePct: 20, gainPct: 9.0, milestone: '' },
  ]);

  function computeAwakeningProjection(curStarRaw, roleHint) {
    const curStar = Math.max(0, Math.min(10, Math.round(num(curStarRaw, 0))));
    const steps = [];
    let cumCopies = 0;
    let cumZeny = 0;
    let cumGainPct = 0;
    for (let s = curStar + 1; s <= 10; s++) {
      const cfg = AWAKENING_CURVE[s - 1];
      if (!cfg) continue;
      cumCopies += cfg.copies;
      cumZeny += cfg.zeny;
      cumGainPct = Number((cumGainPct + cfg.gainPct).toFixed(1));
      const ms = cfg.milestone === 'Regencia' && roleHint === 'tank'
        ? 'Barreira'
        : (cfg.milestone === 'Regencia' && roleHint === 'dps' ? 'Vigor' : cfg.milestone);
      steps.push({
        star: s,
        stepCopies: cfg.copies,
        stepZeny: cfg.zeny,
        cumCopies,
        cumZeny,
        chancePct: cfg.chancePct,
        gainPct: cumGainPct,
        stepGainPct: cfg.gainPct,
        milestone: ms,
      });
    }
    return steps;
  }

  function buildActionableUpgradePlans(save, simReport, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const s = save || STATE.save || {};
    const heroes = Array.isArray(s.heroes) ? s.heroes : [];
    const invArr = Array.isArray(s.inventory) ? s.inventory : [];
    const bazarSet = extractActiveBazarUidSet(s, getCachedGameEsmModule());
    const minRefine = o.minRefineProtect !== undefined ? num(o.minRefineProtect, getMinRefineProtect()) : getMinRefineProtect();
    const invMap = flushInventoryIndexSync(s);
    const cat = STATE && STATE.normalizedCatalog;

    // Count FREE duplicate copies in inventory (strictly respecting matFav / bazarListed / unidentified)
    const freeCopyCounts = Object.create(null);
    const ownedAegisSet = new Set();
    for (let i = 0; i < invArr.length; i++) {
      const it = invArr[i];
      if (!it || typeof it !== 'object') continue;
      const aegisKey = String(it.aegis || it.defId || it.name || '').trim().toLowerCase();
      if (!aegisKey) continue;
      ownedAegisSet.add(aegisKey);
      const safe = classifyItemSafety(it, minRefine, bazarSet);
      if (safe.eligible) freeCopyCounts[aegisKey] = (freeCopyCounts[aegisKey] || 0) + 1;
    }

    const proposedSlots = (simReport && Array.isArray(simReport.proposedTeamSlots)) ? simReport.proposedTeamSlots : [];
    const uparAgora = [];
    const valeUparFuturamente = [];
    const marcos = [];

    const marcoByRole = {
      dps: { pref: 'Vigor', alt: 'Baluarte' },
      support: { pref: 'Regencia', alt: 'Baluarte' },
      tank: { pref: 'Baluarte', alt: 'Espinhos' },
    };

    for (let pi = 0; pi < proposedSlots.length; pi++) {
      const ps = proposedSlots[pi];
      if (!ps || !ps.created) continue;
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) continue;
      const role = normalizeRole(ps.role);
      const hName = String(hero.name || ps.name || ps.heroId);

      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const slotKey = CANONICAL_EQUIP_SLOTS[si];
        const eq = resolveEquipEntry(hero, slotKey, invMap);
        if (!eq.item) continue;
        const it = eq.item;
        const aegisRaw = String(it.aegis || it.defId || it.name || '').trim();
        const aegisLow = aegisRaw.toLowerCase();
        if (!aegisLow) continue;
        ownedAegisSet.add(aegisLow);
        const curStar = getItemAwakening(it);
        const itemKey = `${ps.heroId}:${slotKey}:${aegisLow}`;

        if (curStar < 10) {
          const projection = computeAwakeningProjection(curStar, role);
          const nextStep = projection[0];
          if (nextStep) {
            const owned = freeCopyCounts[aegisLow] || 0;
            const entry = {
              itemKey,
              itemName: formatItemLabel(it),
              aegis: aegisRaw,
              heroId: ps.heroId,
              heroName: hName,
              slotKey,
              curStar,
              nextStar: nextStep.star,
              copiesNeeded: nextStep.stepCopies,
              copiesOwned: owned,
              copiesMissing: Math.max(0, nextStep.stepCopies - owned),
              chancePct: nextStep.chancePct,
              zenyCost: nextStep.stepZeny,
              gainPct: nextStep.stepGainPct,
              opensMilestone: nextStep.milestone || '',
              projection,
            };
            if (owned >= nextStep.stepCopies) uparAgora.push(entry);
            else valeUparFuturamente.push(entry);
          }
        }

        // Marcos recommendations for ★3+ items (informational only; never mutates marcos)
        if (curStar >= 3) {
          const prefInfo = marcoByRole[role] || marcoByRole.dps;
          const curMarcos = Array.isArray(it.marcos) ? it.marcos : [];
          const tiers = [3, 6, 9].filter((t) => curStar >= t);
          const swaps = [];
          tiers.forEach((tier, tIdx) => {
            const curName = String(curMarcos[tIdx] || prefInfo.alt);
            if (curName.toLowerCase() !== prefInfo.pref.toLowerCase()) {
              swaps.push({ star: tier, from: curName, to: prefInfo.pref });
            }
          });
          if (swaps.length > 0) {
            marcos.push({
              itemKey,
              itemName: formatItemLabel(it),
              curStar,
              heroName: hName,
              role,
              slotKey,
              gainPct: Number((swaps.length * 1.7).toFixed(1)),
              swaps,
            });
          }
        }
      }
    }

    uparAgora.sort((a, b) => b.gainPct - a.gainPct);
    valeUparFuturamente.sort((a, b) => b.gainPct - a.gainPct);
    marcos.sort((a, b) => b.gainPct - a.gainPct);

    // Atributos: Com pontos livres vs. Se resetar
    const statIdealByRole = {
      dps: { str: 130, agi: 5, vit: 120, int: 130, dex: 36, luk: 94 },
      support: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 },
      tank: { str: 60, agi: 60, vit: 130, int: 40, dex: 110, luk: 40 },
    };
    const attributes = proposedSlots.filter((p) => p && p.created).map((ps) => {
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) return null;
      const role = normalizeRole(ps.role);
      const cur = getHeroDistributedStats(hero);
      const freePts = Math.max(0, Math.round(num(hero.statPoints || hero.freeStatPoints || hero.pontosLivres, 0)));
      const ideal = statIdealByRole[role] || statIdealByRole.dps;
      const deltaFree = {};
      let rem = freePts;
      const prioOrder = role === 'tank' ? ['vit', 'dex', 'str'] : (role === 'support' ? ['vit', 'int', 'dex'] : ['int', 'str', 'dex', 'luk', 'vit']);
      prioOrder.forEach((sk) => {
        if (rem <= 0) return;
        const room = Math.max(0, 130 - num(cur[sk], 1));
        const add = Math.min(rem, room);
        if (add > 0) { deltaFree[sk] = add; rem -= add; }
      });
      const deltaReset = {};
      let resetBenefitPts = 0;
      ['str', 'agi', 'vit', 'int', 'dex', 'luk'].forEach((sk) => {
        const d = Math.round(num(ideal[sk], 10) - num(cur[sk], 10));
        if (d !== 0) {
          deltaReset[sk] = d;
          if ((sk === 'vit' || sk === 'int' || sk === 'str' || sk === 'dex') && d > 0) resetBenefitPts += d;
        }
      });
      const heroGainPct = Math.min(45, Math.round(resetBenefitPts * 0.28));
      const groupGainPct = Math.round(heroGainPct * (role === 'dps' ? 0.5 : 0.15));
      return {
        heroId: ps.heroId,
        heroName: String(hero.name || ps.name),
        role,
        freePoints: freePts,
        currentStats: cur,
        withFreePoints: {
          deltaByStat: deltaFree,
          groupGainPct: freePts > 0 && role === 'dps' ? Number((freePts * 0.12).toFixed(1)) : 0,
          notePt: freePts === 0
            ? 'Sem pontos livres.'
            : (role === 'dps' ? 'Pontos livres aplicados via allocStatMany (nada e resetado).' : 'Os pontos livres nao aumentam o dano neste desafio (vale por em VIT, para aguentar mais).'),
          noteEn: freePts === 0
            ? 'No free points.'
            : (role === 'dps' ? 'Free points applied via allocStatMany (nothing is reset).' : 'Free points do not raise DPS here (VIT helps survivability).'),
        },
        ifReset: {
          targetStats: ideal,
          deltaByStat: deltaReset,
          heroGainPct,
          groupGainPct,
        },
      };
    }).filter(Boolean);

    // Ascensao: free crystals, Spend Now, Next Best Nodes
    const freeCrystals = Math.max(0, Math.round(num(s.ascensionCrystals || s.crystals || (s.ascension && s.ascension.freeCrystals), 0)));
    const curAsc = parseAscensionBonus(heroes[0] || {}, s).nodes || {};
    const ascDefs = [
      { nodeId: 'rc_insect', namePt: 'Predador: Inseto', nameEn: 'Slayer: Insect', baseCost: 6, step: 4, gainPct: 0.2 },
      { nodeId: 'rc_formless', namePt: 'Predador: Sem Forma', nameEn: 'Slayer: Formless', baseCost: 6, step: 4, gainPct: 0.2 },
      { nodeId: 'rc_demihuman', namePt: 'Predador: Humano', nameEn: 'Slayer: Demi-Human', baseCost: 6, step: 4, gainPct: 0.2 },
      { nodeId: 'rc_dragon', namePt: 'Predador: Dragao', nameEn: 'Slayer: Dragon', baseCost: 6, step: 4, gainPct: 0.1 },
      { nodeId: 'rc_fish', namePt: 'Predador: Peixe', nameEn: 'Slayer: Fish', baseCost: 6, step: 4, gainPct: 0.05 },
      { nodeId: 'rc_brute', namePt: 'Predador: Bruto', nameEn: 'Slayer: Brute', baseCost: 6, step: 4, gainPct: 0.05 },
      { nodeId: 'attune', namePt: 'Arcano', nameEn: 'Arcane', baseCost: 5, step: 3, gainPct: 0.15 },
    ];
    let leftCrystals = freeCrystals;
    const spendNow = [];
    const nextBestNodes = ascDefs.map((nd) => {
      const lv = Math.max(0, Math.round(num(curAsc[nd.nodeId], 0)));
      const cost = nd.baseCost + lv * nd.step;
      if (leftCrystals >= cost && lv < 10) {
        spendNow.push({ nodeId: nd.nodeId, namePt: nd.namePt, nameEn: nd.nameEn, fromLv: lv, toLv: lv + 1, cost, gainPct: nd.gainPct });
        leftCrystals -= cost;
      }
      return {
        nodeId: nd.nodeId,
        namePt: nd.namePt,
        nameEn: nd.nameEn,
        curLevel: lv,
        nextLevel: lv + 1,
        cost,
        gainPct: nd.gainPct,
        missingCrystals: Math.max(0, cost - freeCrystals),
      };
    }).sort((a, b) => (b.gainPct / Math.max(1, b.cost)) - (a.gainPct / Math.max(1, a.cost)));

    // Correr atras: unowned catalog equips evaluated at +20, ★0, with real monster drops
    const correrAtras = [];
    if (cat && cat.items && Array.isArray(cat.items.entries)) {
      const dropsByItem = Object.create(null);
      const monEntries = cat.monsters && Array.isArray(cat.monsters.entries) ? cat.monsters.entries : [];
      for (let mi = 0; mi < monEntries.length; mi++) {
        const mn = monEntries[mi];
        const ds = Array.isArray(mn.drops) ? mn.drops : [];
        for (let di = 0; di < ds.length; di++) {
          const dk = String(ds[di]).toLowerCase();
          if (!dropsByItem[dk]) dropsByItem[dk] = [];
          if (dropsByItem[dk].length < 5 && dropsByItem[dk].indexOf(mn.name) < 0) dropsByItem[dk].push(mn.name);
        }
      }

      const eqPool = cat.items.entries.filter((it) => it && it.kind === 'equip' && it.slot && !ownedAegisSet.has(String(it.aegis || it.id).toLowerCase()));
      const seenChase = new Set();
      for (let pi = 0; pi < Math.min(4, proposedSlots.length); pi++) {
        const ps = proposedSlots[pi];
        if (!ps || !ps.created) continue;
        const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
        const hero = hIdx >= 0 ? heroes[hIdx] : null;
        if (!hero) continue;
        const sampleSlots = ['rightHand', 'leftHand', 'headTop', 'armor'];
        for (let si = 0; si < sampleSlots.length; si++) {
          const slotKey = sampleSlots[si];
          const curEq = resolveEquipEntry(hero, slotKey, invMap);
          const curScore = curEq.item ? scoreItemForHero(hero, hIdx, curEq.item, slotKey, '', s, getMode()).score : 0;
          const candidates = eqPool.filter((c) => c.slot === slotKey && canHeroEquipItem(hero, c, slotKey, invMap).ok && (c.rarity === 'mythic' || c.rarity === 'legendary' || num(c.stats && (c.stats.atk || c.stats.matk || c.stats.def), 0) >= 80)).slice(0, 40);
          let bestCand = null;
          let bestPct = 0;
          for (let ci = 0; ci < candidates.length; ci++) {
            const c = candidates[ci];
            const ck = `${ps.heroId}:${slotKey}:${c.aegis}`;
            if (seenChase.has(ck)) continue;
            const simItem = Object.assign({ refine: 20, awakening: 0, identified: true, aegis: c.aegis, name: c.name }, c.stats || {});
            const sc = scoreItemForHero(hero, hIdx, simItem, slotKey, '', s, getMode()).score;
            const pct = curScore > 0 ? ((sc - curScore) / curScore) * 100 : (sc > 0 ? 12 : 0);
            if (pct > bestPct && pct > 1.0) {
              bestPct = pct;
              bestCand = c;
            }
          }
          if (bestCand) {
            seenChase.add(`${ps.heroId}:${slotKey}:${bestCand.aegis}`);
            correrAtras.push({
              itemId: bestCand.id,
              aegis: bestCand.aegis,
              name: bestCand.name,
              rarity: bestCand.rarity || 'mythic',
              heroName: String(hero.name || ps.name),
              slotKey,
              replacesLabel: curEq.item ? formatItemLabel(curEq.item) : '(vazio)',
              gainPct: Number(Math.min(180, bestPct).toFixed(1)),
              droppedBy: dropsByItem[String(bestCand.aegis || bestCand.id).toLowerCase()] || [],
            });
          }
        }
      }
      correrAtras.sort((a, b) => b.gainPct - a.gainPct);
    }

    return {
      jaDaPraFazer: {
        totalCount: uparAgora.length + (simReport && Array.isArray(simReport.items) ? simReport.items.length : 0),
        uparAgora,
        attributes,
        ascension: { freeCrystals, leftoverCrystals: leftCrystals, spendNow, nextBestNodes },
      },
      correrAtras: correrAtras.slice(0, 20),
      valeUparFuturamente: valeUparFuturamente.slice(0, 20),
      marcos: marcos.slice(0, 20),
    };
  }

  function buildDetailedSimulationReport(save, opts) {
    const o = opts || {};
    const mode = BALANCE_CONFIG.modes[o.mode] ? o.mode : getMode();
    const target = String(o.target !== undefined ? o.target : getTarget());
    const targetNum = Math.max(1, Math.min(50, Math.round(num(target, 1))));
    const minRefine = getMinRefineProtect();
    const hystPct = Math.max(0, num(getEffectiveBalanceConfig().hysteresis.minDeltaThreshold, 0.025)) * 100;

    // 1) Simulate full roster FIRST so gear/gems/cards/skills/stats evaluate the best 4-hero formation!
    const quartetSim = simulateQuartets(save, { mode, target, force: !!o.force });
    const invMap = flushInventoryIndexSync(save);
    const equippedUids = collectEquippedUids(save);
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const currentMap = extractSaveMeta(save).currentMap;
    const locks = getRoleLocks();

    const currentParty = Array.isArray(quartetSim.currentParty) && quartetSim.currentParty.length
      ? quartetSim.currentParty
      : resolveCurrentActiveParty(save, quartetSim.roster || []);
    const bestMembers = (quartetSim.top && quartetSim.top[0] && Array.isArray(quartetSim.top[0].members))
      ? quartetSim.top[0].members
      : currentParty;

    const candidateIndices = bestMembers.map((m) => m.heroIndex);
    const equipPlan = analyzeEquipOptimizations(save, { heroIndices: candidateIndices, mode });
    STATE.lastPlan = equipPlan;

    const evalBeforeRes = evaluateFormationMetrics(currentParty, mode, targetNum, null);
    const beforeScore = evalBeforeRes.metricLabel || `${fmtInt(equipPlan.baseline.netPerHour)}/h`;
    const beforeWipe = evalBeforeRes.wipeRiskPct || 0;
    const beforeNumericScore = mode === 'covil' ? equipPlan.baseline.netPerHour : evalBeforeRes.score;
    const gapBefore = computeGapSnapshot(mode, targetNum, beforeNumericScore, beforeWipe);

    const items = [];

    // 2) Equip (10 slots + acc1/acc2 pair) on ALL candidate heroes
    for (let i = 0; i < equipPlan.candidates.length; i++) {
      const c = equipPlan.candidates[i];
      const gd = formatGapDelta(c.netGainDeltaPct, gapBefore, mode);
      items.push(Object.assign({}, c, {
        category: 'equip',
        milestoneGapBefore: gd.before,
        milestoneGapAfter: gd.after,
        milestoneGapDeltaPt: gd.pt,
        milestoneGapDeltaEn: gd.en,
        estimatedGainLabel: `${fmtSigned(c.netGainDeltaPerHour, 0)}/h (${fmtSigned(c.netGainDeltaPct, 2)}%)`,
        executableImmediate: true,
        autoEquip: false,
      }));
    }

    // Collect free gems & cards from save.gems, save.cards, save.inventory.{gems,cards}, AND INVENTORY_INDEX
    const freeGems = [];
    const freeCards = [];
    const seenGemUids = new Set();
    const seenCardUids = new Set();
    const pushFreeGem = (uid, item) => {
      if (!item || typeof item !== 'object' || seenGemUids.has(uid)) return;
      if (item.equipped === true || equippedUids.has(uid)) return;
      if (!classifyItemSafety(item, minRefine).eligible) return;
      seenGemUids.add(uid);
      freeGems.push({ uid, item, tier: Math.max(1, num(item.tier || item.level || item.rank, 1)) });
    };
    const pushFreeCard = (uid, item) => {
      if (!item || typeof item !== 'object' || seenCardUids.has(uid)) return;
      if (item.equipped === true || equippedUids.has(uid)) return;
      if (!classifyItemSafety(item, minRefine).eligible) return;
      seenCardUids.add(uid);
      freeCards.push({ uid, item });
    };

    const scanColl = (coll, fn, prefix) => {
      if (Array.isArray(coll)) {
        coll.forEach((x, idx) => {
          if (x && typeof x === 'object') fn(String(x.uid || x.id || `${prefix}${idx}`), x);
        });
      } else if (isPlainObject(coll)) {
        Object.keys(coll).forEach((k) => {
          const x = coll[k];
          if (x && typeof x === 'object') fn(String(x.uid || x.id || `${prefix}${k}`), x);
        });
      }
    };

    scanColl(save && save.gems, pushFreeGem, 'gem_');
    scanColl(save && save.cards, pushFreeCard, 'card_');
    if (save && isPlainObject(save.inventory)) {
      scanColl(save.inventory.gems, pushFreeGem, 'inv_gem_');
      scanColl(save.inventory.cards, pushFreeCard, 'inv_card_');
    }
    invMap.forEach((meta, uid) => {
      if (equippedUids.has(uid)) return;
      const inf = inferItemSlotAndKind(meta.item);
      if (inf.category === 'gem') pushFreeGem(uid, meta.item);
      if (inf.category === 'card') pushFreeCard(uid, meta.item);
    });

    // 3) Gems, Cards, Skills & Attributes on ALL heroes in the Best Candidate Formation (deduplicated UIDs)
    const usedMainGemUids = new Set();
    const usedMainCardUids = new Set();
    for (let bi = 0; bi < bestMembers.length; bi++) {
      const cand = bestMembers[bi];
      const h = cand.heroIndex;
      const hero = heroes[h];
      if (!hero || !isHeroCreated(hero)) continue;
      const heroId = getHeroId(hero, h);
      const heroName = String(hero.name || hero.job || `Hero #${h + 1}`);
      const role = normalizeRole(resolveEffectiveHeroRole(hero, h));

      let addedGemForHero = false;
      let addedCardForHero = false;

      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const cur = resolveEquipEntry(hero, slot, invMap);
        if (!cur.item) continue;
        if (!classifyItemSafety(cur.item, minRefine).eligible) continue;

        // Gems analysis (also handles partial v3 items without explicit gemSlots when free gems exist)
        const gemArr = Array.isArray(cur.item.gems) ? cur.item.gems : null;
        const gemSlots = num(cur.item.gemSlots !== undefined ? cur.item.gemSlots : cur.item.sockets, gemArr ? gemArr.length : 0);
        const canInferGemSocket = !addedGemForHero && gemSlots === 0 && !gemArr && freeGems.length > 0;
        if (gemSlots > 0 || (gemArr && gemArr.length > 0) || canInferGemSocket) {
          const curGem = gemArr && gemArr[0] ? gemArr[0] : null;
          const curTier = curGem && typeof curGem === 'object' ? num(curGem.tier || curGem.level, 1) : (curGem ? 1 : 0);
          const bestGem = freeGems.filter((g) => !usedMainGemUids.has(g.uid)).sort((a, b) => b.tier - a.tier)[0] || null;
          if (!curGem && bestGem) {
            usedMainGemUids.add(bestGem.uid);
            addedGemForHero = true;
            const gainPct = Math.max(hystPct, bestGem.tier * 1.4);
            const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
            const gd = formatGapDelta(gainPct, gapBefore, mode);
            const unmapped = [];
            if (!bestGem.item.stats) unmapped.push('gem.stats');
            if (canInferGemSocket) unmapped.push('item.gemSlots');
            const conf = computeConfidence(unmapped);
            items.push({
              id: `gem:${h}:${slot}:add:${bestGem.uid}`,
              category: 'gems',
              heroIndex: h,
              heroId,
              heroName,
              slotKey: slot,
              fromUid: null,
              fromLabel: L('Slot de gema vazio', 'Empty gem socket'),
              toUid: bestGem.uid,
              toItemId: getCanonicalItemId(bestGem.item),
              transferSource: {
                kind: 'inventory',
                ownerHeroId: '',
                ownerHeroName: '',
                slotKey: slot,
                uid: String(bestGem.uid || ''),
                itemId: getCanonicalItemId(bestGem.item),
                exclusive: true,
                validated: Boolean(bestGem.uid),
              },
              toLabel: `${formatItemLabel(bestGem.item)} (T${bestGem.tier})`,
              costZeny: num(bestGem.item.socketCost, 5000),
              costSummary: `${fmtInt(num(bestGem.item.socketCost, 5000))} zeny + 1 gema`,
              currentNetGainPerHour: equipPlan.baseline.netPerHour,
              projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
              netGainDeltaPerHour: deltaH,
              netGainDeltaPct: gainPct,
              estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
              milestoneGapBefore: gd.before,
              milestoneGapAfter: gd.after,
              milestoneGapDeltaPt: gd.pt,
              milestoneGapDeltaEn: gd.en,
              confidence: conf.level,
              confidenceScore: conf.score,
              unmappedFields: conf.unmappedFields,
              saveSeq: STATE.saveSeq,
              worldEpoch: STATE.worldEpoch,
              executableImmediate: true,
              autoEquip: false,
            });
          } else if (curGem && bestGem && bestGem.tier > curTier) {
            usedMainGemUids.add(bestGem.uid);
            addedGemForHero = true;
            const gainPct = Math.max(hystPct, (bestGem.tier - curTier) * 1.3);
            const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
            const gd = formatGapDelta(gainPct, gapBefore, mode);
            const conf = computeConfidence(['gem.swapCost']);
            items.push({
              id: `gem:${h}:${slot}:swap:${bestGem.uid}`,
              category: 'gems',
              heroIndex: h,
              heroId,
              heroName,
              slotKey: slot,
              fromUid: curGem.uid || null,
              fromLabel: `${formatItemLabel(curGem)} (T${curTier})`,
              toUid: bestGem.uid,
              toItemId: getCanonicalItemId(bestGem.item),
              transferSource: {
                kind: 'inventory',
                ownerHeroId: '',
                ownerHeroName: '',
                slotKey: slot,
                uid: String(bestGem.uid || ''),
                itemId: getCanonicalItemId(bestGem.item),
                exclusive: true,
                validated: Boolean(bestGem.uid),
              },
              toLabel: `${formatItemLabel(bestGem.item)} (T${bestGem.tier})`,
              costZeny: num(bestGem.item.socketCost, 12000),
              costSummary: `${fmtInt(num(bestGem.item.socketCost, 12000))} zeny (troca/tier)`,
              currentNetGainPerHour: equipPlan.baseline.netPerHour,
              projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
              netGainDeltaPerHour: deltaH,
              netGainDeltaPct: gainPct,
              estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
              milestoneGapBefore: gd.before,
              milestoneGapAfter: gd.after,
              milestoneGapDeltaPt: gd.pt,
              milestoneGapDeltaEn: gd.en,
              confidence: conf.level,
              confidenceScore: conf.score,
              unmappedFields: conf.unmappedFields,
              saveSeq: STATE.saveSeq,
              worldEpoch: STATE.worldEpoch,
              executableImmediate: true,
              autoEquip: false,
            });
          }
        }

        // Cards analysis (supports partial v3 items without explicit cardSlots when free cards exist)
        const cardArr = Array.isArray(cur.item.cards) ? cur.item.cards : null;
        const cardSlots = num(cur.item.cardSlots !== undefined ? cur.item.cardSlots : cur.item.slots, cardArr ? cardArr.length : 0);
        const canInferCardSlot = !addedCardForHero && cardSlots === 0 && !cardArr && freeCards.length > 0;
        if (cardSlots > 0 || (cardArr && cardArr.length > 0) || canInferCardSlot) {
          const emptyIdx = cardArr
            ? (cardArr.findIndex((c) => !c) >= 0 ? cardArr.findIndex((c) => !c) : (cardArr.length < cardSlots ? cardArr.length : -1))
            : (cardSlots > 0 || canInferCardSlot ? 0 : -1);
          const bestCard = freeCards.filter((cd) => !usedMainCardUids.has(cd.uid) && isCardCompatibleWithSlot(cd.item, slot)).sort((a, b) =>
            scoreItemForHero(hero, h, b.item, slot, currentMap, save, mode).score - scoreItemForHero(hero, h, a.item, slot, currentMap, save, mode).score
          )[0] || null;
          if (emptyIdx >= 0 && bestCard) {
            usedMainCardUids.add(bestCard.uid);
            addedCardForHero = true;
            const gainPct = Math.max(hystPct, 2.5);
            const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
            const gd = formatGapDelta(gainPct, gapBefore, mode);
            const unmapped = [];
            if (!bestCard.item.stats) unmapped.push('card.stats');
            if (canInferCardSlot) unmapped.push('item.cardSlots');
            const conf = computeConfidence(unmapped);
            items.push({
              id: `card:${h}:${slot}:add:${bestCard.uid}`,
              category: 'cards',
              heroIndex: h,
              heroId,
              heroName,
              slotKey: slot,
              fromUid: null,
              fromLabel: L(`Slot de carta vazio (#${emptyIdx + 1})`, `Empty card slot (#${emptyIdx + 1})`),
              toUid: bestCard.uid,
              toItemId: getCanonicalItemId(bestCard.item),
              transferSource: {
                kind: 'inventory',
                ownerHeroId: '',
                ownerHeroName: '',
                slotKey: slot,
                uid: String(bestCard.uid || ''),
                itemId: getCanonicalItemId(bestCard.item),
                exclusive: true,
                validated: Boolean(bestCard.uid),
              },
              toLabel: formatItemLabel(bestCard.item),
              costZeny: 0,
              costSummary: L('1 carta livre (encaixe)', '1 free card (socket)'),
              currentNetGainPerHour: equipPlan.baseline.netPerHour,
              projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
              netGainDeltaPerHour: deltaH,
              netGainDeltaPct: gainPct,
              estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
              milestoneGapBefore: gd.before,
              milestoneGapAfter: gd.after,
              milestoneGapDeltaPt: gd.pt,
              milestoneGapDeltaEn: gd.en,
              confidence: conf.level,
              confidenceScore: conf.score,
              unmappedFields: conf.unmappedFields,
              saveSeq: STATE.saveSeq,
              worldEpoch: STATE.worldEpoch,
              executableImmediate: true,
              autoEquip: false,
            });
          } else if (cardArr && cardArr[0] && bestCard) {
            const curSc = scoreItemForHero(hero, h, cardArr[0], slot, currentMap).score;
            const nextSc = scoreItemForHero(hero, h, bestCard.item, slot, currentMap).score;
            if (nextSc > curSc * (1 + hystPct / 100)) {
              usedMainCardUids.add(bestCard.uid);
              addedCardForHero = true;
              const gainPct = Math.min(18, ((nextSc - curSc) / Math.max(1, curSc)) * 100 * 0.25);
              const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
              const gd = formatGapDelta(gainPct, gapBefore, mode);
              const conf = computeConfidence(['card.removalCost']);
              items.push({
                id: `card:${h}:${slot}:swap:${bestCard.uid}`,
                category: 'cards',
                heroIndex: h,
                heroId,
                heroName,
                slotKey: slot,
                fromUid: cardArr[0].uid || null,
                fromLabel: formatItemLabel(cardArr[0]),
                toUid: bestCard.uid,
                toItemId: getCanonicalItemId(bestCard.item),
                transferSource: {
                  kind: 'inventory',
                  ownerHeroId: '',
                  ownerHeroName: '',
                  slotKey: slot,
                  uid: String(bestCard.uid || ''),
                  itemId: getCanonicalItemId(bestCard.item),
                  exclusive: true,
                  validated: Boolean(bestCard.uid),
                },
                toLabel: formatItemLabel(bestCard.item),
                costZeny: 25000,
                costSummary: L('25.000 zeny (remocao + troca)', '25,000 zeny (remove + swap)'),
                currentNetGainPerHour: equipPlan.baseline.netPerHour,
                projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
                netGainDeltaPerHour: deltaH,
                netGainDeltaPct: gainPct,
                estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
                milestoneGapBefore: gd.before,
                milestoneGapAfter: gd.after,
                milestoneGapDeltaPt: gd.pt,
                milestoneGapDeltaEn: gd.en,
                confidence: conf.level,
                confidenceScore: conf.score,
                unmappedFields: conf.unmappedFields,
                saveSeq: STATE.saveSeq,
                worldEpoch: STATE.worldEpoch,
                executableImmediate: true,
                autoEquip: false,
              });
            }
          }
        }
      }

      // 4) Skills (unspent points, rotation/branch aligned to strict role + active mode)
      const unspentSkillPts = num(
        hero.skillPoints !== undefined ? hero.skillPoints : (hero.unspentSkillPoints !== undefined ? hero.unspentSkillPoints : (hero.loadout && hero.loadout.unspentPoints)),
        0
      );
      const curBranch = (hero.loadout && hero.loadout.branch) ? String(hero.loadout.branch) : '';
      const desiredBranch = role === 'tank'
        ? 'defense'
        : (role === 'support' ? 'support' : (mode === 'wb' ? 'burst' : (mode === 'covil' ? 'farm' : 'sustained')));
      const hasEditableLoadout = isPlainObject(hero.loadout);
      if (unspentSkillPts > 0 || (curBranch && curBranch.toLowerCase() !== desiredBranch) || (hasEditableLoadout && !curBranch)) {
        const gainPct = unspentSkillPts > 0 ? Math.min(12, Math.max(hystPct, unspentSkillPts * 1.1)) : Math.max(hystPct, 2.6);
        const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
        const gd = formatGapDelta(gainPct, gapBefore, mode);
        const unmapped = [];
        if (!curBranch) unmapped.push('loadout.branch');
        if (!hero.loadout) unmapped.push('hero.loadout');
        else unmapped.push('skills.rotationOrder');
        const conf = computeConfidence(unmapped);
        items.push({
          id: `skill:${h}:${desiredBranch}:${unspentSkillPts}`,
          category: 'skills',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: 'loadout',
          fromUid: null,
          fromLabel: `${curBranch || L('padrao', 'default')} (${unspentSkillPts} ${L('pts livres', 'free pts')})`,
          toUid: null,
          toLabel: `${desiredBranch} (${L('alocar prioridade', 'allocate priority')})`,
          costZeny: 0,
          costSummary: unspentSkillPts > 0 ? `${unspentSkillPts} skill pts` : L('Reajuste de rotacao', 'Rotation preset'),
          currentNetGainPerHour: equipPlan.baseline.netPerHour,
          projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
          netGainDeltaPerHour: deltaH,
          netGainDeltaPct: gainPct,
          estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
          milestoneGapBefore: gd.before,
          milestoneGapAfter: gd.after,
          milestoneGapDeltaPt: gd.pt,
          milestoneGapDeltaEn: gd.en,
          confidence: conf.level,
          confidenceScore: conf.score,
          unmappedFields: conf.unmappedFields,
          saveSeq: STATE.saveSeq,
          worldEpoch: STATE.worldEpoch,
          executableImmediate: true,
          autoEquip: false,
        });
      }

      // 5) Stats (unspent attribute points, cap/overcap, or role-attribute mismatch)
      const st = isPlainObject(hero.stats) ? hero.stats : {};
      const freeStatPts = num(
        hero.statPoints !== undefined ? hero.statPoints : (hero.attributePoints !== undefined ? hero.attributePoints : (hero.freeStats !== undefined ? hero.freeStats : st.unspent)),
        0
      );
      const critOver = num(st.crit, 0) > BALANCE_CONFIG.caps.crit;
      const aspdOver = num(st.aspd, 0) > BALANCE_CONFIG.caps.aspd;
      const fleeOver = num(st.flee, 0) > BALANCE_CONFIG.caps.flee;
      const strVal = num(st.str, 0);
      const intVal = num(st.int, 0);
      const dexVal = num(st.dex, 0);
      const vitVal = num(st.vit, 0);
      const roleStatMismatch = (role === 'dps' && vitVal > Math.max(strVal, dexVal, intVal) * 1.15 && vitVal >= 40)
        || (role === 'tank' && strVal > vitVal * 1.25 && strVal >= 40)
        || (role === 'support' && strVal > Math.max(intVal, vitVal) * 1.25 && strVal >= 40);
      const targetStat = role === 'tank' ? 'VIT/DEF' : (role === 'support' ? 'INT/VIT' : 'STR/DEX/INT');
      const archInfo = cand.archetype || evaluateHeroArchetype(hero, h, invMap);
      const archFloorMissing = !!(archInfo && !archInfo.floorMet);
      if (freeStatPts > 0 || critOver || aspdOver || fleeOver || roleStatMismatch || archFloorMissing) {
        const gainPct = archFloorMissing ? Math.max(hystPct, 6.0) : (freeStatPts > 0 ? Math.min(10, Math.max(hystPct, freeStatPts * 0.15)) : Math.max(hystPct, 2.5));
        const deltaH = Math.max(100, equipPlan.baseline.netPerHour) * (gainPct / 100);
        const gd = formatGapDelta(gainPct, gapBefore, mode);
        const conf = computeConfidence(isPlainObject(hero.stats) ? (roleStatMismatch ? ['stats.respecCost'] : []) : ['hero.stats']);
        const capHint = archFloorMissing
          ? `${archInfo.statKey.toUpperCase()} < 40 (${archInfo.namePt})`
          : (critOver ? 'CRIT>cap' : (aspdOver ? 'ASPD>cap' : (fleeOver ? 'FLEE>cap' : (roleStatMismatch ? L('desalinhado ao papel', 'off-role stats') : `${freeStatPts} pts`))));
        items.push({
          id: `stat:${h}:${targetStat}:${freeStatPts}`,
          category: 'stats',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: 'stats',
          fromUid: null,
          fromLabel: `${L('Atual', 'Current')} (${capHint})`,
          toUid: null,
          toLabel: archFloorMissing
            ? `${L('Distribuir ate >=40 em', 'Allocate >=40 to')} ${archInfo.statKey.toUpperCase()}`
            : `${L('Alocar em', 'Allocate to')} ${targetStat}`,
          costZeny: 0,
          costSummary: freeStatPts > 0 ? `${freeStatPts} stat pts` : L('Revisar cap/alocacao', 'Review cap/allocation'),
          currentNetGainPerHour: equipPlan.baseline.netPerHour,
          projectedNetGainPerHour: equipPlan.baseline.netPerHour + deltaH,
          netGainDeltaPerHour: deltaH,
          netGainDeltaPct: gainPct,
          estimatedGainLabel: `${fmtSigned(deltaH, 0)}/h (+${gainPct.toFixed(1)}%)`,
          milestoneGapBefore: gd.before,
          milestoneGapAfter: gd.after,
          milestoneGapDeltaPt: gd.pt,
          milestoneGapDeltaEn: gd.en,
          confidence: conf.level,
          confidenceScore: conf.score,
          unmappedFields: conf.unmappedFields,
          saveSeq: STATE.saveSeq,
          worldEpoch: STATE.worldEpoch,
          executableImmediate: true,
          autoEquip: false,
        });
      }
    }

    // 6) Characters (active 4-hero formation swap among ALL created classes in roster)
    const curIdsSig = currentParty.map((m) => m.heroId).slice().sort().join('|');
    const bestIdsSig = bestMembers.map((m) => m.heroId).slice().sort().join('|');
    const hardGateSwapAllowed = !!(quartetSim.hardGate && quartetSim.hardGate.active);
    if (bestMembers.length > 0 && curIdsSig !== bestIdsSig && quartetSim.fromTo && (quartetSim.fromTo.scoreDelta >= 0 || hardGateSwapAllowed)) {
      const gainPct = (quartetSim.fromTo.scoreDelta / Math.max(1, Math.abs(beforeNumericScore))) * 100;
      const gd = formatGapDelta(gainPct, gapBefore, mode);
      items.push({
        id: `char:${mode}:${targetNum}:${bestMembers.map((m) => m.heroId).join('+')}`,
        category: 'characters',
        heroIndex: 0,
        heroId: 'party_4',
        heroName: L('Grupo (4 herois)', 'Party (4 heroes)'),
        slotKey: 'party4',
        fromUid: null,
        fromLabel: currentParty.map((m) => `${m.name} [${m.role}]`).join(', ') || '-',
        toUid: null,
        toPartyNames: bestMembers.map((m) => m.name),
        toLabel: bestMembers.map((m) => `${m.name} [${m.role}]`).join(', ') || '-',
        costZeny: 0,
        costSummary: L('Troca de formacao (classes criadas)', 'Formation swap (created classes)'),
        currentNetGainPerHour: equipPlan.baseline.netPerHour,
        projectedNetGainPerHour: equipPlan.baseline.netPerHour * (1 + Math.max(0, gainPct) / 100),
        netGainDeltaPerHour: equipPlan.baseline.netPerHour * (Math.max(0, gainPct) / 100),
        netGainDeltaPct: Math.max(0, gainPct),
        estimatedGainLabel: `${quartetSim.fromTo.fromMetric} -> ${quartetSim.fromTo.toMetric}`,
        milestoneGapBefore: gd.before,
        milestoneGapAfter: gd.after,
        milestoneGapDeltaPt: gd.pt,
        milestoneGapDeltaEn: gd.en,
        confidence: 'medium',
        confidenceScore: 0.80,
        unmappedFields: [],
        saveSeq: STATE.saveSeq,
        worldEpoch: STATE.worldEpoch,
        executableImmediate: true,
        autoEquip: false,
      });
    }

    const filteredItems = items.filter((it) => !isNoOpSimulationItem(it));
    const { dedupedItems, skippedConflicts } = deduplicateAndAnnotateSimItems(filteredItems);
    const totalDeltaH = dedupedItems.reduce((acc, it) => acc + Math.max(0, num(it.netGainDeltaPerHour, 0)), 0);
    const countsByCategory = { equip: 0, gems: 0, cards: 0, skills: 0, stats: 0, characters: 0 };
    const groupedByCategory = { equip: [], gems: [], cards: [], skills: [], stats: [], characters: [] };
    const perHeroBonusPctMap = {};
    dedupedItems.forEach((it) => {
      countsByCategory[it.category] = (countsByCategory[it.category] || 0) + 1;
      if (!groupedByCategory[it.category]) groupedByCategory[it.category] = [];
      groupedByCategory[it.category].push(it);
      if (it.category !== 'characters' && it.heroId) {
        perHeroBonusPctMap[it.heroId] = (perHeroBonusPctMap[it.heroId] || 0) + Math.max(0, num(it.netGainDeltaPct, 0));
      }
    });

    // Mathematically consistent Before/After using the single evaluateFormationMetrics engine!
    const afterEvalRes = evaluateFormationMetrics(bestMembers, mode, targetNum, perHeroBonusPctMap);
    const dpsBefore = { modeDps: evalBeforeRes.teamModeDps, wbDps: evalBeforeRes.teamWbDps };
    const dpsAfter = { modeDps: afterEvalRes.teamModeDps, wbDps: afterEvalRes.teamWbDps };
    const dpsDeltaAbs = dpsAfter.modeDps - dpsBefore.modeDps;
    const dpsDeltaPct = dpsBefore.modeDps > 0
      ? (dpsDeltaAbs / dpsBefore.modeDps) * 100
      : (dpsAfter.modeDps > 0 ? 100 : 0);
    const wbDpsDeltaAbs = dpsAfter.wbDps - dpsBefore.wbDps;
    const wbDpsDeltaPct = dpsBefore.wbDps > 0
      ? (wbDpsDeltaAbs / dpsBefore.wbDps) * 100
      : (dpsAfter.wbDps > 0 ? 100 : 0);
    const wbMilestoneGap = computeMilestoneGap({ members: bestMembers, score: dpsAfter.wbDps }, 'wb', targetNum);

    // Attach per-item estimated DPS/s delta
    for (let i = 0; i < dedupedItems.length; i++) {
      const it = dedupedItems[i];
      it.estimatedDpsDelta = Math.round(dpsBefore.modeDps * (Math.max(0, num(it.netGainDeltaPct, 0)) / 100));
    }

    // Current active formation slots (strict 3-role taxonomy)
    const currentTeamSlots = [];
    for (let i = 0; i < currentParty.length && currentTeamSlots.length < PARTY_SIZE; i++) {
      const m = currentParty[i];
      const hb = evalBeforeRes.heroBreakdown[i] || { effectiveModeDps: 0, effectiveWbDps: 0, supportBuffPct: 0 };
      currentTeamSlots.push({
        slotNum: currentTeamSlots.length + 1,
        created: true,
        eligibleForImmediateSwap: true,
        heroId: m.heroId,
        name: m.name,
        role: normalizeRole(m.role),
        roleLocked: !!locks[m.heroId],
        classId: m.classId || '',
        dpsEst: hb.effectiveModeDps,
        wbDpsEst: hb.effectiveWbDps,
        supportBuffPct: hb.supportBuffPct || 0,
        archetype: m.archetype ? {
          id: m.archetype.id,
          namePt: m.archetype.namePt,
          nameEn: m.archetype.nameEn,
          active: m.archetype.active,
          floorMet: m.archetype.floorMet,
          channelPct: m.archetype.channelPct,
        } : null,
      });
    }

    // Proposed best formation slots (strict 3-role taxonomy, padded with uncreated classes marked unavailable)
    const proposedTeamSlots = [];
    for (let i = 0; i < bestMembers.length && proposedTeamSlots.length < PARTY_SIZE; i++) {
      const m = bestMembers[i];
      const hb = afterEvalRes.heroBreakdown[i] || { effectiveModeDps: 0, effectiveWbDps: 0, supportBuffPct: 0 };
      proposedTeamSlots.push({
        slotNum: proposedTeamSlots.length + 1,
        created: true,
        eligibleForImmediateSwap: true,
        heroId: m.heroId,
        name: m.name,
        role: normalizeRole(m.role),
        roleLocked: !!locks[m.heroId],
        classId: m.classId || '',
        dpsEst: hb.effectiveModeDps,
        wbDpsEst: hb.effectiveWbDps,
        supportBuffPct: hb.supportBuffPct || 0,
        archetype: m.archetype ? {
          id: m.archetype.id,
          namePt: m.archetype.namePt,
          nameEn: m.archetype.nameEn,
          active: m.archetype.active,
          floorMet: m.archetype.floorMet,
          channelPct: m.archetype.channelPct,
        } : null,
      });
    }
    const uncreatedList = (quartetSim.uncreatedClasses || []).map((u) => Object.assign({}, u, { defaultRole: normalizeRole(u.defaultRole) }));
    for (let i = 0; i < uncreatedList.length && proposedTeamSlots.length < PARTY_SIZE; i++) {
      const u = uncreatedList[i];
      proposedTeamSlots.push({
        slotNum: proposedTeamSlots.length + 1,
        created: false,
        eligibleForImmediateSwap: false,
        heroId: '',
        name: u.name,
        role: normalizeRole(u.defaultRole),
        roleLocked: false,
        classId: u.classId || '',
        dpsEst: 0,
        wbDpsEst: 0,
        supportBuffPct: 0,
      });
    }

    // Build Top 3 formations comparison
    const bestTopScore = (quartetSim.top && quartetSim.top[0]) ? Math.max(1, num(quartetSim.top[0].teamModeDps, 1)) : 1;
    const topFormations = (quartetSim.top || []).slice(0, 3).map((t, idx) => {
      const st = classifyFormationStrategy(t.members);
      const tdps = num(t.teamModeDps, 0);
      const deltaVsBestPct = idx === 0 ? 0 : (((tdps - bestTopScore) / bestTopScore) * 100);
      return {
        rank: idx + 1,
        strategyPt: st.pt,
        strategyEn: st.en,
        dpsCount: (t.members || []).filter((m) => normalizeRole(m.role) === 'dps').length,
        supportCount: (t.members || []).filter((m) => normalizeRole(m.role) === 'support').length,
        tankCount: (t.members || []).filter((m) => normalizeRole(m.role) === 'tank').length,
        members: (t.members || []).map((m) => ({ heroId: m.heroId, name: m.name, role: normalizeRole(m.role) })),
        teamModeDps: tdps,
        teamWbDps: num(t.teamWbDps, 0),
        metricLabel: t.metricLabel,
        deltaVsBestPct,
      };
    });

    const strategy = classifyFormationStrategy(bestMembers);

    // Atomic full-team package ordering: characters -> equip -> gems -> cards -> skills -> stats
    const pkgOrder = ['characters', 'equip', 'gems', 'cards', 'skills', 'stats'];
    const fullTeamPackageIds = [];
    for (let p = 0; p < pkgOrder.length; p++) {
      const list = groupedByCategory[pkgOrder[p]] || [];
      for (let k = 0; k < list.length; k++) {
        if (list[k].executableImmediate !== false) fullTeamPackageIds.push(list[k].id);
      }
    }

    const report = {
      mode,
      objective: 'dps_first',
      target: String(targetNum),
      targetCount: targetNum,
      preset: getPreset(),
      partySize: PARTY_SIZE,
      strategy,
      whyReason: null,
      topFormations,
      before: {
        metricLabel: beforeScore,
        netPerHour: equipPlan.baseline.netPerHour,
        wipeRiskPct: beforeWipe,
        teamEhp: evalBeforeRes.teamEhp || 0,
        milestoneGapLabel: gapBefore.label,
      },
      after: {
        metricLabel: afterEvalRes.metricLabel,
        netPerHour: equipPlan.baseline.netPerHour + totalDeltaH,
        totalDeltaPerHour: totalDeltaH,
        wipeRiskPct: afterEvalRes.wipeRiskPct || 0,
        teamEhp: afterEvalRes.teamEhp || 0,
        milestoneGapLabel: quartetSim.milestoneGap ? (getLang() === 'en' ? quartetSim.milestoneGap.gapTextEn : quartetSim.milestoneGap.gapTextPt) : '-',
      },
      dps: {
        before: dpsBefore,
        after: dpsAfter,
        deltaAbs: dpsDeltaAbs,
        deltaPct: dpsDeltaPct,
        wbDeltaAbs: wbDpsDeltaAbs,
        wbDeltaPct: wbDpsDeltaPct,
        wbMilestoneGap,
      },
      mathBreakdown: {
        before: evalBeforeRes.formulaBreakdown,
        after: afterEvalRes.formulaBreakdown,
      },
      currentTeamSlots,
      proposedTeamSlots,
      rosterCreatedCount: (quartetSim.roster || []).filter((h) => h.created).length,
      classCatalogCount: RAGNAIDLE_CLASSES.length,
      countsByCategory,
      groupedByCategory,
      fullTeamPackageIds,
      items: dedupedItems,
      skippedConflicts,
      uncreatedClasses: uncreatedList,
      formulaProvenance: FORMULA_PROVENANCE,
      generatedAt: new Date().toISOString(),
    };

    // Adaptive DPS -> Survival fallback pass (runs whenever local wipe/death occurred OR predicted wipe risk exceeds threshold)
    const survivalPlan = safeSection('adaptiveSurvival', () => buildAdaptiveSurvivalPlan(save, {
      mode,
      targetNum,
      dpsReport: report,
      quartetSim,
      invMap,
      equippedUids,
      freeGems,
      freeCards,
      currentMap,
      minRefine,
      baselineNet: equipPlan.baseline.netPerHour,
      gapBefore,
    }), {
      triggered: false,
      triggerReason: '',
      probableCause: null,
      safetyTargetPct: 25,
      dpsBefore: dpsAfter.modeDps,
      dpsAfter: dpsAfter.modeDps,
      dpsLostAbs: 0,
      dpsLostPct: 0,
      ehpBefore: afterEvalRes.teamEhp || 0,
      ehpAfter: afterEvalRes.teamEhp || 0,
      ehpGainPct: 0,
      wipeRiskBefore: afterEvalRes.wipeRiskPct || 0,
      wipeRiskAfter: afterEvalRes.wipeRiskPct || 0,
      proposedTeamSlots,
      swaps: [],
      fullPackageIds: [],
    });
    report.survivalPlan = survivalPlan;
    report.abyssState = mode === 'abismo'
      ? safeSection('abyssState', () => evaluateAbyssState(save, proposedMembersForAbyss(report, quartetSim)), null)
      : null;
    report.abyssSimulation = mode === 'abismo'
      ? safeSection('abyssSimulation', () => simulateAbyssNightmareMap(save, getAbyssMap(), getAbyssDifficulty(), proposedMembersForAbyss(report, quartetSim)), null)
      : null;
    report.bossProfile = getActiveContentBossProfile(mode);

    // Single source of truth for survival verdict across top badge, GAP, Why this team?, and Content Matrix
    const survivalVerdict = buildSurvivalVerdict({
      mode,
      afterEval: report.after,
      survivalPlan,
      abyssState: report.abyssState,
      quartetSim,
      save,
      targetNum,
    });
    report.survivalVerdict = survivalVerdict;
    report.survivalDecision = survivalVerdict;
    report.after.wipeRiskPct = survivalVerdict.wipeProbPct;
    report.whyReason = buildHumanWhyReason(mode, currentParty, bestMembers, evalBeforeRes, afterEvalRes, survivalVerdict);

    report.objectiveGap = safeSection('objectiveGap', () => computeObjectiveMilestoneGap(save, {
      mode,
      targetNum,
      dpsReport: report,
      quartetSim,
      survivalPlan,
      survivalVerdict,
      heroes,
      invMap,
    }), null);
    if (!survivalVerdict.survives && report.objectiveGap) {
      report.objectiveGap.ready = false;
    }

    if (!o.skipStateAssign) {
      report.extendedPlanning = safeSection('extendedPlanning', () => {
        const covilPhases = buildCovilThreePhasePlan(save, { objective: 'dps_first' });
        const abyssPlan = buildAbyssNightmarePlan(save, { objective: 'survival_adaptive' });
        const bossPlan = buildWorldAndGuildBossPlan(save, {});
        const deckRotation = buildDeckRotationPlan(save, { covilPhases, abyssPlan, bossPlan });
        const cardReleasePlan = buildCardReleaseAndSwapPlan(save, bestMembers.map((m) => m.heroId), { minRefineProtect: minRefine });
        return {
          covilPhases,
          abyssPlan,
          bossPlan,
          deckRotation,
          cardReleasePlan,
          partialSimulation: isPartialSimulationActive(),
        };
      }, null);
      report.actionablePlans = safeSection('actionablePlans', () => buildActionableUpgradePlans(save, report, { minRefineProtect: minRefine }), null);
      STATE.lastSimulation = report;
    }
    return report;
  }

  function buildSurvivalVerdict(ctx) {
    const o = ctx || {};
    const mode = BALANCE_CONFIG.modes[o.mode] ? o.mode : getMode();
    const wipeThresh = mode === 'torre' ? 20 : (mode === 'abismo' ? 25 : 30);
    const afterWipe = Math.round(num(o.afterEval ? o.afterEval.wipeRiskPct : 0, 0));
    const abyssState = o.abyssState || null;
    const sp = o.survivalPlan || null;
    const quartetSim = o.quartetSim || null;
    const abyssVerifyingDom = !!(abyssState && abyssState.liveVerdict === 'verifying_in_game');
    const abyssFailingDom = !!(abyssState && abyssState.liveVerdict === 'failing_paying_normal' && abyssState.difficulty !== 'normal');
    const spTriggered = !!(sp && sp.triggered);
    const wipeProbPct = Math.round(Math.max(
      afterWipe,
      spTriggered ? num(sp.wipeRiskBefore, afterWipe) : 0,
      abyssFailingDom ? 65 : 0
    ));
    const probableCause = (sp && sp.probableCause)
      || (quartetSim && quartetSim.hardGate && quartetSim.hardGate.probableCause)
      || null;
    const frontlineBreak = Boolean(
      (probableCause && probableCause.code === 'frontline_break')
      || (quartetSim && quartetSim.hardGate && quartetSim.hardGate.frontlineBreak)
    );
    const hardGateEnforced = Boolean(quartetSim && quartetSim.hardGate && quartetSim.hardGate.active);
    const survives = !abyssFailingDom && !spTriggered && wipeProbPct <= wipeThresh && !frontlineBreak;
    const phase = abyssVerifyingDom ? 'verifying' : (survives ? 'dps_first' : 'survival_first');

    let labelPt = '';
    let labelEn = '';
    let matrixBadgePt = '';
    let matrixBadgeEn = '';
    if (phase === 'verifying') {
      labelPt = 'Verificando a sua party no jogo…';
      labelEn = 'Verifying your party in game…';
      matrixBadgePt = 'Verificando';
      matrixBadgeEn = 'Verifying';
    } else if (phase === 'dps_first') {
      labelPt = `Sobrevivencia OK (wipe ${wipeProbPct}%) → foco em DPS`;
      labelEn = `Survival OK (wipe ${wipeProbPct}%) → DPS focus`;
      matrixBadgePt = 'DPS Máx';
      matrixBadgeEn = 'Max DPS';
    } else if (abyssFailingDom) {
      labelPt = `A party ainda nao aguenta — pagando como Normal (wipe ${wipeProbPct}%)`;
      labelEn = `Party cannot hold yet — paying as Normal (wipe ${wipeProbPct}%)`;
      matrixBadgePt = `Sobrev. (${wipeProbPct}%)`;
      matrixBadgeEn = `Surv. (${wipeProbPct}%)`;
    } else {
      labelPt = `Risco de wipe (${wipeProbPct}%)${frontlineBreak ? ' · Quebra de linha de frente' : ''} → priorizando Sobrevivencia`;
      labelEn = `Wipe risk (${wipeProbPct}%)${frontlineBreak ? ' · Frontline break' : ''} → prioritizing Survival`;
      matrixBadgePt = `Sobrev. (${wipeProbPct}%)`;
      matrixBadgeEn = `Surv. (${wipeProbPct}%)`;
    }

    return {
      mode,
      phase,
      survives,
      wipeProbPct,
      wipeRiskPct: wipeProbPct,
      thresholdPct: wipeThresh,
      frontlineBreak,
      hardGateEnforced,
      probableCause,
      labelPt,
      labelEn,
      matrixBadgePt,
      matrixBadgeEn,
    };
  }

  function proposedMembersForAbyss(report, quartetSim) {
    if (quartetSim && Array.isArray(quartetSim.top) && quartetSim.top[0] && Array.isArray(quartetSim.top[0].members)) {
      return quartetSim.top[0].members;
    }
    if (quartetSim && Array.isArray(quartetSim.currentParty)) return quartetSim.currentParty;
    return (report && Array.isArray(report.proposedTeamSlots)) ? report.proposedTeamSlots.filter((s) => s.created) : [];
  }

  // ---------------------- Objective "O que falta para passar" Milestone Gap
  function computeObjectiveMilestoneGap(save, ctx) {
    const o = ctx || {};
    const mode = BALANCE_CONFIG.modes[o.mode] ? o.mode : getMode();
    const live = STATE.liveContentState || readLiveContentState(save);
    const dpsReport = o.dpsReport || {};
    const sp = o.survivalPlan || { triggered: false };
    const sv = o.survivalVerdict || dpsReport.survivalVerdict || null;
    const heroes = Array.isArray(o.heroes) ? o.heroes : (Array.isArray(save && save.heroes) ? save.heroes : []);
    const invMap = o.invMap || INVENTORY_INDEX.map;
    const targetNum = Math.max(1, Math.round(num(o.targetNum, getTarget())));
    const boss = getActiveContentBossProfile(mode);
    const dpsAfter = num(dpsReport.dps && dpsReport.dps.after ? dpsReport.dps.after.modeDps : 0, 0);
    const ehpAfter = num(dpsReport.after ? dpsReport.after.teamEhp : 0, 0);
    const wipePct = sv ? Math.round(num(sv.wipeProbPct, 0)) : Math.round(num(dpsReport.after ? dpsReport.after.wipeRiskPct : 0, 0));

    let statusPt = '';
    let statusEn = '';
    let missingDpsAbs = 0;
    let missingEhpPct = 0;
    let missingMitigationPct = 0;
    let missingSustainPt = '';
    let missingSustainEn = '';
    let bossSummaryPt = '';
    let bossSummaryEn = '';

    if (boss) {
      const bName = getLang() === 'en' ? boss.nameEn : boss.namePt;
      bossSummaryPt = `${bName} · ${boss.elementLabelPt} · ${boss.raceLabelPt} · ${boss.sizeLabelPt} · Fraco: ${boss.weakLabelPt}`;
      bossSummaryEn = `${bName} · ${boss.elementLabelEn} · ${boss.raceLabelEn} · ${boss.sizeLabelEn} · Weak: ${boss.weakLabelEn}`;
      statusPt = `${BALANCE_CONFIG.modes[mode].labelPt}: ${bossSummaryPt}`;
      statusEn = `${BALANCE_CONFIG.modes[mode].labelEn}: ${bossSummaryEn}`;
      const tierGoal = Math.max(1200, targetNum * (mode === 'wb_morroc' ? 18000 : (mode === 'wb_freya' ? 22000 : 15000)));
      missingDpsAbs = Math.max(0, Math.round(tierGoal - dpsAfter));
    } else if (mode === 'torre') {
      const fl = live.torre.stuckFloor > 0 ? live.torre.stuckFloor : targetNum;
      statusPt = `Torre de Thanatos: ${live.torre.stuckFloor > 0 ? `travado no Andar ${fl}` : `Andar alvo ${fl}`}`;
      statusEn = `Thanatos Tower: ${live.torre.stuckFloor > 0 ? `stuck on Floor ${fl}` : `target Floor ${fl}`}`;
      if (wipePct > 20) {
        missingEhpPct = Math.max(10, Math.round((wipePct - 20) * 1.6));
        missingMitigationPct = Math.max(5, Math.round((wipePct - 20) * 0.45));
      }
      const dpsGoal = 8000 + fl * 950;
      missingDpsAbs = Math.max(0, Math.round(dpsGoal - dpsAfter));
    } else if (mode === 'abismo') {
      const dp = live.abismo.stuckDepth > 0 ? live.abismo.stuckDepth : targetNum;
      statusPt = `Abismo: ${live.abismo.hasWipeOrDeadHero ? `travado com wipe/morte na Camada ${dp}` : `Camada ${dp}`}`;
      statusEn = `Abyss: ${live.abismo.hasWipeOrDeadHero ? `stuck with wipe/death at Depth ${dp}` : `Depth ${dp}`}`;
      const effWipe = sp.triggered ? num(sp.wipeRiskBefore, wipePct) : wipePct;
      if (effWipe > 25 || live.abismo.hasWipeOrDeadHero) {
        missingEhpPct = Math.max(15, Math.round(Math.max(20, effWipe - 20) * 1.5));
        missingMitigationPct = Math.max(8, Math.round(Math.max(12, effWipe - 20) * 0.5));
      }
      const dpsGoal = 12000 + dp * 1400;
      missingDpsAbs = Math.max(0, Math.round(dpsGoal - dpsAfter));
    } else {
      statusPt = live.covil.statusLabelPt;
      statusEn = live.covil.statusLabelEn;
      const targetNet = Math.max(5000, targetNum * 8000);
      const curNet = num(dpsReport.after ? dpsReport.after.netPerHour : 0, 0);
      if (curNet < targetNet) missingDpsAbs = Math.round((targetNet - curNet) * 0.25);
    }

    const bestSlots = (dpsReport.proposedTeamSlots || []).filter((s) => s.created);
    const hasSup = bestSlots.some((s) => normalizeRole(s.role) === 'support');
    if (!hasSup && (mode === 'torre' || mode === 'abismo' || isWbLikeMode(mode))) {
      missingSustainPt = 'Inclua pelo menos 1 Suporte com cura/buff de grupo.';
      missingSustainEn = 'Include at least 1 Support with party heal/buff.';
    }

    // Check archetype floor 40 gaps on the 4 recommended heroes
    const archetypeFloorGaps = [];
    bestSlots.forEach((sl) => {
      const hIdx = heroes.findIndex((h, i) => getHeroId(h, i) === sl.heroId);
      if (hIdx < 0) return;
      const arch = evaluateHeroArchetype(heroes[hIdx], hIdx, invMap, save);
      if (arch && !arch.floorMet) {
        archetypeFloorGaps.push({
          heroName: sl.name,
          archetypeName: getLang() === 'en' ? arch.nameEn : arch.namePt,
          statKey: String(arch.statKey || '').toUpperCase(),
          currentVal: num(arch.statVal, 0),
          neededPts: Math.max(1, 40 - num(arch.statVal, 0)),
        });
      }
    });

    const probableCause = (sv && sv.probableCause) ? sv.probableCause : ((sp.triggered && sp.probableCause) ? sp.probableCause : null);
    const svOk = sv ? !!sv.survives : true;
    const ready = svOk && missingDpsAbs === 0 && missingEhpPct === 0 && missingMitigationPct === 0 && !missingSustainPt && archetypeFloorGaps.length === 0;
    const partsPt = [];
    const partsEn = [];
    if (missingDpsAbs > 0) { partsPt.push(`+${fmtInt(missingDpsAbs)} DPS/s`); partsEn.push(`+${fmtInt(missingDpsAbs)} DPS/s`); }
    if (missingEhpPct > 0) { partsPt.push(`+${missingEhpPct}% EHP`); partsEn.push(`+${missingEhpPct}% EHP`); }
    if (missingMitigationPct > 0) { partsPt.push(`+${missingMitigationPct}% mitigacao/res.`); partsEn.push(`+${missingMitigationPct}% mitigation/res.`); }
    if (archetypeFloorGaps.length > 0) {
      partsPt.push(`${archetypeFloorGaps.length} heroi(s) abaixo do piso 40`);
      partsEn.push(`${archetypeFloorGaps.length} hero(es) below floor 40`);
    }

    return {
      mode,
      statusPt,
      statusEn,
      ready,
      missingDpsAbs,
      missingEhpPct,
      missingMitigationPct,
      missingSustainPt,
      missingSustainEn,
      archetypeFloorGaps,
      probableCause,
      bossSummaryPt,
      bossSummaryEn,
      ehpAfter,
      summaryPt: ready ? 'Pronto para o marco atual!' : `Falta: ${partsPt.join(' · ') || 'ajuste fino'}`,
      summaryEn: ready ? 'Ready for current milestone!' : `Missing: ${partsEn.join(' · ') || 'fine tuning'}`,
    };
  }

  // ------------------------ Death-Cause Classifier & Adaptive Survival Pass
  const DEATH_CAUSE_META = {
    frontline_break: {
      labelPt: 'Quebra de linha de frente',
      labelEn: 'Frontline break',
      advicePt: 'Falta Tank/escudo (leftHand), VIT ou guard_mastery para segurar o aggro inicial.',
      adviceEn: 'Missing Tank/shield (leftHand), VIT, or guard_mastery to hold initial aggro.',
    },
    sustain_heal_gap: {
      labelPt: 'Falta de sustain / cura',
      labelEn: 'Sustain / healing gap',
      advicePt: 'Inclua Suporte com cura/buff de grupo (AB_HEALPARTY, AB_EPICLESIS, PA_GOSPEL) ou mais CDR/buff_pot.',
      adviceEn: 'Add Support with party heal/buff (AB_HEALPARTY, AB_EPICLESIS, PA_GOSPEL) or more CDR/buff_pot.',
    },
    magic_elemental: {
      labelPt: 'Dano magico / elemental',
      labelEn: 'Magic / elemental damage',
      advicePt: 'MDEF ou resistencia elemental baixa. Priorize pecas/cartas/gemas de MDEF e res. elemental.',
      adviceEn: 'Low MDEF or elemental resistance. Prioritize MDEF and elemental res gear/cards/gems.',
    },
    dot_bleed: {
      labelPt: 'DoT / sangramento continuo',
      labelEn: 'Sustained DoT / bleed',
      advicePt: 'Baixa reducao geral (red_geral / dmg_red). Troque primeiro pecas de baixo ganho DPS por mitigacao percentual.',
      adviceEn: 'Low flat/pct mitigation (red_geral / dmg_red). Swap lowest DPS-margin slots for % reduction first.',
    },
    burst_physical: {
      labelPt: 'Burst fisico alto',
      labelEn: 'High physical burst',
      advicePt: 'HP/DEF insuficientes para o pico de dano fisico. Adicione hp_pct, DEF, dmg_red e VIT com menor perda de DPS.',
      adviceEn: 'Insufficient HP/DEF for incoming physical spikes. Add hp_pct, DEF, dmg_red, and VIT with minimal DPS loss.',
    },
  };

  function classifyDeathCause(save, mode, targetNum, recentEvents, teamMembers, invMap) {
    const events = Array.isArray(recentEvents) ? recentEvents : [];
    const list = Array.isArray(teamMembers) ? teamMembers.filter(Boolean) : [];
    const failures = events.filter((e) => e && (e.outcome === 'death' || e.outcome === 'wipe' || e.outcome === 'timeout'));
    const explicit = failures.slice().reverse().find((e) => e.causeHint && e.causeHint !== 'auto' && DEATH_CAUSE_META[e.causeHint]);

    const tankCount = list.filter((m) => normalizeRole(m.role) === 'tank').length;
    const supportCount = list.filter((m) => normalizeRole(m.role) === 'support').length;
    const hasHeal = list.some((m) => m.hasHealSkill || m.hasPartyBuff);
    const hasShield = list.some((m) => m.hasShield);
    const avgDef = list.length ? list.reduce((a, m) => a + num(m.def, 0), 0) / list.length : 0;
    const avgMdef = list.length ? list.reduce((a, m) => a + num(m.mdef, 0), 0) / list.length : 0;
    const avgRed = list.length ? list.reduce((a, m) => a + num(m.redGeralPct, 0) + num(m.dmgRedPct, 0), 0) / list.length : 0;
    const avgGuard = list.length ? list.reduce((a, m) => a + num(m.guardMastery, 0), 0) / list.length : 0;
    const avgEleRes = list.length ? list.reduce((a, m) => a + num(m.eleResPct, 0), 0) / list.length : 0;
    const hasTimeout = failures.some((e) => e.outcome === 'timeout');

    let code = 'burst_physical';
    let confidence = 'medium';
    let source = 'heuristic_model';
    let evidencePt = `DEF media ${Math.round(avgDef)} · MDEF media ${Math.round(avgMdef)} · red/dmg_red ${Math.round(avgRed)}%`;
    let evidenceEn = `Avg DEF ${Math.round(avgDef)} · Avg MDEF ${Math.round(avgMdef)} · red/dmg_red ${Math.round(avgRed)}%`;

    if (explicit) {
      code = explicit.causeHint;
      confidence = 'high';
      source = explicit.source || 'user_logged';
      evidencePt = source === 'save_v3' ? 'Reportado pelo save v3 local' : 'Informado localmente no registro de wipe';
      evidenceEn = source === 'save_v3' ? 'Reported by local v3 save' : 'Logged locally in wipe tracker';
    } else if (tankCount === 0 || (!hasShield && avgGuard < 5 && (mode === 'abismo' || mode === 'torre'))) {
      code = 'frontline_break';
      evidencePt = `${tankCount} Tank(s), escudo=${hasShield ? 'sim' : 'nao'}, guard_mastery=${Math.round(avgGuard)}`;
      evidenceEn = `${tankCount} Tank(s), shield=${hasShield ? 'yes' : 'no'}, guard_mastery=${Math.round(avgGuard)}`;
    } else if (supportCount === 0 || !hasHeal || hasTimeout) {
      code = 'sustain_heal_gap';
      evidencePt = `${supportCount} Suporte(s), cura/buff=${hasHeal ? 'sim' : 'nao'}${hasTimeout ? ', timeout detectado' : ''}`;
      evidenceEn = `${supportCount} Support(s), heal/buff=${hasHeal ? 'yes' : 'no'}${hasTimeout ? ', timeout detected' : ''}`;
    } else if (avgMdef < avgDef * 0.72 || avgEleRes < 15) {
      code = 'magic_elemental';
      evidencePt = `MDEF (${Math.round(avgMdef)}) abaixo de DEF (${Math.round(avgDef)}) / res. elem. ${Math.round(avgEleRes)}%`;
      evidenceEn = `MDEF (${Math.round(avgMdef)}) below DEF (${Math.round(avgDef)}) / elem. res ${Math.round(avgEleRes)}%`;
    } else if (avgRed < 15) {
      code = 'dot_bleed';
      evidencePt = `Reducao percentual total (red_geral + dmg_red) baixa: ${Math.round(avgRed)}%`;
      evidenceEn = `Low combined % mitigation (red_geral + dmg_red): ${Math.round(avgRed)}%`;
    }

    const meta = DEATH_CAUSE_META[code] || DEATH_CAUSE_META.burst_physical;
    return {
      code,
      labelPt: meta.labelPt,
      labelEn: meta.labelEn,
      advicePt: meta.advicePt,
      adviceEn: meta.adviceEn,
      evidencePt,
      evidenceEn,
      confidence,
      source,
    };
  }

  function scoreItemDefensiveValue(item, slot, causeCode) {
    if (!item || typeof item !== 'object') return 0;
    const parsed = extractItemStatsAndConfidence(item).stats;
    const awkMul = 1 + getItemAwakening(item) * num(BALANCE_CONFIG.archetypes.awakeningPerStar, 0.08);
    const hp = num(parsed.hp, 0) * awkMul;
    const hpPct = num(parsed.hp_pct, 0) * awkMul;
    const def = num(parsed.def, 0) * awkMul;
    const mdef = num(parsed.mdef, 0) * awkMul;
    const vit = num(parsed.vit, 0) * awkMul;
    const redGeral = num(parsed.red_geral, 0) * awkMul;
    const dmgRed = (num(parsed.dmg_red, 0) + num(parsed.dmgred, 0)) * awkMul;
    const guard = num(parsed.guard_mastery, 0) * awkMul;
    const buffPot = num(parsed.buff_pot, 0) * awkMul;
    const cdr = num(parsed.cdr, 0) * awkMul;
    let eleRes = 0;
    Object.keys(parsed).forEach((pk) => {
      if (/^(res_|ele_res|elem_res)/.test(pk)) eleRes += num(parsed[pk], 0) * awkMul;
    });
    const refDef = getItemRefine(item) * (slot === 'armor' || slot === 'leftHand' || slot === 'garment' || slot === 'shoes' ? 8 : 3);
    const shieldBonus = slot === 'leftHand' ? 45 : 0;

    let wDef = 2.0, wMdef = 2.0, wHpPct = 24, wRed = 30, wGuard = 28, wEle = 22, wVit = 9, wSup = 8;
    if (causeCode === 'magic_elemental') { wMdef = 4.2; wEle = 46; wRed = 28; }
    else if (causeCode === 'dot_bleed') { wRed = 52; wHpPct = 30; wSup = 18; }
    else if (causeCode === 'frontline_break') { wGuard = 48; wVit = 16; wDef = 3.2; wHpPct = 30; }
    else if (causeCode === 'sustain_heal_gap') { wSup = 34; wHpPct = 26; wRed = 26; }
    else { wDef = 3.8; wHpPct = 32; wRed = 34; }

    return Math.round(
      hp * 0.08 + hpPct * wHpPct + def * wDef + mdef * wMdef + vit * wVit
      + (redGeral + dmgRed) * wRed + guard * wGuard + eleRes * wEle
      + (buffPot + cdr) * wSup + refDef + shieldBonus
    );
  }

  function buildAdaptiveSurvivalPlan(save, ctx) {
    const mode = ctx.mode;
    const targetNum = ctx.targetNum;
    const dpsReport = ctx.dpsReport;
    const quartetSim = ctx.quartetSim;
    const invMap = ctx.invMap || INVENTORY_INDEX.map;
    const equippedUids = ctx.equippedUids || collectEquippedUids(save);
    const minRefine = num(ctx.minRefine, getMinRefineProtect());
    const currentMap = ctx.currentMap || '';
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];

    const dpsMembers = (quartetSim.top && quartetSim.top[0] && Array.isArray(quartetSim.top[0].members))
      ? quartetSim.top[0].members
      : (quartetSim.currentParty || []);
    const dpsEval = evaluateFormationMetrics(dpsMembers, mode, targetNum, null, 'dps_first');
    const dpsBefore = Math.max(0, num(dpsReport.dps && dpsReport.dps.after ? dpsReport.dps.after.modeDps : dpsEval.teamModeDps, dpsEval.teamModeDps));
    const ehpBefore = Math.max(1, num(dpsEval.teamEhp, 1));
    const wipeRiskBefore = num(dpsEval.wipeRiskPct, 0);

    const recentModeEvents = getCombatTelemetry(mode);
    const failures = recentModeEvents.filter((e) => e && (e.outcome === 'death' || e.outcome === 'wipe' || e.outcome === 'timeout'));
    const hasLoggedFailure = failures.length > 0;
    const defaultThreshold = mode === 'torre' ? 20 : (mode === 'abismo' ? 25 : 40);
    // Calibrate empirical wipe risk floor when the player actually wiped/died locally
    // (the static threat formula may underestimate specific boss mechanics/bursts).
    const effectiveWipeBefore = hasLoggedFailure
      ? Math.max(wipeRiskBefore, Math.min(92, 42 + failures.length * 10))
      : wipeRiskBefore;
    const abyssStateNow = mode === 'abismo' ? evaluateAbyssState(save, dpsMembers) : null;
    const abyssTriggered = !!(abyssStateNow && (abyssStateNow.ruleWipeFlag || (abyssStateNow.liveVerdict === 'failing_paying_normal' && abyssStateNow.difficulty !== 'normal')));
    const triggered = hasLoggedFailure || abyssTriggered || (mode === 'abismo' && wipeRiskBefore > 25) || (mode === 'torre' && wipeRiskBefore > 20);
    const safetyTargetPct = hasLoggedFailure ? Math.min(15, defaultThreshold) : defaultThreshold;

    const emptyResult = {
      triggered: false,
      triggerReason: '',
      probableCause: null,
      safetyTargetPct,
      dpsBefore,
      dpsAfter: dpsBefore,
      dpsLostAbs: 0,
      dpsLostPct: 0,
      ehpBefore,
      ehpAfter: ehpBefore,
      ehpGainPct: 0,
      wipeRiskBefore: Math.round(effectiveWipeBefore),
      wipeRiskAfter: Math.round(effectiveWipeBefore),
      proposedTeamSlots: dpsReport.proposedTeamSlots || [],
      swaps: [],
      fullPackageIds: [],
    };
    if (!triggered) return emptyResult;

    const probableCause = classifyDeathCause(save, mode, targetNum, recentModeEvents, dpsMembers, invMap);
    const triggerReason = hasLoggedFailure
      ? L(`${failures.length} morte(s)/wipe(s) registrada(s) em ${BALANCE_CONFIG.modes[mode].labelPt}`, `${failures.length} death(s)/wipe(s) logged in ${BALANCE_CONFIG.modes[mode].labelEn}`)
      : L(`Risco previsto de wipe alto (${Math.round(effectiveWipeBefore)}% > meta ${safetyTargetPct}%)`, `Predicted wipe risk high (${Math.round(effectiveWipeBefore)}% > target ${safetyTargetPct}%)`);

    // Gather defensive reallocation candidates ranked by LOWEST marginal DPS loss per % EHP gained
    const cands = [];
    const freeEquip = [];
    invMap.forEach((meta, uid) => {
      if (equippedUids.has(uid)) return;
      if (!classifyItemSafety(meta.item, minRefine).eligible) return;
      freeEquip.push(meta);
    });

    const usedUids = new Set();
    const usedGemUids = new Set();
    const usedCardUids = new Set();
    for (let bi = 0; bi < dpsMembers.length; bi++) {
      const m = dpsMembers[bi];
      const h = m.heroIndex;
      const hero = heroes[h];
      if (!hero || !isHeroCreated(hero)) continue;
      const heroId = getHeroId(hero, h);
      const heroName = String(hero.name || hero.job || `Hero #${h + 1}`);

      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const cur = resolveEquipEntry(hero, slot, invMap);
        if (cur.item && !classifyItemSafety(cur.item, minRefine).eligible) continue;
        const curDef = cur.item ? scoreItemDefensiveValue(cur.item, slot, probableCause.code) : 0;
        const curOff = cur.item ? scoreItemForHero(hero, h, cur.item, slot, currentMap, save).score : 0;

        let best = null;
        for (let i = 0; i < freeEquip.length; i++) {
          const fm = freeEquip[i];
          if (usedUids.has(fm.uid)) continue;
          if (!itemMatchesSlot(fm.item, slot)) continue;
          const nextDef = scoreItemDefensiveValue(fm.item, slot, probableCause.code);
          const defGain = nextDef - curDef;
          if (defGain <= 12) continue;
          const nextOff = scoreItemForHero(hero, h, fm.item, slot, currentMap, save).score;
          const dpsLossPctRaw = Math.max(0, ((curOff - nextOff) / Math.max(1, curOff + 100)) * 6);
          const ehpGainEstPct = Math.max(1.5, Math.min(40, (defGain / Math.max(100, curDef + 160)) * 28));
          const ratio = Math.max(0.2, dpsLossPctRaw) / ehpGainEstPct;
          if (!best || ratio < best.ratio) {
            best = { fm, defGain, dpsLossPctRaw, ehpGainEstPct, ratio };
          }
        }
        if (best) {
          usedUids.add(best.fm.uid);
          const dpsLostEst = Math.round(dpsBefore * (best.dpsLossPctRaw / 100));
          const svItemId = getCanonicalItemId(best.fm.item);
          cands.push({
            id: `surv:equip:${h}:${slot}:${best.fm.uid}`,
            category: 'equip',
            kind: 'single_slot',
            heroIndex: h,
            heroId,
            heroName,
            slotKey: slot,
            nativeSlotKey: cur.nativeKey,
            fromUid: cur.uid || null,
            fromLabel: formatItemLabel(cur.item),
            toUid: best.fm.uid,
            toItemId: svItemId,
            transferSource: {
              kind: 'inventory',
              ownerHeroId: '',
              ownerHeroName: '',
              slotKey: slot,
              uid: String(best.fm.uid || ''),
              itemId: svItemId,
              exclusive: true,
              validated: Boolean(best.fm.uid),
            },
            toLabel: formatItemLabel(best.fm.item),
            costZeny: computeSwapCostZeny(cur.item, best.fm.item),
            costSummary: L('Troca defensiva (minima perda DPS)', 'Defensive swap (min DPS loss)'),
            dpsLostAbs: dpsLostEst,
            dpsLostPct: Number(best.dpsLossPctRaw.toFixed(1)),
            ehpGainPct: Number(best.ehpGainEstPct.toFixed(1)),
            efficiencyRatio: best.ratio,
            netGainDeltaPerHour: 0,
            netGainDeltaPct: 0,
            estimatedGainLabel: `-${fmtInt(dpsLostEst)} DPS/s · +${best.ehpGainEstPct.toFixed(1)}% EHP`,
            confidence: 'medium',
            confidenceScore: 0.78,
            unmappedFields: [],
            saveSeq: STATE.saveSeq,
            worldEpoch: STATE.worldEpoch,
            executableImmediate: true,
            autoEquip: false,
          });
        }
      }

      // Defensive gems & cards from inventory (deduplicated per uid)
      const freeGems = Array.isArray(ctx.freeGems) ? ctx.freeGems : [];
      if (freeGems.length) {
        const bestGem = freeGems
          .filter((g) => !usedGemUids.has(g.uid))
          .map((g) => ({ g, dv: scoreItemDefensiveValue(g.item, 'armor', probableCause.code) }))
          .sort((a, b) => b.dv - a.dv)[0];
        if (bestGem && bestGem.dv > 0) {
          usedGemUids.add(bestGem.g.uid);
          const ehpG = Math.min(14, Math.max(2.5, bestGem.dv / 25));
          const dpsL = Math.round(dpsBefore * 0.008);
          cands.push({
            id: `surv:gem:${h}:${bestGem.g.uid}`,
            category: 'gems',
            heroIndex: h,
            heroId,
            heroName,
            slotKey: 'armor',
            fromUid: null,
            fromLabel: L('Slot defensivo / ofensivo', 'Current gem slot'),
            toUid: bestGem.g.uid,
            toItemId: getCanonicalItemId(bestGem.g.item),
            transferSource: {
              kind: 'inventory',
              ownerHeroId: '',
              ownerHeroName: '',
              slotKey: 'armor',
              uid: String(bestGem.g.uid || ''),
              itemId: getCanonicalItemId(bestGem.g.item),
              exclusive: true,
              validated: Boolean(bestGem.g.uid),
            },
            toLabel: formatItemLabel(bestGem.g.item),
            costZeny: 0,
            costSummary: L('1 gema defensiva livre', '1 free defensive gem'),
            dpsLostAbs: dpsL,
            dpsLostPct: 0.8,
            ehpGainPct: Number(ehpG.toFixed(1)),
            efficiencyRatio: 0.8 / ehpG,
            netGainDeltaPerHour: 0,
            netGainDeltaPct: 0,
            estimatedGainLabel: `-${fmtInt(dpsL)} DPS/s · +${ehpG.toFixed(1)}% EHP`,
            confidence: 'medium',
            confidenceScore: 0.72,
            unmappedFields: ['gem.removalCost'],
            saveSeq: STATE.saveSeq,
            worldEpoch: STATE.worldEpoch,
            executableImmediate: true,
            autoEquip: false,
          });
        }
      }

      const freeCards = Array.isArray(ctx.freeCards) ? ctx.freeCards : [];
      if (freeCards.length) {
        const bestCard = freeCards
          .filter((cd) => !usedCardUids.has(cd.uid) && isCardCompatibleWithSlot(cd.item, 'armor'))
          .map((cd) => ({ cd, dv: scoreItemDefensiveValue(cd.item, 'armor', probableCause.code) }))
          .sort((a, b) => b.dv - a.dv)[0];
        if (bestCard && bestCard.dv > 0) {
          usedCardUids.add(bestCard.cd.uid);
          const ehpG = Math.min(18, Math.max(3.0, bestCard.dv / 22));
          const dpsL = Math.round(dpsBefore * 0.012);
          cands.push({
            id: `surv:card:${h}:${bestCard.cd.uid}`,
            category: 'cards',
            heroIndex: h,
            heroId,
            heroName,
            slotKey: 'armor',
            fromUid: null,
            fromLabel: L('Carta atual', 'Current card'),
            toUid: bestCard.cd.uid,
            toItemId: getCanonicalItemId(bestCard.cd.item),
            transferSource: {
              kind: 'inventory',
              ownerHeroId: '',
              ownerHeroName: '',
              slotKey: 'armor',
              uid: String(bestCard.cd.uid || ''),
              itemId: getCanonicalItemId(bestCard.cd.item),
              exclusive: true,
              validated: Boolean(bestCard.cd.uid),
            },
            toLabel: formatItemLabel(bestCard.cd.item),
            costZeny: 25000,
            costSummary: L('25.000 zeny (troca de carta)', '25,000 zeny (card swap)'),
            dpsLostAbs: dpsL,
            dpsLostPct: 1.2,
            ehpGainPct: Number(ehpG.toFixed(1)),
            efficiencyRatio: 1.2 / ehpG,
            netGainDeltaPerHour: 0,
            netGainDeltaPct: 0,
            estimatedGainLabel: `-${fmtInt(dpsL)} DPS/s · +${ehpG.toFixed(1)}% EHP`,
            confidence: 'medium',
            confidenceScore: 0.70,
            unmappedFields: ['card.removalCost'],
            saveSeq: STATE.saveSeq,
            worldEpoch: STATE.worldEpoch,
            executableImmediate: true,
            autoEquip: false,
          });
        }
      }

      // Minimal attribute shift toward VIT/DEF/MDEF (preserves archetype floor 40 note)
      if (normalizeRole(m.role) !== 'tank') {
        const ehpG = probableCause.code === 'magic_elemental' ? 10.0 : 12.0;
        const dpsL = Math.round(dpsBefore * 0.025);
        cands.push({
          id: `surv:stat:${h}:${probableCause.code}`,
          category: 'stats',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: 'stats',
          fromUid: null,
          fromLabel: L('Distribuicao DPS maxima', 'Max DPS stat spread'),
          toUid: null,
          toLabel: probableCause.code === 'magic_elemental'
            ? L('Mover excesso p/ INT/VIT (mantenha piso >=40)', 'Shift excess to INT/VIT (keep floor >=40)')
            : L('Mover excesso p/ VIT/DEF (mantenha piso >=40)', 'Shift excess to VIT/DEF (keep floor >=40)'),
          costZeny: 0,
          costSummary: L('Reajuste de atributos', 'Stat reallocation'),
          dpsLostAbs: dpsL,
          dpsLostPct: 2.5,
          ehpGainPct: ehpG,
          efficiencyRatio: 2.5 / ehpG,
          netGainDeltaPerHour: 0,
          netGainDeltaPct: 0,
          estimatedGainLabel: `-${fmtInt(dpsL)} DPS/s · +${ehpG.toFixed(1)}% EHP`,
          confidence: 'medium',
          confidenceScore: 0.75,
          unmappedFields: ['stats.respecCost'],
          saveSeq: STATE.saveSeq,
          worldEpoch: STATE.worldEpoch,
          executableImmediate: true,
          autoEquip: false,
        });
      }
    }

    // Optional single-slot formation swap if frontline_break / sustain_heal_gap needs a Tank/Support from created roster
    let proposedMembers = dpsMembers.slice();
    const roster = Array.isArray(quartetSim.roster) ? quartetSim.roster.filter((x) => x.created) : [];
    const curIds = new Set(dpsMembers.map((x) => x.heroId));
    const needRole = probableCause.code === 'frontline_break'
      ? 'tank'
      : (probableCause.code === 'sustain_heal_gap' ? 'support' : '');
    if (needRole && !dpsMembers.some((x) => normalizeRole(x.role) === needRole)) {
      const benchCand = roster
        .filter((x) => !curIds.has(x.heroId) && normalizeRole(x.role) === needRole)
        .sort((a, b) => num(b.survival, 0) - num(a.survival, 0))[0];
      if (benchCand) {
        const dropTarget = dpsMembers
          .slice()
          .sort((a, b) => num(a.burst, 0) - num(b.burst, 0))[0];
        if (dropTarget) {
          const altTeam = dpsMembers.map((x) => x.heroId === dropTarget.heroId ? benchCand : x);
          const altEval = evaluateFormationMetrics(altTeam, mode, targetNum, null, 'survival_adaptive');
          const dpsLostAbs = Math.max(0, dpsBefore - num(altEval.teamModeDps, 0));
          const dpsLostPct = dpsBefore > 0 ? (dpsLostAbs / dpsBefore) * 100 : 0;
          const ehpGainEst = Math.max(8, (((num(altEval.teamEhp, ehpBefore) - ehpBefore) / Math.max(1, ehpBefore)) * 100));
          cands.push({
            id: `surv:char:${dropTarget.heroId}:${benchCand.heroId}`,
            category: 'characters',
            heroIndex: 0,
            heroId: 'party_4',
            heroName: L('Grupo (4 herois)', 'Party (4 heroes)'),
            slotKey: 'party4',
            fromUid: null,
            fromLabel: `${dropTarget.name} [${dropTarget.role}]`,
            toUid: null,
            toPartyNames: altTeam.map((x) => x.name),
            toLabel: `${benchCand.name} [${benchCand.role}]`,
            costZeny: 0,
            costSummary: L('Substituicao minima no time', 'Minimal party substitution'),
            dpsLostAbs,
            dpsLostPct: Number(dpsLostPct.toFixed(1)),
            ehpGainPct: Number(ehpGainEst.toFixed(1)),
            efficiencyRatio: Math.max(0.2, dpsLostPct) / Math.max(1, ehpGainEst),
            netGainDeltaPerHour: 0,
            netGainDeltaPct: 0,
            estimatedGainLabel: `-${fmtInt(dpsLostAbs)} DPS/s · +${ehpGainEst.toFixed(1)}% EHP`,
            confidence: 'medium',
            confidenceScore: 0.80,
            unmappedFields: [],
            saveSeq: STATE.saveSeq,
            worldEpoch: STATE.worldEpoch,
            executableImmediate: true,
            autoEquip: false,
            _altTeam: altTeam,
          });
        }
      }
    }

    // Sort by minimum DPS lost per % EHP gained
    cands.sort((a, b) => a.efficiencyRatio - b.efficiencyRatio);

    const chosen = [];
    let curWipe = effectiveWipeBefore;
    let totalDpsLostAbs = 0;
    let totalEhpGainPct = 0;
    for (let i = 0; i < cands.length && chosen.length < 8; i++) {
      if (chosen.length >= 1 && curWipe <= safetyTargetPct) break;
      const c = cands[i];
      if (c._altTeam) {
        proposedMembers = c._altTeam;
      }
      const cleanSwap = Object.assign({}, c);
      delete cleanSwap._altTeam;
      chosen.push(cleanSwap);
      totalDpsLostAbs += num(c.dpsLostAbs, 0);
      totalEhpGainPct += num(c.ehpGainPct, 0);
      curWipe = Math.max(2, effectiveWipeBefore - totalEhpGainPct * 0.95);
    }

    const dpsAfter = Math.max(0, dpsBefore - totalDpsLostAbs);
    const dpsLostPct = dpsBefore > 0 ? (totalDpsLostAbs / dpsBefore) * 100 : 0;
    const ehpAfter = Math.round(ehpBefore * (1 + totalEhpGainPct / 100));
    const dedupSwapsRes = deduplicateAndAnnotateSimItems(chosen);
    const survEvalAfter = evaluateFormationMetrics(proposedMembers, mode, targetNum, null, 'survival_adaptive');
    const proposedTeamSlots = proposedMembers.map((m, idx) => {
      const hb = survEvalAfter.heroBreakdown[idx] || { effectiveModeDps: 0, effectiveWbDps: 0, supportBuffPct: 0 };
      return {
        slotNum: idx + 1,
        created: true,
        eligibleForImmediateSwap: true,
        heroId: m.heroId,
        name: m.name,
        role: normalizeRole(m.role),
        classId: m.classId || '',
        dpsEst: hb.effectiveModeDps,
        wbDpsEst: hb.effectiveWbDps,
        supportBuffPct: hb.supportBuffPct || 0,
      };
    });

    return {
      triggered: true,
      triggerReason,
      probableCause,
      safetyTargetPct,
      dpsBefore,
      dpsAfter,
      dpsLostAbs: totalDpsLostAbs,
      dpsLostPct: Number(dpsLostPct.toFixed(1)),
      ehpBefore,
      ehpAfter,
      ehpGainPct: Number(totalEhpGainPct.toFixed(1)),
      wipeRiskBefore: Math.round(effectiveWipeBefore),
      wipeRiskAfter: Math.round(Math.min(effectiveWipeBefore, curWipe)),
      proposedTeamSlots,
      swaps: dedupSwapsRes.dedupedItems,
      skippedConflicts: dedupSwapsRes.skippedConflicts,
      fullPackageIds: dedupSwapsRes.dedupedItems.map((s) => s.id),
    };
  }

  function deduplicateAndAnnotateSimItems(rawItems) {
    const list = Array.isArray(rawItems) ? rawItems : [];
    const gainScoreOf = (it) => {
      if (!it || typeof it !== 'object') return 0;
      return Math.max(
        num(it.estimatedDpsDelta, 0),
        num(it.netGainDeltaPerHour, 0),
        num(it.netGainDeltaPct, 0) * 1000
      );
    };
    // Reserve UIDs by HIGHEST GAIN first so e.g. Steel_Chonchon_Card goes to the best slot before generating residual conflict
    const indexed = list
      .map((it, idx) => ({ it, idx, gain: gainScoreOf(it) }))
      .filter((entry) => entry.it && typeof entry.it === 'object');
    indexed.sort((a, b) => {
      if (b.gain !== a.gain) return b.gain - a.gain;
      return a.idx - b.idx;
    });

    const claimedUids = new Map();
    const claimedTransferSources = new Map();
    const claimedItemIds = new Map();
    const dedupedIndexed = [];
    const skippedConflicts = [];

    for (let i = 0; i < indexed.length; i++) {
      const { it, idx } = indexed[i];
      const slotLbl = humanSlotLabel(it.slotKey);
      const isItemTransfer = it.category === 'equip' || it.category === 'gems' || it.category === 'cards';
      const originPt = it.fromHeroName ? `Heroi: ${it.fromHeroName}` : (isItemTransfer ? 'Banco/Inv.' : 'Ficha atual');
      const originEn = it.fromHeroName ? `Hero: ${it.fromHeroName}` : (isItemTransfer ? 'Bank/Inv.' : 'Current sheet');
      const destPt = `${it.heroName} (${slotLbl})`;
      const destEn = `${it.heroName} (${slotLbl})`;
      const transferPt = `${originPt} -> ${destPt}`;
      const transferEn = `${originEn} -> ${destEn}`;

      const uidsToClaim = [];
      if (it.toUid !== undefined && it.toUid !== null && String(it.toUid) !== '') uidsToClaim.push(String(it.toUid));
      if (it.toUid2 !== undefined && it.toUid2 !== null && String(it.toUid2) !== '') uidsToClaim.push(String(it.toUid2));

      const tsList = [];
      if (isPlainObject(it.transferSource)) tsList.push(it.transferSource);
      if (isPlainObject(it.transferSource2)) tsList.push(it.transferSource2);

      const itemIdsToClaim = [];
      if (isItemTransfer) {
        const rawId1 = String(it.toItemId || it.itemId || it.aegis || '').trim();
        const rawId2 = String(it.toItemId2 || '').trim();
        if (rawId1) {
          itemIdsToClaim.push({ id: rawId1, ts: isPlainObject(it.transferSource) ? it.transferSource : null });
        } else if (it.toLabel) {
          const fallbackMatch = String(it.toLabel).match(/^([A-Za-z][A-Za-z0-9_]{3,})/);
          if (fallbackMatch) itemIdsToClaim.push({ id: fallbackMatch[1], ts: isPlainObject(it.transferSource) ? it.transferSource : null });
        }
        if (rawId2) {
          itemIdsToClaim.push({ id: rawId2, ts: isPlainObject(it.transferSource2) ? it.transferSource2 : null });
        }
      }

      const makeTransferKey = (ts) => {
        if (!ts) return '';
        const kind = String(ts.kind || 'inventory');
        const owner = String(ts.ownerHeroId || ts.ownerHeroName || 'bank');
        const idPart = String(ts.uid || ts.itemId || '');
        if (!idPart) return '';
        // For inventory/bank items, omit destination slotKey so two slots claiming the same item collide!
        if (kind === 'inventory' || owner === 'bank') {
          return `inventory:bank:${idPart}`;
        }
        const sk = String(ts.slotKey || '');
        return `${kind}:${owner}:${sk}:${idPart}`;
      };

      const syntheticUidRe = /^(inv_)?(gem|card)_\d+$/i;
      const isExclusiveValidated = (ts) => Boolean(
        ts
        && ts.exclusive === true
        && ts.validated === true
        && ts.uid
        && String(ts.uid).trim() !== ''
        && !syntheticUidRe.test(String(ts.uid).trim())
      );

      let conflict = null;
      // 1) Duplicate physical UID
      for (let u = 0; u < uidsToClaim.length; u++) {
        const uidKey = uidsToClaim[u];
        if (claimedUids.has(uidKey)) {
          const prev = claimedUids.get(uidKey);
          conflict = {
            type: 'duplicate_uid',
            uid: uidKey,
            itemId: itemIdsToClaim[0] ? itemIdsToClaim[0].id : '',
            prev,
            reasonPt: `Conflito de UID (${uidKey}): ja atribuido a ${prev.heroName} (${humanSlotLabel(prev.slotKey)})`,
            reasonEn: `UID conflict (${uidKey}): already assigned to ${prev.heroName} (${humanSlotLabel(prev.slotKey)})`,
          };
          break;
        }
      }

      // 2) Duplicate transferSource
      if (!conflict) {
        for (let t = 0; t < tsList.length; t++) {
          const tKey = makeTransferKey(tsList[t]);
          if (tKey && claimedTransferSources.has(tKey)) {
            const prev = claimedTransferSources.get(tKey);
            conflict = {
              type: 'duplicate_transfer_source',
              uid: String(tsList[t].uid || ''),
              itemId: String(tsList[t].itemId || ''),
              prev,
              reasonPt: `Conflito de transferSource (${tKey}): ja reservado por ${prev.heroName} (${humanSlotLabel(prev.slotKey)})`,
              reasonEn: `transferSource conflict (${tKey}): already reserved by ${prev.heroName} (${humanSlotLabel(prev.slotKey)})`,
            };
            break;
          }
        }
      }

      // 3) Duplicate itemId / shield without distinct exclusive validated transferSource
      if (!conflict && isItemTransfer) {
        for (let m = 0; m < itemIdsToClaim.length; m++) {
          const entry = itemIdsToClaim[m];
          const keyLower = entry.id.toLowerCase();
          if (!claimedItemIds.has(keyLower)) continue;
          const prevClaims = claimedItemIds.get(keyLower);
          const curOk = isExclusiveValidated(entry.ts);
          for (let p = 0; p < prevClaims.length; p++) {
            const pc = prevClaims[p];
            const prevOk = isExclusiveValidated(pc.ts);
            const distinctPhysical = curOk && prevOk && String(entry.ts.uid) !== String(pc.ts.uid);
            if (!distinctPhysical) {
              const kindPt = it.category === 'cards' ? 'carta' : (it.category === 'gems' ? 'gema' : 'item/escudo');
              const kindEn = it.category === 'cards' ? 'Card' : (it.category === 'gems' ? 'Gem' : 'Item/shield');
              conflict = {
                type: 'duplicate_item_without_exclusive_source',
                uid: entry.ts && entry.ts.uid ? String(entry.ts.uid) : (uidsToClaim[0] || ''),
                itemId: entry.id,
                prev: pc,
                reasonPt: `Conflito de ${kindPt} (${entry.id}): ja atribuido a ${pc.heroName} (${humanSlotLabel(pc.slotKey)}) sem transferSource exclusivo validado`,
                reasonEn: `${kindEn} conflict (${entry.id}): already assigned to ${pc.heroName} (${humanSlotLabel(pc.slotKey)}) without exclusive validated transferSource`,
              };
              break;
            }
          }
          if (conflict) break;
        }
      }

      if (conflict) {
        skippedConflicts.push({
          id: it.id,
          uid: conflict.uid,
          itemId: conflict.itemId,
          conflictType: conflict.type,
          category: it.category,
          heroName: it.heroName,
          slotKey: it.slotKey,
          toLabel: it.toLabel,
          originPt,
          originEn,
          destPt,
          destEn,
          claimedByHero: conflict.prev.heroName,
          claimedBySlot: conflict.prev.slotKey,
          reasonPt: conflict.reasonPt,
          reasonEn: conflict.reasonEn,
        });
        continue;
      }

      for (let u = 0; u < uidsToClaim.length; u++) {
        claimedUids.set(uidsToClaim[u], { heroName: it.heroName, slotKey: it.slotKey, category: it.category });
      }
      for (let t = 0; t < tsList.length; t++) {
        const tKey = makeTransferKey(tsList[t]);
        if (tKey) claimedTransferSources.set(tKey, { heroName: it.heroName, slotKey: it.slotKey, category: it.category });
      }
      for (let m = 0; m < itemIdsToClaim.length; m++) {
        const keyLower = itemIdsToClaim[m].id.toLowerCase();
        if (!claimedItemIds.has(keyLower)) claimedItemIds.set(keyLower, []);
        claimedItemIds.get(keyLower).push({
          heroName: it.heroName,
          slotKey: it.slotKey,
          category: it.category,
          ts: itemIdsToClaim[m].ts,
        });
      }

      dedupedIndexed.push({ idx, item: Object.assign({}, it, { originPt, originEn, destPt, destEn, transferPt, transferEn }) });
    }

    dedupedIndexed.sort((a, b) => a.idx - b.idx);
    const dedupedItems = dedupedIndexed.map((entry) => entry.item);
    return { dedupedItems, skippedConflicts };
  }

  function resolveFreshnessOrigin(mode, liveOpt) {
    const live = liveOpt || STATE.liveContentState;
    if (!live) return 'preset';
    let rawSrc = 'preset';
    if (mode === 'guild_boss') rawSrc = (live.guildBoss && live.guildBoss.source) || 'preset';
    else if (mode === 'torre') rawSrc = (live.torre && live.torre.source) || 'preset';
    else if (mode === 'abismo') rawSrc = (live.abismo && live.abismo.source) || 'preset';
    else if (mode === 'covil') rawSrc = (live.covil && live.covil.source) || 'preset';
    else rawSrc = live.worldBossSource || 'preset';
    if (rawSrc === 'save_v3' || rawSrc === 'dom' || rawSrc === 'manual') return 'save/DOM';
    if (rawSrc === 'public_get' || rawSrc === 'cache') return 'wiki-cache';
    return 'preset';
  }

  function formatSecondsAgo(tsMs) {
    if (!tsMs || !Number.isFinite(tsMs) || tsMs <= 0) {
      return { pt: 'agora', en: 'just now' };
    }
    const sec = Math.max(0, Math.round((Date.now() - tsMs) / 1000));
    if (sec < 2) return { pt: 'agora', en: 'just now' };
    if (sec < 60) return { pt: `ha ${sec}s`, en: `${sec}s ago` };
    const min = Math.floor(sec / 60);
    return { pt: `ha ${min}m`, en: `${min}m ago` };
  }

  function getFreshnessSummary(modeOpt) {
    const mode = modeOpt || getMode();
    const ts = STATE.lastRefreshAt || STATE.lastReadAt || 0;
    const ago = formatSecondsAgo(ts);
    const changedModesCount = Object.keys(STATE.lastRefreshChangedModes || {}).filter((k) => STATE.lastRefreshChangedModes[k]).length;
    return {
      origin: resolveFreshnessOrigin(mode, STATE.liveContentState),
      saveSeq: STATE.saveSeq,
      worldEpoch: STATE.worldEpoch,
      updatedAt: ts,
      agoPt: ago.pt,
      agoEn: ago.en,
      pulsing: Date.now() < (STATE.pulseUntil || 0),
      changedHero: !!STATE.lastRefreshChangedHero,
      changedModesCount,
      refreshCount: STATE.lastRefreshCount || 0,
    };
  }

  function recordRefreshSnapshot(sim, matrix, isManualRefresh) {
    const now = Date.now();
    const mode = getMode();
    const gb = STATE.liveContentState && STATE.liveContentState.guildBoss;
    const heroTeamIds = (sim && Array.isArray(sim.proposedTeamSlots))
      ? sim.proposedTeamSlots.filter((s) => s.created).map((s) => s.heroId).join(',')
      : '';
    const heroDps = (sim && sim.dps && sim.dps.after) ? sim.dps.after.modeDps : 0;
    const heroPkg = (sim && Array.isArray(sim.fullTeamPackageIds)) ? sim.fullTeamPackageIds.length : 0;
    const heroSig = `${mode}|${STATE.saveSeq}|${STATE.worldEpoch}|${heroDps}|${heroTeamIds}|${heroPkg}|${gb ? gb.typeId : ''}|${getAbyssMap()}|${getAbyssDifficulty()}`;
    const changedHero = !!(STATE.lastHeroSig && STATE.lastHeroSig !== heroSig);
    STATE.lastHeroSig = heroSig;

    const changedModes = {};
    const nextModeSigs = {};
    if (matrix && Array.isArray(matrix.rows)) {
      for (let i = 0; i < matrix.rows.length; i++) {
        const r = matrix.rows[i];
        const sig = r.rowSig || `${(r.teamIds || []).join('|')}|${r.dpsAfter}|${r.wipeRiskPct}|${r.pendingChangesCount}`;
        nextModeSigs[r.mode] = sig;
        if (STATE.lastMatrixModeSigs[r.mode] && STATE.lastMatrixModeSigs[r.mode] !== sig) {
          changedModes[r.mode] = true;
        }
      }
      STATE.lastMatrixModeSigs = nextModeSigs;
    }

    STATE.lastRefreshAt = now;
    STATE.lastRefreshSource = resolveFreshnessOrigin(mode, STATE.liveContentState);
    STATE.lastRefreshChangedHero = changedHero || !!isManualRefresh;
    STATE.lastRefreshChangedModes = changedModes;
    STATE.lastRefreshCount = (STATE.lastRefreshCount || 0) + 1;
    if (changedHero || Object.keys(changedModes).length > 0 || isManualRefresh) {
      STATE.pulseUntil = now + 2600;
    }
    return getFreshnessSummary(mode);
  }

  // ---------------------------- Real-Time 4-Content Ranking Matrix
  const contentMatrixCache = new Map();

  function buildContentMatrix(save, opts) {
    if (!save) return { cacheKey: '', computedAt: new Date().toISOString(), rows: [], freshness: getFreshnessSummary(getMode()) };
    const o = opts || {};
    const activeMode = getMode();
    const target = String(o.target !== undefined ? o.target : getTarget());
    const cacheKey = `${getProfileId()}|${STATE.saveSeq}|${STATE.worldEpoch}|${activeMode}|${target}|${getRoleLocksHash()}|${getCombatTelemetrySig()}|${getLiveContentSig()}|${getAbyssMap()}|${getAbyssDifficulty()}|${getGuildBossOverride()}`;
    if (!o.force && contentMatrixCache.has(cacheKey)) {
      const cached = contentMatrixCache.get(cacheKey);
      return Object.assign({}, cached, { freshness: getFreshnessSummary(activeMode) });
    }

    const modeOrder = CONTENT_MODE_ORDER;
    const rawRows = modeOrder.map((mKey) => {
      const mCfg = BALANCE_CONFIG.modes[mKey];
      const sim = buildDetailedSimulationReport(save, { mode: mKey, target, force: !!o.force, skipStateAssign: true });
      const sp = sim.survivalPlan || { triggered: false, dpsAfter: 0, wipeRiskAfter: 0 };
      const sv = sim.survivalVerdict || null;
      const slots = (sim.proposedTeamSlots || []).filter((s) => s.created);
      const teamIds = slots.map((s) => s.heroId);
      const teamIdsSig = teamIds.slice().sort().join('|');
      const dpsAfter = sim.dps && sim.dps.after ? sim.dps.after.modeDps : 0;
      const wipeRiskPct = sv ? sv.wipeProbPct : Math.round(num(sim.after && sim.after.wipeRiskPct, 0));
      const survTrig = sv ? !sv.survives : !!sp.triggered;
      const pendingChangesCount = (sim.fullTeamPackageIds || []).length;
      return {
        mode: mKey,
        labelPt: mCfg.labelPt,
        labelEn: mCfg.labelEn,
        target,
        strategyPt: sim.strategy ? sim.strategy.pt : '-',
        strategyEn: sim.strategy ? sim.strategy.en : '-',
        teamIds,
        teamIdsSig,
        teamNames: slots.map((s) => s.name),
        teamRoles: slots.map((s) => normalizeRole(s.role)),
        dpsBefore: sim.dps && sim.dps.before ? sim.dps.before.modeDps : 0,
        dpsAfter,
        dpsDeltaPct: sim.dps ? num(sim.dps.deltaPct, 0) : 0,
        wipeRiskPct,
        survivalVerdict: sv,
        survivalTriggered: survTrig,
        survivalDpsAfter: sp.triggered ? num(sp.dpsAfter, 0) : dpsAfter,
        survivalWipeAfter: wipeRiskPct,
        recommendedPlan: survTrig ? 'survival' : 'dps',
        pendingChangesCount,
        rowSig: `${teamIdsSig}|${dpsAfter}|${wipeRiskPct}|${pendingChangesCount}`,
      };
    });

    const activeRow = rawRows.find((r) => r.mode === activeMode) || rawRows[0] || null;
    const activeNamesById = {};
    if (activeRow) {
      for (let i = 0; i < activeRow.teamIds.length; i++) activeNamesById[activeRow.teamIds[i]] = activeRow.teamNames[i];
    }

    const rows = rawRows.map((row) => {
      const isActiveMode = row.mode === activeMode;
      const dpsDeltaVsActiveAbs = activeRow ? (row.dpsAfter - activeRow.dpsAfter) : 0;
      const dpsDeltaVsActivePct = (activeRow && activeRow.dpsAfter > 0)
        ? ((row.dpsAfter - activeRow.dpsAfter) / activeRow.dpsAfter) * 100
        : 0;
      const sameTeamAsActive = !!(activeRow && row.teamIdsSig === activeRow.teamIdsSig);
      let teamReasonPt = 'Modo ativo atual';
      let teamReasonEn = 'Current active mode';
      if (!isActiveMode) {
        if (sameTeamAsActive) {
          teamReasonPt = 'Mesmo quarteto do modo ativo (melhor combinacao atual do roster)';
          teamReasonEn = 'Same quartet as active mode (best available roster combo)';
        } else {
          const addedNames = [];
          for (let i = 0; i < row.teamIds.length; i++) {
            if (!activeNamesById[row.teamIds[i]]) addedNames.push(row.teamNames[i]);
          }
          const who = addedNames.length ? `+${addedNames.join('/')}: ` : '';
          if (row.survivalTriggered) {
            teamReasonPt = `${who}Troca p/ sobrevivencia/wipe`;
            teamReasonEn = `${who}Swap for survival/wipe`;
          } else if (isWbLikeMode(row.mode)) {
            teamReasonPt = `${who}Hypercarry 1 DPS + 3 Sup no Boss`;
            teamReasonEn = `${who}Hypercarry 1 DPS + 3 Sup on Boss`;
          } else if (row.mode === 'abismo') {
            teamReasonPt = `${who}Regra especial do Abismo`;
            teamReasonEn = `${who}Abyss special rule`;
          } else {
            teamReasonPt = `${who}Maior DPS liquido neste modo`;
            teamReasonEn = `${who}Higher net DPS in this mode`;
          }
        }
      }
      return Object.assign({}, row, {
        isActiveMode,
        dpsDeltaVsActiveAbs,
        dpsDeltaVsActivePct,
        sameTeamAsActive,
        teamReasonPt,
        teamReasonEn,
        changedSinceLastRefresh: !!(STATE.lastRefreshChangedModes && STATE.lastRefreshChangedModes[row.mode]),
      });
    });

    const matrix = { cacheKey, computedAt: new Date().toISOString(), activeMode, rows, freshness: getFreshnessSummary(activeMode) };
    if (contentMatrixCache.size >= 8) {
      contentMatrixCache.delete(contentMatrixCache.keys().next().value);
    }
    contentMatrixCache.set(cacheKey, matrix);
    STATE.lastContentMatrix = matrix;
    return matrix;
  }

  function updateExecutionProgress(stageIndex, stageTotal, pct, labelPt, labelEn, processedItems, totalItems, status) {
    const clampedPct = Math.max(0, Math.min(100, Math.round(num(pct, 0))));
    const entry = {
      active: status === 'running',
      status: status || 'running',
      stageIndex: num(stageIndex, 1),
      stageTotal: num(stageTotal, 4),
      pct: clampedPct,
      labelPt: String(labelPt || ''),
      labelEn: String(labelEn || ''),
      processedItems: num(processedItems, 0),
      totalItems: num(totalItems, 0),
      ts: Date.now(),
    };
    STATE.executionProgress = entry;
    if (!Array.isArray(STATE.lastProgressTrace)) STATE.lastProgressTrace = [];
    STATE.lastProgressTrace.push(Object.assign({}, entry));
    if (STATE.lastProgressTrace.length > 24) STATE.lastProgressTrace.shift();
    if (!STATE.disposed && document && document.body && document.getElementById(ROOT_ID)) {
      safeSection('renderProgress', renderNow);
    }
    return entry;
  }

  function scheduleClearExecutionProgress(delayMs) {
    const id = setTimeout(() => {
      ACTIVE_TIMEOUTS.delete(id);
      if (STATE.executionProgress && STATE.executionProgress.status !== 'running') {
        STATE.executionProgress = null;
        scheduleRender();
      }
    }, delayMs || 2200);
    ACTIVE_TIMEOUTS.add(id);
  }

  function applyPartyAtomicAndAutoEquip(opts) {
    if (!STATE.save || STATE.disposed) {
      return { ok: false, reason: 'no_active_save', okCount: 0, failedCount: 0 };
    }
    // Always evaluate full 6-domain package in exact safe order: characters -> equip -> gems -> cards -> skills -> stats
    const o = opts || {};
    return executeScopedCategories(
      ['characters', 'equip', 'gems', 'cards', 'skills', 'stats'],
      { label: o.trigger || 'apply_party_atomic', forceFullPackage: true, directUserClick: o.directUserClick !== false }
    );
  }

  function executeScopedCategories(categories, scopeOpts) {
    if (!STATE.save) {
      showToast(L('Nenhum save v3 ativo encontrado.', 'No active v3 save found.'), 'warn');
      return { ok: false, reason: 'no_active_save', scopedCount: 0, okCount: 0 };
    }
    const cats = Array.isArray(categories) ? categories : [];
    const catSet = new Set(cats);
    const o = scopeOpts || {};
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget() });
    STATE.lastSimulation = sim;
    const scopedItems = (Array.isArray(sim.items) ? sim.items : []).filter(
      (it) => it && catSet.has(it.category) && it.executableImmediate !== false
    );
    if (!scopedItems.length) {
      showToast(
        L('Nenhuma mudanca pendente neste escopo.', 'No pending changes in this scope.'),
        'warn'
      );
      scheduleRender();
      return { ok: true, scopedCount: 0, okCount: 0, failedCount: 0, pendingInGameCount: 0 };
    }

    const autoApplyNow = !getManualChecklistMode() && (isAutoApplyActive() || o.directUserClick === true);
    if (!autoApplyNow) {
      let queued = 0;
      for (let i = 0; i < scopedItems.length; i++) {
        const it = scopedItems[i];
        if (!STATE.queue.some((q) => q.id === it.id)) {
          STATE.queue.push(Object.assign({}, it, { autoEquip: false, queuedAt: new Date().toISOString() }));
          queued++;
        }
      }
      STATE.pendingFullTeamConfirm = true;
      STATE.activeTab = 'queue';
      lsSet(STORAGE_KEYS.activeTab, 'queue');
      postApprovalState();
      showToast(
        L(`${queued} acao(oes) enviada(s) para a Fila. Ative "Permitir auto-equipar / aplicar" ou confirme na Fila.`, `${queued} action(s) added to Queue. Enable "Allow auto-equip / apply" or confirm in Queue.`),
        'ok'
      );
      scheduleRender();
      return { ok: true, scopedCount: scopedItems.length, queued, autoExecuted: false, okCount: 0, failedCount: 0 };
    }

    const prevQueue = STATE.queue.slice();
    const scopedIdSet = new Set(scopedItems.map((x) => x.id));
    STATE.queue = scopedItems.map((it) => Object.assign({}, it, { autoEquip: true, queuedAt: new Date().toISOString() }));
    const execRes = executeApprovalBatchAtomic();
    STATE.queue = execRes.ok
      ? prevQueue.filter((q) => !scopedIdSet.has(q.id))
      : prevQueue;
    if (STATE.save) {
      STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget(), force: true }), null);
      STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
    }
    postApprovalState();
    scheduleRender();
    return Object.assign({ scopedCount: scopedItems.length, autoExecuted: true, scopeLabel: o.label || cats.join(',') }, execRes);
  }

  function queueFullTeamSwapPackage(planType) {
    if (!STATE.save) {
      showToast(L('Nenhum save v3 ativo encontrado.', 'No active v3 save found.'), 'warn');
      return { queued: 0, totalInQueue: STATE.queue.length };
    }
    const useSurvival = planType === 'survival';
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget() });
    STATE.lastSimulation = sim;
    let queued = 0;

    const autoApplyNow = !getManualChecklistMode() && (isAutoApplyActive() || o.directUserClick === true);
    if (useSurvival && sim.survivalPlan && Array.isArray(sim.survivalPlan.swaps) && sim.survivalPlan.swaps.length > 0) {
      const swaps = sim.survivalPlan.swaps;
      for (let i = 0; i < swaps.length; i++) {
        const it = swaps[i];
        if (!it || it.executableImmediate === false) continue;
        if (!STATE.queue.some((q) => q.id === it.id)) {
          STATE.queue.push(Object.assign({}, it, { autoEquip: autoApplyNow, queuedAt: new Date().toISOString() }));
          queued++;
        }
      }
    } else {
      const ids = Array.isArray(sim.fullTeamPackageIds) ? sim.fullTeamPackageIds : [];
      for (let i = 0; i < ids.length; i++) {
        const it = sim.items.find((x) => x.id === ids[i]);
        if (!it || it.executableImmediate === false) continue;
        if (!STATE.queue.some((q) => q.id === it.id)) {
          STATE.queue.push(Object.assign({}, it, { autoEquip: autoApplyNow, queuedAt: new Date().toISOString() }));
          queued++;
        }
      }
    }
    if (queued === 0 && STATE.queue.length === 0) {
      showToast(
        L(
          'Seu time atual ja esta otimizado.',
          'Your current team is already optimized.'
        ),
        'warn'
      );
      scheduleRender();
      return { queued: 0, totalInQueue: 0 };
    }
    if (autoApplyNow) {
      const execRes = executeApprovalBatchAtomic();
      postApprovalState();
      scheduleRender();
      return Object.assign({ queued, totalInQueue: STATE.queue.length, autoExecuted: true }, execRes);
    }
    STATE.pendingFullTeamConfirm = true;
    STATE.activeTab = 'queue';
    lsSet(STORAGE_KEYS.activeTab, 'queue');
    postApprovalState();
    showToast(
      L(
        `Pacote ${useSurvival ? 'de Sobrevivencia' : 'do Time Completo'} pronto (${STATE.queue.length} etapa(s)). Confirme na Fila de Aprovacao.`,
        `${useSurvival ? 'Survival Plan' : 'Full Team'} package ready (${STATE.queue.length} step(s)). Confirm in the Approval Queue.`
      ),
      'ok'
    );
    scheduleRender();
    return { queued, totalInQueue: STATE.queue.length };
  }

  function enqueueSimulationItem(itemId) {
    const sim = STATE.lastSimulation || (STATE.save ? buildDetailedSimulationReport(STATE.save) : null);
    if (!sim) return false;
    const it = sim.items.find((x) => x.id === itemId);
    if (!it || it.executableImmediate === false) return false;
    if (STATE.queue.some((q) => q.id === it.id)) return false;
    STATE.queue.push(Object.assign({}, it, { autoEquip: false, queuedAt: new Date().toISOString() }));
    postApprovalState();
    showToast(L('Item enviado para a Fila de Aprovacao.', 'Item added to Approval Queue.'), 'ok');
    scheduleRender();
    return true;
  }

  function enqueueSimulationBatch(categoryFilter) {
    const sim = STATE.lastSimulation || (STATE.save ? buildDetailedSimulationReport(STATE.save) : null);
    if (!sim) return 0;
    const filter = categoryFilter && categoryFilter !== 'all' ? categoryFilter : null;
    let added = 0;
    for (let i = 0; i < sim.items.length; i++) {
      const it = sim.items[i];
      if (filter && it.category !== filter) continue;
      if (it.executableImmediate === false) continue;
      if (!STATE.queue.some((q) => q.id === it.id)) {
        STATE.queue.push(Object.assign({}, it, { autoEquip: false, queuedAt: new Date().toISOString() }));
        added++;
      }
    }
    postApprovalState();
    showToast(
      added > 0
        ? L(`${added} simulacao(oes) enviada(s) para a Fila.`, `${added} simulation(s) added to Queue.`)
        : L('Nenhuma melhoria relevante encontrada agora.', 'No significant upgrade found right now.'),
      added > 0 ? 'ok' : 'warn'
    );
    scheduleRender();
    return added;
  }

  function executeSingleApprovalItemAtomic(actionId) {
    const idx = STATE.queue.findIndex((q) => q.id === actionId);
    if (idx < 0 || STATE.approvalRunning) return { ok: false, reason: 'not_found_or_busy' };
    const single = STATE.queue[idx];
    const rest = STATE.queue.filter((_, i) => i !== idx);
    STATE.queue = [single];
    const res = executeApprovalBatchAtomic();
    STATE.queue = res.ok ? rest : [single].concat(rest);
    postApprovalState();
    scheduleRender();
    return res;
  }

  function getLastExecLogStorageKey() {
    return `${STORAGE_KEYS.lastExecLogPrefix}${getProfileId()}`;
  }

  function recordExecutionLog(execLog) {
    STATE.lastExecutionLog = execLog;
    EXECUTION_LOG_RING.push(execLog);
    lsSet(getLastExecLogStorageKey(), execLog);
    return execLog;
  }

  function executeApprovalBatchAtomic() {
    if (!STATE.queue.length || STATE.approvalRunning) return { ok: false, reason: 'empty_or_busy' };
    STATE.approvalRunning = true;
    STATE.lastProgressTrace = [];
    const startedAt = new Date().toISOString();
    const saveSeqBefore = STATE.saveSeq;
    const worldEpochBefore = STATE.worldEpoch;
    const backupKey = getSaveBackupStorageKey();
    const batch = STATE.queue.slice();
    const anyAutoDispatch = batch.some((act) => !getManualChecklistMode() && (act.autoEquip === true || getAllowAutoApply()));
    const executionModeUsed = anyAutoDispatch ? 'dispatching_to_game' : 'readonly_sim';
    STATE.executionMode = executionModeUsed;
    updateExecutionProgress(1, 4, 15, 'Etapa 1/4: Validando e trocando formacao (4 herois)...', 'Stage 1/4: Validating and swapping party (4 heroes)...', 0, batch.length, 'running');
    postDesktop('approval_running', { running: true });
    scheduleRender();

    const isVetoReason = (r) => (
      r === 'matFav' || r === 'minRefineProtect' || r === 'aegis' || r === 'unidentified'
      || r === 'equipped_veto' || r === 'cand_veto' || r === 'schema_drift_block'
    );

    const makeAbortLog = (reasonCode, detailPt, detailEn, blockedByDrift) => {
      const vetoed = isVetoReason(reasonCode);
      const steps = batch.map((act) => ({
        id: act.id,
        category: act.category || 'equip',
        heroName: act.heroName,
        slotKey: act.slotKey,
        fromLabel: act.fromLabel,
        toLabel: act.toLabel,
        transferLabel: act.transferPt || `${act.fromLabel} -> ${act.toLabel}`,
        status: vetoed ? 'vetoed' : 'failed',
        statusCode: vetoed ? 'VETADO' : 'FALHOU',
        reasonCode,
        detailPt,
        detailEn,
      }));
      const execLog = {
        timestamp: startedAt,
        mode: getMode(),
        executionModeUsed,
        saveSeqBefore,
        worldEpochBefore,
        saveSeqAfter: STATE.saveSeq,
        worldEpochAfter: STATE.worldEpoch,
        backupKey,
        backupSaved: false,
        saveMutatedCount: 0,
        needsReload: false,
        appliedSummary: [],
        totalSteps: steps.length,
        okCount: 0,
        pendingInGameCount: 0,
        vetoedCount: vetoed ? steps.length : 0,
        failedCount: vetoed ? 0 : steps.length,
        blockedByConfidenceOrDriftCount: blockedByDrift ? steps.length : 0,
        steps,
      };
      recordExecutionLog(execLog);
      return execLog;
    };

    try {
      const fresh = readSaveReadOnly(true);
      if (!fresh.found || !fresh.save) {
        pushHistory({ kind: 'batch_abort', status: 'aborted', detail: 'no_active_save' });
        makeAbortLog('no_active_save', 'Abortado: save ativo nao encontrado', 'Aborted: active save not found', false);
        showToast(L('Abortado: save ativo nao encontrado.', 'Aborted: active save not found.'), 'err');
        return { ok: false, reason: 'no_active_save', executionLog: STATE.lastExecutionLog };
      }
      const save = fresh.save;
      const meta = extractSaveMeta(save);
      const invMap = flushInventoryIndexSync(save);
      const minRefine = getMinRefineProtect();
      const heroes = Array.isArray(save.heroes) ? save.heroes : [];
      const driftReport = STATE.lastDriftReport;

      // Full atomic pre-flight checks
      for (let i = 0; i < batch.length; i++) {
        const act = batch[i];
        if (act.worldEpoch !== null && meta.worldEpoch !== null && String(act.worldEpoch) !== String(meta.worldEpoch)) {
          STATE.queue = [];
          STATE.pendingFullTeamConfirm = false;
          pushHistory({ kind: 'batch_abort', status: 'aborted', detail: 'worldEpoch_mismatch' });
          makeAbortLog('worldEpoch_mismatch', 'Abortado: worldEpoch mudou', 'Aborted: worldEpoch changed', false);
          showToast(L('Lote abortado: worldEpoch mudou. Nada foi alterado.', 'Batch aborted: worldEpoch changed. Nothing modified.'), 'err');
          return { ok: false, reason: 'worldEpoch_mismatch', executionLog: STATE.lastExecutionLog };
        }
        if (act.autoEquip && driftReport && !driftReport.ok) {
          const targetMod = act.category === 'equip' ? 'equip' : 'save';
          if (driftReport.modulesAffected.includes(targetMod) || driftReport.modulesAffected.includes('schemaFingerprint')) {
            pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `schema_drift_block:${targetMod}` });
            makeAbortLog('schema_drift_block', 'Bloqueado por schema drift ativo', 'Blocked by active schema drift', true);
            showToast(L('Lote bloqueado: schema drift detectado no modulo alvo.', 'Batch blocked: schema drift detected on target module.'), 'err');
            return { ok: false, reason: 'schema_drift_block', executionLog: STATE.lastExecutionLog };
          }
        }
        const hero = heroes[act.heroIndex];
        if (act.category === 'equip' || !act.category) {
          if (!hero || !isHeroCreated(hero)) {
            pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `hero_unavailable:${act.heroIndex}` });
            makeAbortLog('hero_unavailable', 'Abortado: heroi indisponivel', 'Aborted: hero unavailable', false);
            showToast(L('Lote abortado: heroi indisponivel.', 'Batch aborted: hero unavailable.'), 'err');
            return { ok: false, reason: 'hero_unavailable', executionLog: STATE.lastExecutionLog };
          }
          const slotsToCheck = act.kind === 'acc_pair'
            ? [{ slot: 'acc1', from: act.fromUid, to: act.toUid }, { slot: 'acc2', from: act.fromUid2, to: act.toUid2 }]
            : [{ slot: act.slotKey, from: act.fromUid, to: act.toUid }];

          for (let k = 0; k < slotsToCheck.length; k++) {
            const sc = slotsToCheck[k];
            const cur = resolveEquipEntry(hero, sc.slot, invMap);
            if ((cur.uid || null) !== (sc.from || null)) {
              pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `slot_changed:${sc.slot}` });
              makeAbortLog('slot_changed', `Abortado: slot ${sc.slot} mudou`, `Aborted: slot ${sc.slot} changed`, false);
              showToast(L(`Lote abortado: slot ${sc.slot} mudou.`, `Batch aborted: slot ${sc.slot} changed.`), 'err');
              return { ok: false, reason: 'slot_changed', executionLog: STATE.lastExecutionLog };
            }
            if (cur.item) {
              const curS = classifyItemSafety(cur.item, minRefine);
              if (!curS.eligible) {
                pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `equipped_veto:${curS.vetoReason}` });
                makeAbortLog(curS.vetoReason, `Abortado: item protegido (${curS.vetoReason})`, `Aborted: protected item (${curS.vetoReason})`, false);
                showToast(L(`Lote abortado: item equipado protegido (${curS.vetoReason}).`, `Batch aborted: equipped item protected (${curS.vetoReason}).`), 'err');
                return { ok: false, reason: curS.vetoReason, executionLog: STATE.lastExecutionLog };
              }
            }
            let candItem = invMap.get(sc.to) ? invMap.get(sc.to).item : null;
            if (!candItem && sc.to) {
              for (let bh = 0; bh < heroes.length && !candItem; bh++) {
                const bHero = heroes[bh];
                if (!bHero || !isPlainObject(bHero.equip)) continue;
                for (let bs = 0; bs < CANONICAL_EQUIP_SLOTS.length; bs++) {
                  const bCur = resolveEquipEntry(bHero, CANONICAL_EQUIP_SLOTS[bs], invMap);
                  if (bCur.item && String(bCur.uid || '') === String(sc.to)) {
                    candItem = bCur.item;
                    break;
                  }
                }
              }
            }
            if (!candItem) {
              pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `cand_missing:${sc.to}` });
              makeAbortLog('cand_missing', 'Abortado: item candidato ausente', 'Aborted: candidate item missing', false);
              showToast(L('Lote abortado: item candidato ausente.', 'Batch aborted: candidate item missing.'), 'err');
              return { ok: false, reason: 'cand_missing', executionLog: STATE.lastExecutionLog };
            }
            const candS = classifyItemSafety(candItem, minRefine);
            if (!candS.eligible) {
              pushHistory({ kind: 'batch_abort', status: 'aborted', detail: `cand_veto:${candS.vetoReason}` });
              makeAbortLog(candS.vetoReason, `Abortado: candidato bloqueado (${candS.vetoReason})`, `Aborted: candidate blocked (${candS.vetoReason})`, false);
              showToast(L(`Lote abortado: candidato bloqueado (${candS.vetoReason}).`, `Batch aborted: candidate blocked (${candS.vetoReason}).`), 'err');
              return { ok: false, reason: candS.vetoReason, executionLog: STATE.lastExecutionLog };
            }
          }
        }
      }

      const baselineNet = estimatePartyNetGainPerHour(save, null, false).netPerHour;
      const expectedTotalDelta = batch.reduce((acc, a) => acc + num(a.netGainDeltaPerHour, 0), 0);

      let okCount = 0;
      let pendingInGameCount = 0;
      let vetoedCount = 0;
      let failedCount = 0;
      let blockedByConfidenceOrDriftCount = 0;
      let saveMutatedCount = 0;
      const appliedSummary = [];
      const steps = [];
      const expectedChecks = { equip: [], cards: [], gems: [], skills: [], stats: [] };
      const manualChecklistForced = getManualChecklistMode();
      const saveClone = JSON.parse(JSON.stringify(save));

      const isManualReason = (r) => (
        r === 'no_live_bridge' || r === 'unsupported_slot' || r === 'unsupported_category'
        || r === 'manual_gem_socket_missing' || r === 'manual_card_socket_missing'
        || r === 'manual_respec_required' || r === 'manual_skill_tree_required'
      );

      // Enforce strict card/UID deduplication right before mutating saveClone
      const batchDedup = deduplicateAndAnnotateSimItems(batch);
      const catRank = { characters: 0, equip: 1, gems: 2, cards: 3, skills: 4, stats: 5 };
      const executableBatch = batchDedup.dedupedItems.slice().sort((a, b) => (
        (catRank[a.category] !== undefined ? catRank[a.category] : 9) - (catRank[b.category] !== undefined ? catRank[b.category] : 9)
      ));
      for (let cfIdx = 0; cfIdx < batchDedup.skippedConflicts.length; cfIdx++) {
        const cf = batchDedup.skippedConflicts[cfIdx];
        vetoedCount++;
        steps.push({
          id: cf.id || `conflict:${cfIdx}`,
          category: cf.category || 'cards',
          heroName: cf.heroName || '-',
          slotKey: cf.slotKey || '-',
          fromLabel: '-',
          toLabel: cf.itemId || cf.uid || '-',
          transferLabel: cf.transferPt || '-',
          status: 'vetoed',
          statusCode: 'VETADO',
          reasonCode: 'duplicate_card_or_uid_conflict',
          detailPt: cf.reasonPt,
          detailEn: cf.reasonEn,
        });
        pushHistory({ kind: 'batch_dedup_veto', status: 'vetoed', detail: cf.reasonPt });
      }

      for (let i = 0; i < executableBatch.length; i++) {
        const act = executableBatch[i];
        const cat = String(act.category || 'equip');
        const stepPct = Math.min(92, 18 + Math.round(((i + 1) / Math.max(1, executableBatch.length)) * 72));
        if (cat === 'characters') {
          updateExecutionProgress(1, 4, Math.max(20, stepPct), 'Etapa 1/4: Trocando formacao (4 herois)...', 'Stage 1/4: Swapping party (4 heroes)...', i + 1, batch.length, 'running');
        } else if (cat === 'equip') {
          updateExecutionProgress(2, 4, Math.max(45, stepPct), 'Etapa 2/4: Equipando 10 slots & leftHand...', 'Stage 2/4: Equipping 10 slots & leftHand...', i + 1, batch.length, 'running');
        } else if (cat === 'gems' || cat === 'cards') {
          updateExecutionProgress(3, 4, Math.max(68, stepPct), 'Etapa 3/4: Aplicando cartas & gemas...', 'Stage 3/4: Applying cards & gems...', i + 1, batch.length, 'running');
        } else {
          updateExecutionProgress(4, 4, Math.max(85, stepPct), 'Etapa 4/4: Aplicando skills & atributos...', 'Stage 4/4: Applying skills & stats...', i + 1, batch.length, 'running');
        }
        const xferLbl = act.transferPt || `${act.fromLabel} -> ${act.toLabel}`;
        const allowThisAction = !manualChecklistForced && (act.autoEquip === true || getAllowAutoApply());
        if (!allowThisAction) {
          pendingInGameCount++;
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'pending_in_game',
            statusCode: 'MANUAL',
            reasonCode: manualChecklistForced ? 'manual_checklist_mode' : 'auto_equip_off',
            detailPt: manualChecklistForced
              ? 'Manual no jogo (Modo manual checklist ativo)'
              : 'Manual no jogo (ative "Permitir auto-equipar / aplicar")',
            detailEn: manualChecklistForced
              ? 'Manual in game (Manual checklist mode active)'
              : 'Manual in game (enable "Allow auto-equip / apply")',
          });
          pushHistory({ kind: 'guided_review', status: 'pending_in_game', detail: `${act.heroName} [${act.slotKey}] ${act.fromLabel} -> ${act.toLabel}` });
          continue;
        }

        let res = { executed: false, reason: 'use_save_v3' };
        if (getCachedGameEsmModule() && (cat === 'cards' || cat === 'gems')) {
          const allowedName = cat === 'cards' ? 'inv_socket_card' : 'gema_engastar';
          const esmAttempt = callGameAllowedAction(allowedName, {
            heroIndex: act.heroIndex,
            heroId: act.heroId,
            slot: act.nativeSlotKey || act.slotKey,
            fromUid: act.fromUid,
            toUid: act.toUid,
            itemId: act.toItemId,
            expectedWorldEpoch: act.worldEpoch,
          });
          if (esmAttempt.executed || esmAttempt.reason === 'combat_locked') {
            res = esmAttempt;
          }
        }
        if (!res.executed && res.reason !== 'combat_locked') {
          const prevHeroRef = Array.isArray(saveClone.heroes) ? saveClone.heroes[act.heroIndex] : null;
          // Capture prevUid(s) BEFORE mutating saveClone
          const preEquipEntries = [];
          let preCardUid = '';
          let preGemUid = '';
          if (prevHeroRef && cat === 'equip') {
            const preSlots = act.kind === 'acc_pair' ? ['acc1', 'acc2'] : [act.slotKey];
            preSlots.forEach((sk) => {
              const pe = resolveEquipEntry(prevHeroRef, sk, invMap);
              preEquipEntries.push({ slotKey: sk, nativeKey: pe.nativeKey || sk, prevUid: pe.uid ? String(pe.uid) : '' });
            });
          } else if (prevHeroRef && cat === 'cards') {
            const pe = resolveEquipEntry(prevHeroRef, act.slotKey, invMap);
            const eqObj = pe.item;
            const c0 = eqObj && Array.isArray(eqObj.cards) ? eqObj.cards[0] : null;
            preCardUid = c0 ? (typeof c0 === 'string' ? c0 : String(c0.uid || c0.id || '')) : '';
          } else if (prevHeroRef && cat === 'gems') {
            const pe = resolveEquipEntry(prevHeroRef, act.slotKey, invMap);
            const eqObj = pe.item;
            const g0 = eqObj && Array.isArray(eqObj.gems) ? eqObj.gems[0] : null;
            preGemUid = g0 ? (typeof g0 === 'string' ? g0 : String(g0.uid || g0.id || '')) : '';
          }
          res = applyActionToSaveV3Clone(saveClone, act, invMap, minRefine);
          if (res.executed) {
            saveMutatedCount++;
            const cHero = Array.isArray(saveClone.heroes) ? saveClone.heroes[act.heroIndex] : null;
            if (cat === 'equip') {
              if (act.kind === 'acc_pair') {
                const pe1 = preEquipEntries[0] || { slotKey: 'acc1', nativeKey: 'acc1', prevUid: '' };
                const pe2 = preEquipEntries[1] || { slotKey: 'acc2', nativeKey: 'acc2', prevUid: '' };
                if (act.toUid) expectedChecks.equip.push({ stepId: act.id, heroIndex: act.heroIndex, heroName: act.heroName, slotKey: 'acc1', nativeKey: pe1.nativeKey, prevUid: pe1.prevUid, expectedUid: String(act.toUid) });
                if (act.toUid2) expectedChecks.equip.push({ stepId: act.id, heroIndex: act.heroIndex, heroName: act.heroName, slotKey: 'acc2', nativeKey: pe2.nativeKey, prevUid: pe2.prevUid, expectedUid: String(act.toUid2) });
              } else {
                const pe0 = preEquipEntries[0] || { slotKey: act.slotKey, nativeKey: act.slotKey, prevUid: '' };
                expectedChecks.equip.push({ stepId: act.id, heroIndex: act.heroIndex, heroName: act.heroName, slotKey: act.slotKey, nativeKey: pe0.nativeKey, prevUid: pe0.prevUid, expectedUid: String(act.toUid || '') });
              }
            } else if (cat === 'cards') {
              const curE = cHero ? resolveEquipEntry(cHero, act.slotKey, invMap) : {};
              expectedChecks.cards.push({ stepId: act.id, heroIndex: act.heroIndex, heroName: act.heroName, slotKey: act.slotKey, nativeKey: curE.nativeKey || act.slotKey, prevUid: preCardUid, expectedUid: String(act.toUid || ''), expectedItemId: String(act.toItemId || '') });
            } else if (cat === 'gems') {
              const curE = cHero ? resolveEquipEntry(cHero, act.slotKey, invMap) : {};
              expectedChecks.gems.push({ stepId: act.id, heroIndex: act.heroIndex, heroName: act.heroName, slotKey: act.slotKey, nativeKey: curE.nativeKey || act.slotKey, prevUid: preGemUid, expectedUid: String(act.toUid || ''), expectedItemId: String(act.toItemId || '') });
            } else if (cat === 'skills' && cHero) {
              const skField = Object.prototype.hasOwnProperty.call(cHero, 'skillPoints') ? 'skillPoints' : (Object.prototype.hasOwnProperty.call(cHero, 'unspentSkillPoints') ? 'unspentSkillPoints' : '');
              const expectedLevels = (isPlainObject(cHero.loadout) && isPlainObject(cHero.loadout.levels))
                ? Object.assign({}, cHero.loadout.levels)
                : (isPlainObject(cHero.skills) ? Object.assign({}, cHero.skills) : null);
              expectedChecks.skills.push({
                stepId: act.id,
                heroIndex: act.heroIndex,
                heroName: act.heroName,
                expectedBranch: isPlainObject(cHero.loadout) && cHero.loadout.branch ? String(cHero.loadout.branch) : '',
                skField,
                expectedSkillPoints: skField ? num(cHero[skField], 0) : null,
                expectedLevels,
              });
            } else if (cat === 'stats' && cHero) {
              const statField = Object.prototype.hasOwnProperty.call(cHero, 'statPoints') ? 'statPoints'
                : (Object.prototype.hasOwnProperty.call(cHero, 'attributePoints') ? 'attributePoints'
                  : (Object.prototype.hasOwnProperty.call(cHero, 'freeStats') ? 'freeStats' : ''));
              const expectedStatSnapshot = isPlainObject(cHero.stats)
                ? ['str', 'agi', 'vit', 'int', 'dex', 'luk'].reduce((acc, sk) => {
                  if (cHero.stats[sk] !== undefined) acc[sk] = num(cHero.stats[sk], 0);
                  return acc;
                }, {})
                : null;
              expectedChecks.stats.push({
                stepId: act.id,
                heroIndex: act.heroIndex,
                heroName: act.heroName,
                statField,
                expectedStatPoints: statField ? num(cHero[statField], 0) : (isPlainObject(cHero.stats) ? num(cHero.stats.unspent, 0) : null),
                expectedStatSnapshot: expectedStatSnapshot && Object.keys(expectedStatSnapshot).length ? expectedStatSnapshot : null,
                expectedSArray: Array.isArray(cHero.s) && cHero.s.length >= 6 ? cHero.s.slice(0, 6) : null,
              });
            }
          }
        }

        if (res.executed) {
          okCount++;
          appliedSummary.push(`${act.heroName} · ${humanSlotLabel(act.slotKey)}: ${act.fromLabel} -> ${act.toLabel}`);
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'ok',
            statusCode: res.channel === 'save_v3' ? 'PENDING_READBACK' : 'APLICADO',
            reasonCode: res.reason,
            detailPt: res.channel === 'save_v3' ? 'Gravado — aguardando confirmacao de leitura' : 'Aplicado no jogo (bridge)',
            detailEn: res.channel === 'save_v3' ? 'Written — awaiting readback confirmation' : 'Applied in game (bridge)',
          });
          pushHistory({ kind: 'auto_equip', status: 'ok', detail: `${act.heroName} [${act.slotKey}] ${act.fromLabel} -> ${act.toLabel}` });
        } else if (res.isNoOp === true || res.reason === 'no_op_same_uid') {
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'no_op',
            statusCode: 'NO_OP',
            reasonCode: res.reason,
            detailPt: 'Sem alteracao (item ja estava no slot)',
            detailEn: 'No change (item already in slot)',
          });
          pushHistory({ kind: 'auto_equip', status: 'no_op', detail: `${act.heroName} [${act.slotKey}] (NO_OP)` });
        } else if (isVetoReason(res.reason)) {
          vetoedCount++;
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'vetoed',
            statusCode: 'VETADO',
            reasonCode: res.reason,
            detailPt: `Vetado por protecao (${res.reason})`,
            detailEn: `Vetoed by protection (${res.reason})`,
          });
          pushHistory({ kind: 'auto_equip', status: 'vetoed', detail: `${act.heroName} [${act.slotKey}] (${res.reason})` });
        } else if (isManualReason(res.reason)) {
          pendingInGameCount++;
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'pending_in_game',
            statusCode: 'MANUAL',
            reasonCode: res.reason,
            detailPt: `Manual no jogo (${res.reason})`,
            detailEn: `Manual in game (${res.reason})`,
          });
          pushHistory({ kind: 'auto_equip', status: 'pending_in_game', detail: `${act.heroName} [${act.slotKey}] (${res.reason})` });
        } else {
          failedCount++;
          steps.push({
            id: act.id,
            category: act.category || 'equip',
            heroName: act.heroName,
            slotKey: act.slotKey,
            fromLabel: act.fromLabel,
            toLabel: act.toLabel,
            transferLabel: xferLbl,
            status: 'failed',
            statusCode: 'FALHOU',
            reasonCode: res.reason,
            detailPt: `Falhou (${res.reason})`,
            detailEn: `Failed (${res.reason})`,
          });
          pushHistory({ kind: 'auto_equip', status: 'failed', detail: `${act.heroName} [${act.slotKey}] (${res.reason})` });
        }
      }

      let liveSyncResult = null;
      let commitReadback = null;
      if (saveMutatedCount > 0) {
        updateExecutionProgress(4, 4, 95, 'Etapa 4/4: Gravando backup, commit e live-sync...', 'Stage 4/4: Saving backup, commit and live-sync...', batch.length, batch.length, 'running');
        const commitRes = commitApprovedSaveV3(STATE.saveKey, saveClone, expectedChecks);
        if (!commitRes.ok) {
          makeAbortLog(commitRes.reason, `Falha ao salvar save v3 (rollback seguro): ${commitRes.reason}`, `Failed to save v3 (safe rollback): ${commitRes.reason}`, false);
          updateExecutionProgress(4, 4, 100, `Falhou (${commitRes.reason}) — save original preservado`, `Failed (${commitRes.reason}) — original save preserved`, batch.length, batch.length, 'failed');
          scheduleClearExecutionProgress(3500);
          return { ok: false, reason: commitRes.reason, executionLog: STATE.lastExecutionLog };
        }
        commitReadback = commitRes.readback || null;
        liveSyncResult = commitRes.liveSync || null;
        // Stamp every save_v3 step strictly from real readback proof (CONFIRMADO_NO_SAVE / REVERTIDO_PELO_HOST / NO_OP / FALHOU)
        const proofs = (commitReadback && commitReadback.stepProofs) ? commitReadback.stepProofs : {};
        steps.forEach((st) => {
          if (!st || st.statusCode !== 'PENDING_READBACK') return;
          const proof = proofs[st.id];
          if (proof) {
            st.statusCode = proof.statusCode;
            if (proof.prevUid !== undefined) st.prevUid = proof.prevUid;
            if (proof.expectedUid !== undefined) st.expectedUid = proof.expectedUid;
            if (proof.actualUid !== undefined) st.actualUid = proof.actualUid;
            st.detailPt = proof.detailPt;
            st.detailEn = proof.detailEn;
            if (proof.statusCode === 'NO_OP') { st.status = 'no_op'; okCount = Math.max(0, okCount - 1); }
            else if (proof.statusCode === 'REVERTIDO_PELO_HOST') { st.status = 'failed'; okCount = Math.max(0, okCount - 1); failedCount++; }
          } else if (commitReadback && commitReadback.ok) {
            st.statusCode = 'CONFIRMADO_NO_SAVE';
            st.detailPt = 'Confirmado no save v3 (readback OK)';
            st.detailEn = 'Confirmed in save v3 (readback OK)';
          } else {
            st.status = 'failed';
            st.statusCode = 'FALHOU';
            okCount = Math.max(0, okCount - 1);
            failedCount++;
          }
        });
        STATE.needsGameReloadHint = Boolean(!liveSyncResult || !liveSyncResult.liveSyncOk);
        invalidateSimCaches();
      } else {
        STATE.needsGameReloadHint = false;
      }
      const syncSuffix = liveSyncResult ? ` · ${liveSyncResult.status}` : '';
      updateExecutionProgress(4, 4, 100, `Concluido: ${okCount} aplicado(s) · ${pendingInGameCount} manual · ${vetoedCount} vetado(s)${syncSuffix}`, `Done: ${okCount} applied · ${pendingInGameCount} manual · ${vetoedCount} vetoed${syncSuffix}`, batch.length, batch.length, failedCount > 0 ? 'failed' : 'done');
      scheduleClearExecutionProgress(2400);

      const afterRead = readSaveReadOnly(true);
      const afterMeta = afterRead && afterRead.save ? extractSaveMeta(afterRead.save) : meta;

      const execLog = recordExecutionLog({
        timestamp: startedAt,
        mode: getMode(),
        executionModeUsed,
        saveSeqBefore,
        worldEpochBefore,
        saveSeqAfter: afterMeta.saveSeq,
        worldEpochAfter: afterMeta.worldEpoch,
        backupKey,
        backupSaved: saveMutatedCount > 0,
        saveMutatedCount,
        liveSyncStatus: liveSyncResult ? liveSyncResult.status : (saveMutatedCount > 0 ? 'FALLBACK_RELOAD' : null),
        liveSyncOk: liveSyncResult ? Boolean(liveSyncResult.liveSyncOk) : (saveMutatedCount === 0),
        hostReverted: false,
        revertedCount: 0,
        noOpCount: steps.filter((s) => s && s.statusCode === 'NO_OP').length,
        equipConfirmation: commitReadback && commitReadback.equipConfirmation ? commitReadback.equipConfirmation : null,
        readbackEvidence: commitReadback,
        liveSyncChannel: liveSyncResult ? liveSyncResult.channel : null,
        liveSyncDetailPt: liveSyncResult ? liveSyncResult.detailPt : null,
        liveSyncDetailEn: liveSyncResult ? liveSyncResult.detailEn : null,
        liveSyncRespondedHooks: liveSyncResult && Array.isArray(liveSyncResult.respondedHooks) ? liveSyncResult.respondedHooks : [],
        liveSyncHookTrace: liveSyncResult && Array.isArray(liveSyncResult.hookTrace) ? liveSyncResult.hookTrace : [],
        combatLock: liveSyncResult && liveSyncResult.combatLock ? liveSyncResult.combatLock : null,
        needsReload: Boolean(saveMutatedCount > 0 && (!liveSyncResult || !liveSyncResult.liveSyncOk)),
        appliedSummary,
        totalSteps: steps.length,
        okCount,
        pendingInGameCount,
        vetoedCount,
        failedCount,
        blockedByConfidenceOrDriftCount,
        steps,
      });

      STATE.pendingCalibration = {
        saveSeq: meta.saveSeq,
        worldEpoch: meta.worldEpoch,
        currentMap: meta.currentMap,
        baselineNetPerHour: baselineNet,
        expectedDelta: expectedTotalDelta,
      };
      STATE.queue = [];
      STATE.pendingFullTeamConfirm = false;

      const toastKind = failedCount > 0 ? 'err' : (pendingInGameCount > 0 ? 'warn' : 'ok');
      showToast(
        L(
          `Execucao concluida: ${okCount} OK · ${pendingInGameCount} pendente(s) no jogo · ${failedCount} falha(s).`,
          `Execution finished: ${okCount} OK · ${pendingInGameCount} pending in game · ${failedCount} failed.`
        ),
        toastKind
      );
      return {
        ok: true,
        autoCount: okCount,
        manualCount: pendingInGameCount,
        bridgeBlocked: pendingInGameCount,
        okCount,
        pendingInGameCount,
        failedCount,
        blockedByConfidenceOrDriftCount,
        executionLog: execLog,
      };
    } finally {
      STATE.executionMode = 'readonly_sim';
      STATE.approvalRunning = false;
      postDesktop('approval_running', { running: false });
      postApprovalState();
      scheduleRender();
    }
  }

  // ----------------------------------------------------------------- UI / CSS
  const STYLE_ID = 'rio-style';
  const ROOT_ID = 'rio-root';

  function injectStyles() {
    const old = document.getElementById(STYLE_ID);
    if (old) old.remove();
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
#${ROOT_ID} {
  --rio-bg: #0f1426;
  --rio-surface: #192342;
  --rio-surface-alt: #212e54;
  --rio-border: #3a4a78;
  --rio-gold: #e6b84c;
  --rio-gold-hi: #f6d884;
  --rio-text: #f4efe2;
  --rio-muted: #9aa7cc;
  --rio-ok: #3cd070;
  --rio-warn: #f0a83c;
  --rio-err: #e85d68;
  position: fixed;
  top: 64px;
  right: 14px;
  z-index: 2147483000;
  font-family: 'Segoe UI', system-ui, sans-serif;
  font-size: 12px;
  color: var(--rio-text);
  line-height: 1.38;
}
#${ROOT_ID} * { box-sizing: border-box; }
#${ROOT_ID} .rio-pill {
  display: inline-flex; align-items: center; gap: 8px;
  background: linear-gradient(135deg, #1b2547, #111830);
  color: var(--rio-gold-hi); border: 1px solid var(--rio-gold);
  border-radius: 999px; padding: 7px 14px; font-weight: 700; cursor: pointer;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
}
#${ROOT_ID} .rio-panel {
  width: 440px; max-width: calc(100vw - 24px); max-height: calc(100vh - 96px);
  display: flex; flex-direction: column;
  background: linear-gradient(180deg, rgba(16, 21, 42, 0.98) 0%, rgba(12, 16, 30, 0.98) 100%);
  border: 1.5px solid var(--rio-gold);
  box-shadow: 0 12px 38px rgba(0, 0, 0, 0.72), inset 0 0 0 1px rgba(154, 172, 214, 0.18);
  border-radius: 12px; overflow: hidden;
}
#${ROOT_ID} .rio-hdr {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 9px 12px; background: linear-gradient(90deg, #1f2d59 0%, #162040 60%, #231e24 100%);
  border-bottom: 1px solid rgba(230, 184, 76, 0.55);
  box-shadow: inset 0 -1px 0 rgba(120, 140, 186, 0.25);
}
#${ROOT_ID} .rio-hdr-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
#${ROOT_ID} .rio-crest { width: 28px; height: 28px; flex: 0 0 28px; filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.55)); }
#${ROOT_ID} .rio-divider {
  height: 1px; margin: 6px 0;
  background: linear-gradient(90deg, transparent, rgba(230, 184, 76, 0.5), rgba(154, 172, 214, 0.35), transparent);
}
#${ROOT_ID} .rio-badge.veto {
  background: rgba(132, 74, 186, 0.24); color: #e2c2ff; border: 1px solid rgba(176, 118, 232, 0.6);
}
#${ROOT_ID} .rio-title { font-weight: 700; color: var(--rio-gold-hi); font-size: 13px; }
#${ROOT_ID} .rio-sub { font-size: 10px; color: var(--rio-muted); }
#${ROOT_ID} .rio-drift-banner {
  background: rgba(240, 168, 60, 0.16); border-bottom: 1px solid var(--rio-warn);
  padding: 7px 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  color: #ffe2a8; font-size: 11px;
}
#${ROOT_ID} .rio-tabs {
  display: flex; flex-wrap: wrap; gap: 1px;
  background: #131a30; border-bottom: 1px solid rgba(230, 184, 76, 0.4);
}
#${ROOT_ID} .rio-tab {
  flex: 1 1 auto; background: transparent; color: var(--rio-muted); border: 0; border-bottom: 2px solid transparent;
  padding: 6px 5px; cursor: pointer; font-weight: 600; font-size: 9.8px; white-space: nowrap;
}
#${ROOT_ID} .rio-tab.active {
  color: var(--rio-gold-hi); border-bottom-color: var(--rio-gold); background: rgba(230, 184, 76, 0.10);
}
#${ROOT_ID} .rio-body { padding: 10px 12px; overflow-y: auto; flex: 1 1 auto; }
#${ROOT_ID} .rio-card {
  background: linear-gradient(180deg, rgba(29, 39, 72, 0.96), rgba(20, 28, 54, 0.96));
  border: 1px solid rgba(154, 134, 86, 0.42);
  box-shadow: inset 0 1px 0 rgba(246, 216, 132, 0.10), 0 2px 6px rgba(0, 0, 0, 0.25);
  border-radius: 8px; padding: 9px 10px; margin-bottom: 8px;
}
#${ROOT_ID} .rio-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
#${ROOT_ID} .rio-btn {
  background: var(--rio-surface-alt); color: var(--rio-text); border: 1px solid var(--rio-border);
  border-radius: 6px; padding: 4px 8px; cursor: pointer; font-size: 11px; font-weight: 600;
}
#${ROOT_ID} .rio-btn:hover { filter: brightness(1.12); }
#${ROOT_ID} .rio-btn.pri { background: linear-gradient(135deg, #e6b84c, #c8962e); color: #14182b; border-color: var(--rio-gold-hi); }
#${ROOT_ID} .rio-btn.danger { background: rgba(232, 93, 104, 0.18); color: #ffb8bf; border-color: var(--rio-err); }
#${ROOT_ID} .rio-badge {
  display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 700;
  background: #233059; color: var(--rio-text);
}
#${ROOT_ID} .rio-badge.ok { background: rgba(60, 208, 112, 0.18); color: #8af0ab; border: 1px solid rgba(60, 208, 112, 0.45); }
#${ROOT_ID} .rio-badge.warn { background: rgba(240, 168, 60, 0.2); color: #ffd486; border: 1px solid rgba(240, 168, 60, 0.5); }
#${ROOT_ID} .rio-badge.err { background: rgba(232, 93, 104, 0.2); color: #ffb3ba; border: 1px solid rgba(232, 93, 104, 0.5); }
#${ROOT_ID} .rio-badge.role-dps { background: rgba(224, 78, 86, 0.22); color: #ffbbc0; border: 1px solid rgba(232, 93, 104, 0.6); }
#${ROOT_ID} .rio-badge.role-tank { background: rgba(70, 140, 232, 0.22); color: #b5d6ff; border: 1px solid rgba(98, 164, 245, 0.6); }
#${ROOT_ID} .rio-badge.role-support { background: rgba(58, 196, 132, 0.22); color: #9df5ca; border: 1px solid rgba(66, 208, 138, 0.6); }
#${ROOT_ID} .rio-surv-strip {
  border-radius: 6px; padding: 4px 8px; margin-bottom: 6px; font-size: 10.5px; font-weight: 700;
  border: 1px solid rgba(60, 208, 112, 0.5); background: rgba(24, 62, 46, 0.45); color: #9df5ca;
}
#${ROOT_ID} .rio-surv-strip.risk {
  border-color: rgba(240, 168, 60, 0.72); background: rgba(68, 42, 18, 0.52); color: #ffe09a;
}
#${ROOT_ID} .rio-input, #${ROOT_ID} .rio-select {
  background: #0d1224; color: var(--rio-text); border: 1px solid var(--rio-border);
  border-radius: 6px; padding: 4px 6px; font-size: 11px;
}
#${ROOT_ID} .rio-delta { color: var(--rio-ok); font-weight: 700; }
#${ROOT_ID} .rio-mono { font-family: Consolas, monospace; font-size: 10px; color: #c8d4f4; word-break: break-word; }
#${ROOT_ID} .rio-list { max-height: 130px; overflow-y: auto; font-size: 10.5px; }
#${ROOT_ID} .rio-toast {
  position: fixed; bottom: 18px; right: 18px; padding: 8px 13px; border-radius: 8px;
  border: 1px solid var(--rio-gold); background: #161f3b; color: var(--rio-text);
  font-size: 11.5px; font-weight: 600; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5); z-index: 2147483001;
}
#${ROOT_ID} .rio-toast.ok { border-color: var(--rio-ok); }
#${ROOT_ID} .rio-toast.warn { border-color: var(--rio-warn); }
#${ROOT_ID} .rio-toast.err { border-color: var(--rio-err); }
#${ROOT_ID} .rio-check { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-size: 11px; }
#${ROOT_ID} .rio-hero-card {
  background: linear-gradient(155deg, #212f5a 0%, #151e3b 65%, #1d2236 100%);
  border: 1.5px solid var(--rio-gold); border-radius: 10px; padding: 10px; margin-bottom: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(246, 216, 132, 0.22);
}
#${ROOT_ID} .rio-mode-pills { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin-bottom: 7px; }
#${ROOT_ID} .rio-mode-pill {
  background: rgba(13, 18, 36, 0.75); color: var(--rio-muted); border: 1px solid var(--rio-border);
  border-radius: 6px; padding: 4px 3px; font-size: 10px; font-weight: 700; cursor: pointer; text-align: center;
}
#${ROOT_ID} .rio-mode-pill.active {
  background: rgba(230, 184, 76, 0.22); color: var(--rio-gold-hi); border-color: var(--rio-gold);
}
#${ROOT_ID} .rio-dps-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 6px 0;
}
#${ROOT_ID} .rio-dps-box {
  background: rgba(13, 18, 36, 0.72); border: 1px solid var(--rio-border); border-radius: 7px; padding: 6px 8px;
}
#${ROOT_ID} .rio-dps-box.after { border-color: rgba(60, 208, 112, 0.55); background: rgba(21, 46, 38, 0.45); }
#${ROOT_ID} .rio-dps-val { font-size: 15px; font-weight: 800; color: var(--rio-text); line-height: 1.2; }
#${ROOT_ID} .rio-dps-box.after .rio-dps-val { color: #8af0ab; }
#${ROOT_ID} .rio-wb-strip {
  background: rgba(230, 184, 76, 0.13); border: 1px solid rgba(230, 184, 76, 0.55);
  border-radius: 7px; padding: 5px 8px; margin-bottom: 7px; font-size: 10.5px;
}
#${ROOT_ID} .rio-team-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; margin: 6px 0 8px; }
#${ROOT_ID} .rio-team-slot {
  background: rgba(13, 18, 36, 0.75); border: 1px solid var(--rio-border); border-radius: 7px; padding: 5px 7px;
}
#${ROOT_ID} .rio-team-slot.uncreated {
  border-style: dashed; border-color: rgba(240, 168, 60, 0.5); opacity: 0.78;
}
#${ROOT_ID} .rio-btn.hero-cta {
  width: 100%; padding: 8px 10px; font-size: 11.5px; font-weight: 800;
  background: linear-gradient(135deg, #f0c558, #c8962e); color: #12172a; border: 1px solid var(--rio-gold-hi);
  border-radius: 7px; cursor: pointer; letter-spacing: 0.2px;
}
#${ROOT_ID} .rio-btn.hero-cta:disabled { opacity: 0.55; cursor: not-allowed; }
#${ROOT_ID} .rio-details {
  background: var(--rio-surface); border: 1px solid var(--rio-border); border-radius: 8px;
  margin-bottom: 6px; overflow: hidden;
}
#${ROOT_ID} .rio-details > summary {
  cursor: pointer; list-style: none; padding: 7px 10px; font-weight: 700; font-size: 11px;
  display: flex; align-items: center; justify-content: space-between; background: rgba(25, 35, 66, 0.9);
}
#${ROOT_ID} .rio-details > summary::-webkit-details-marker { display: none; }
#${ROOT_ID} .rio-details-body { padding: 6px 8px 2px; border-top: 1px solid rgba(58, 74, 120, 0.45); }
#${ROOT_ID} .rio-exec-log {
  background: rgba(13, 18, 36, 0.85); border: 1px solid var(--rio-border); border-radius: 8px;
  padding: 8px 9px; margin-bottom: 8px;
}
#${ROOT_ID} .rio-plan-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 7px 0; }
#${ROOT_ID} .rio-plan-box {
  background: rgba(13, 18, 36, 0.78); border: 1px solid var(--rio-border); border-radius: 8px; padding: 7px 8px;
}
#${ROOT_ID} .rio-plan-box.surv { border-color: rgba(240, 168, 60, 0.72); background: rgba(46, 33, 18, 0.42); }
#${ROOT_ID} .rio-matrix-row {
  display: grid; grid-template-columns: 74px 1fr auto; gap: 6px; align-items: center;
  padding: 5px 6px; border-top: 1px solid rgba(58, 74, 120, 0.35); cursor: pointer;
}
#${ROOT_ID} .rio-matrix-row:hover { background: rgba(230, 184, 76, 0.09); }
#${ROOT_ID} .rio-matrix-row.active { background: rgba(230, 184, 76, 0.16); border-left: 2px solid var(--rio-gold); }
@keyframes rioPulseGlow {
  0% { box-shadow: 0 0 0 0 rgba(246, 216, 132, 0.65); }
  55% { box-shadow: 0 0 0 6px rgba(60, 208, 112, 0.28); }
  100% { box-shadow: 0 0 0 0 rgba(246, 216, 132, 0); }
}
#${ROOT_ID} .rio-pulse { animation: rioPulseGlow 1.6s ease-out 1; }
#${ROOT_ID} .rio-fresh-strip {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
  padding: 3px 7px; margin-bottom: 6px; border-radius: 5px;
  background: rgba(13, 18, 36, 0.72); border: 1px solid rgba(154, 134, 86, 0.35);
  font-size: 9.5px; color: var(--rio-muted);
}
#${ROOT_ID} .rio-fresh-strip strong { color: var(--rio-gold-hi); }
#${ROOT_ID} .rio-progress-box {
  background: rgba(13, 18, 36, 0.92); border: 1px solid var(--rio-gold);
  border-radius: 7px; padding: 6px 8px; margin-top: 5px;
}
#${ROOT_ID} .rio-progress-overlay {
  background: linear-gradient(90deg, rgba(31, 45, 89, 0.96), rgba(20, 56, 40, 0.94));
  border-bottom: 1px solid var(--rio-gold); padding: 6px 10px;
}
#${ROOT_ID} .rio-progress-track {
  width: 100%; height: 7px; background: rgba(10, 14, 28, 0.9);
  border-radius: 999px; overflow: hidden; border: 1px solid rgba(154, 172, 214, 0.25); margin-top: 4px;
}
#${ROOT_ID} .rio-progress-fill {
  height: 100%; background: linear-gradient(90deg, #e6b84c, #3cd070); transition: width 0.2s ease;
}
#${ROOT_ID} .rio-progress-fill.failed { background: linear-gradient(90deg, #e85d68, #f0a83c); }
#${ROOT_ID} .rio-panel.wide { width: 680px; max-width: calc(100vw - 24px); }
#${ROOT_ID} .rio-guide-card {
  background: rgba(15, 22, 44, 0.9); border: 1px solid rgba(114, 134, 192, 0.4);
  border-radius: 9px; padding: 8px 10px; margin-bottom: 8px;
}
#${ROOT_ID} .rio-guide-card ol { margin: 5px 0 0 16px; padding: 0; font-size: 10.5px; color: #d6def5; }
#${ROOT_ID} .rio-guide-card li { margin-bottom: 2px; }
#${ROOT_ID} .rio-step-card {
  background: linear-gradient(180deg, rgba(20, 27, 52, 0.96), rgba(14, 19, 38, 0.96));
  border: 1px solid rgba(90, 108, 160, 0.45);
  border-radius: 10px; padding: 10px 11px; margin-bottom: 9px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
}
#${ROOT_ID} .rio-step-card.result {
  border-color: rgba(230, 184, 76, 0.72);
  background: linear-gradient(155deg, rgba(28, 39, 76, 0.97) 0%, rgba(16, 22, 44, 0.98) 70%);
}
#${ROOT_ID} .rio-step-hdr {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 7px;
}
#${ROOT_ID} .rio-step-title { display: flex; align-items: center; gap: 7px; font-weight: 800; font-size: 12.5px; color: var(--rio-text); }
#${ROOT_ID} .rio-step-num {
  width: 20px; height: 20px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #f6d884, #c9972e); color: #12172a; font-size: 11px; font-weight: 900; flex: 0 0 20px;
}
#${ROOT_ID} .rio-sub-lbl {
  display: flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 800;
  text-transform: uppercase; letter-spacing: 0.45px; color: #c4cfe9; margin: 7px 0 5px;
}
#${ROOT_ID} .rio-sub-letter {
  width: 17px; height: 17px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid rgba(230, 184, 76, 0.65); color: var(--rio-gold-hi); font-size: 9.5px; font-weight: 800; flex: 0 0 17px;
}
#${ROOT_ID} .rio-choice-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
#${ROOT_ID} .rio-panel.wide .rio-choice-grid.cols-3 { grid-template-columns: repeat(3, 1fr); }
#${ROOT_ID} .rio-panel.wide .rio-choice-grid.cols-4 { grid-template-columns: repeat(4, 1fr); }
#${ROOT_ID} .rio-choice-card {
  display: flex; flex-direction: column; align-items: flex-start; text-align: left; gap: 2px;
  background: rgba(12, 17, 34, 0.85); color: var(--rio-text);
  border: 1px solid rgba(74, 92, 138, 0.55); border-radius: 8px; padding: 7px 9px; cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}
#${ROOT_ID} .rio-choice-card:hover { border-color: rgba(230, 184, 76, 0.6); }
#${ROOT_ID} .rio-choice-card.active {
  border-color: var(--rio-gold); background: rgba(230, 184, 76, 0.14);
  box-shadow: 0 0 0 1px rgba(230, 184, 76, 0.35);
}
#${ROOT_ID} .rio-choice-card strong { font-size: 11px; color: var(--rio-text); }
#${ROOT_ID} .rio-choice-card.active strong { color: var(--rio-gold-hi); }
#${ROOT_ID} .rio-choice-card small { font-size: 9.5px; color: var(--rio-muted); line-height: 1.25; }
#${ROOT_ID} .rio-result-banner {
  background: rgba(10, 15, 30, 0.72); border: 1px solid rgba(60, 208, 112, 0.42);
  border-radius: 9px; padding: 9px 10px; margin-bottom: 8px;
}
#${ROOT_ID} .rio-big-dps { font-size: 21px; font-weight: 900; color: #f7f9ff; letter-spacing: -0.2px; line-height: 1.15; }
#${ROOT_ID} .rio-gain-pill {
  display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
  background: rgba(34, 130, 74, 0.25); border: 1px solid rgba(72, 214, 128, 0.55);
  color: #8af0ab; font-size: 11px; font-weight: 800;
}
#${ROOT_ID} .rio-gain-pill.flat {
  background: rgba(74, 92, 138, 0.25); border-color: rgba(130, 150, 200, 0.45); color: #cbd6f2;
}
#${ROOT_ID} .rio-cta-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
#${ROOT_ID} .rio-cta-row .rio-btn.hero-cta { flex: 1 1 190px; width: auto; }
#${ROOT_ID} .rio-btn.gem-cta {
  background: linear-gradient(135deg, #6b52c9, #4e3b9e); color: #f5f2ff;
  border-color: rgba(178, 156, 255, 0.7); padding: 7px 10px; font-size: 11px; font-weight: 700;
}
#${ROOT_ID} .rio-hero-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin: 7px 0; }
#${ROOT_ID} .rio-panel.wide .rio-hero-grid { grid-template-columns: repeat(4, 1fr); }
#${ROOT_ID} .rio-hero-tile {
  background: rgba(11, 16, 33, 0.85); border: 1px solid rgba(74, 92, 138, 0.58);
  border-radius: 8px; padding: 7px 8px; cursor: pointer; text-align: left;
  transition: border-color 0.15s ease, transform 0.1s ease;
}
#${ROOT_ID} .rio-hero-tile:hover { border-color: rgba(246, 216, 132, 0.75); }
#${ROOT_ID} .rio-hero-tile.selected {
  border-color: var(--rio-gold-hi); box-shadow: 0 0 0 1px var(--rio-gold); background: rgba(230, 184, 76, 0.10);
}
#${ROOT_ID} .rio-hero-tile.uncreated { border-style: dashed; border-color: rgba(240, 168, 60, 0.5); opacity: 0.76; cursor: default; }
#${ROOT_ID} .rio-hero-pills { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 7px; }
#${ROOT_ID} .rio-hero-pill {
  background: rgba(12, 17, 34, 0.85); border: 1px solid var(--rio-border); color: var(--rio-muted);
  border-radius: 999px; padding: 3px 9px; font-size: 10px; font-weight: 700; cursor: pointer;
}
#${ROOT_ID} .rio-hero-pill.active {
  background: rgba(230, 184, 76, 0.2); border-color: var(--rio-gold); color: var(--rio-gold-hi);
}
#${ROOT_ID} .rio-diff-box {
  background: rgba(10, 14, 28, 0.78); border: 1px solid rgba(74, 92, 138, 0.5);
  border-radius: 8px; padding: 7px 9px; margin-bottom: 7px;
}
#${ROOT_ID} .rio-diff-row {
  padding: 6px 0; border-top: 1px solid rgba(58, 74, 120, 0.35);
}
#${ROOT_ID} .rio-diff-row:first-child { border-top: 0; padding-top: 1px; }
#${ROOT_ID} .rio-diff-swap { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px; font-size: 10.5px; margin-top: 2px; }
#${ROOT_ID} .rio-diff-old { color: #8c98b8; text-decoration: line-through; }
#${ROOT_ID} .rio-diff-new { color: #f6f8ff; font-weight: 700; }
#${ROOT_ID} .rio-pill-origin, #${ROOT_ID} .rio-pill-rm, #${ROOT_ID} .rio-pill-add, #${ROOT_ID} .rio-pill-gem, #${ROOT_ID} .rio-pill-missing {
  display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 9.2px; font-weight: 700; margin-top: 2px;
}
#${ROOT_ID} .rio-pill-origin { background: rgba(74, 94, 142, 0.28); color: #cdd9fa; border: 1px solid rgba(114, 136, 192, 0.45); }
#${ROOT_ID} .rio-pill-rm { background: rgba(224, 78, 86, 0.2); color: #ffb3ba; border: 1px solid rgba(232, 93, 104, 0.55); }
#${ROOT_ID} .rio-pill-add { background: rgba(230, 184, 76, 0.2); color: #ffe49c; border: 1px solid rgba(230, 184, 76, 0.58); }
#${ROOT_ID} .rio-pill-gem { background: rgba(72, 196, 224, 0.18); color: #9ceeff; border: 1px solid rgba(82, 206, 232, 0.52); }
#${ROOT_ID} .rio-pill-missing { background: rgba(224, 78, 86, 0.2); color: #ffbfc4; border: 1px solid rgba(232, 93, 104, 0.55); }
#${ROOT_ID} .rio-subtabs {
  display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid rgba(86, 102, 150, 0.5); margin-bottom: 8px;
}
#${ROOT_ID} .rio-subtab {
  background: transparent; border: 0; border-bottom: 2px solid transparent; color: var(--rio-muted);
  padding: 6px 8px; font-size: 10.5px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
}
#${ROOT_ID} .rio-subtab .rio-cnt {
  background: rgba(58, 74, 120, 0.5); color: #d6def5; border-radius: 999px; padding: 0 5px; font-size: 9.2px;
}
#${ROOT_ID} .rio-subtab.active { color: var(--rio-gold-hi); border-bottom-color: var(--rio-gold); }
#${ROOT_ID} .rio-subtab.active .rio-cnt { background: rgba(230, 184, 76, 0.25); color: var(--rio-gold-hi); }
#${ROOT_ID} .rio-upg-card {
  display: flex; align-items: stretch; gap: 9px;
  background: rgba(12, 17, 34, 0.86); border: 1px solid rgba(74, 92, 138, 0.5);
  border-left: 3px solid #59d98e; border-radius: 8px; padding: 7px 9px; margin-bottom: 6px;
}
#${ROOT_ID} .rio-upg-card.chase { border-left-color: #e06161; }
#${ROOT_ID} .rio-upg-pct {
  flex: 0 0 52px; display: flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 900; color: #7ef2a6; border-right: 1px solid rgba(74, 92, 138, 0.35); padding-right: 6px;
}
#${ROOT_ID} .rio-upg-body { flex: 1 1 auto; min-width: 0; }
#${ROOT_ID} .rio-rarity-mythic { background: rgba(212, 68, 68, 0.28); color: #ffc2c2; border: 1px solid rgba(232, 93, 104, 0.65); }
#${ROOT_ID} .rio-rarity-legendary { background: rgba(230, 176, 56, 0.25); color: #ffe5a3; border: 1px solid rgba(236, 188, 72, 0.65); }
#${ROOT_ID} .rio-rarity-epic { background: rgba(154, 96, 224, 0.24); color: #e2c8ff; border: 1px solid rgba(176, 118, 232, 0.6); }
#${ROOT_ID} .rio-mini-bar {
  width: 100%; height: 5px; background: rgba(24, 34, 62, 0.9); border-radius: 999px; overflow: hidden; margin-top: 3px;
}
#${ROOT_ID} .rio-mini-bar > div { height: 100%; background: linear-gradient(90deg, #e6b84c, #59d98e); }
#${ROOT_ID} .rio-stat-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; margin-top: 4px; }
#${ROOT_ID} .rio-stat-box {
  background: rgba(10, 15, 30, 0.9); border: 1px solid rgba(74, 92, 138, 0.45);
  border-radius: 6px; padding: 4px 2px; text-align: center;
}
#${ROOT_ID} .rio-stat-box.changed { border-color: rgba(230, 184, 76, 0.72); background: rgba(46, 38, 20, 0.42); }
#${ROOT_ID} .rio-stat-box .lbl { font-size: 8.5px; color: var(--rio-muted); font-weight: 700; }
#${ROOT_ID} .rio-stat-box .val { font-size: 11.5px; color: var(--rio-text); font-weight: 800; line-height: 1.2; }
#${ROOT_ID} .rio-stat-box .dlt { font-size: 8.8px; font-weight: 800; }
#${ROOT_ID} .rio-stat-box .dlt.pos { color: #8af0ab; }
#${ROOT_ID} .rio-stat-box .dlt.neg { color: #ffd486; }
#${ROOT_ID} input[type="range"].rio-star-range { accent-color: #e6b84c; width: 100%; height: 16px; cursor: pointer; }
`;
    document.head.appendChild(style);
  }

  let rootEl = null;

  function ensureRoot() {
    if (!rootEl || !document.body.contains(rootEl)) {
      const existing = document.getElementById(ROOT_ID);
      if (existing) existing.remove();
      rootEl = document.createElement('div');
      rootEl.id = ROOT_ID;
      document.body.appendChild(rootEl);
      clampPanelToViewport();
    }
    return rootEl;
  }

  function clampPanelToViewport() {
    if (!rootEl) return;
    const savedPos = lsGet(STORAGE_KEYS.panelPos, null);
    const maxRight = Math.max(8, window.innerWidth - (STATE.wideMode ? 700 : 454));
    const maxTop = Math.max(8, window.innerHeight - 120);
    if (savedPos && Number.isFinite(Number(savedPos.top)) && Number.isFinite(Number(savedPos.right))) {
      rootEl.style.top = `${Math.max(8, Math.min(maxTop, Number(savedPos.top)))}px`;
      rootEl.style.right = `${Math.max(8, Math.min(maxRight, Number(savedPos.right)))}px`;
    } else {
      rootEl.style.top = `${Math.min(64, maxTop)}px`;
      rootEl.style.right = '12px';
    }
  }

  function showToast(message, kind) {
    STATE.toast = { message: String(message || ''), kind: kind || 'ok' };
    if (STATE.toastTimer !== null) clearTimeout(STATE.toastTimer);
    STATE.toastTimer = setTimeout(() => {
      STATE.toast = null;
      STATE.toastTimer = null;
      scheduleRender();
    }, 4200);
    scheduleRender();
  }

  function getPendingManualSteps() {
    const log = STATE.lastExecutionLog;
    if (!log || !Array.isArray(log.steps)) return [];
    return log.steps.filter((st) => st && st.status === 'pending_in_game');
  }

  function getQueueTotalPendingCount() {
    return STATE.queue.length + getPendingManualSteps().length;
  }

  function markManualStepDone(stepId) {
    const log = STATE.lastExecutionLog;
    if (!log || !Array.isArray(log.steps)) return false;
    const step = log.steps.find((st) => st && st.id === stepId && st.status === 'pending_in_game');
    if (!step) return false;
    step.status = 'ok';
    step.detailPt = 'OK - marcado como feito manualmente';
    step.detailEn = 'OK - marked done manually';
    log.okCount = log.steps.filter((st) => st.status === 'ok').length;
    log.pendingInGameCount = log.steps.filter((st) => st.status === 'pending_in_game').length;
    log.failedCount = log.steps.filter((st) => st.status === 'failed').length;
    postApprovalState();
    scheduleRender();
    return true;
  }

  function markAllManualStepsDone() {
    const log = STATE.lastExecutionLog;
    if (!log || !Array.isArray(log.steps)) return 0;
    let count = 0;
    log.steps.forEach((st) => {
      if (st && st.status === 'pending_in_game') {
        st.status = 'ok';
        st.detailPt = 'OK - marcado como feito manualmente';
        st.detailEn = 'OK - marked done manually';
        count++;
      }
    });
    if (count > 0) {
      log.okCount = log.steps.filter((st) => st.status === 'ok').length;
      log.pendingInGameCount = 0;
      log.failedCount = log.steps.filter((st) => st.status === 'failed').length;
      postApprovalState();
      showToast(L(`${count} item(ns) concluido(s) no checklist.`, `${count} checklist item(s) marked done.`), 'ok');
      scheduleRender();
    }
    return count;
  }

  function humanVetoLabel(vetoReason, minRefine) {
    const v = String(vetoReason || '');
    if (v === 'matFav') return L('Favorito (matFav)', 'Favorite (matFav)');
    if (v === 'minRefineProtect') return L(`Protegido +${minRefine}`, `Protected +${minRefine}`);
    if (v === 'aegis') return L('Protegido (Aegis)', 'Protected (Aegis)');
    if (v === 'unidentified') return L('Nao identificado', 'Unidentified');
    return v;
  }

  function humanLiveSyncBadge(status) {
    const s = String(status || '');
    if (s === 'LIVE_SYNC_OK' || s === 'RELOAD_PERSISTED_OK') return L('Atualizado no jogo', 'Updated in game');
    if (s === 'REVERTIDO_PELO_HOST') return L('Jogo desfez a troca', 'Game reverted change');
    if (s === 'COMBAT_LOCKED') return L('Bloqueado em luta', 'Locked in combat');
    if (s === 'LIVE_SYNC_PENDING') return L('Aguardando o jogo', 'Waiting for game');
    if (s === 'FALLBACK_RELOAD') return L('Precisa recarregar', 'Reload needed');
    return s;
  }

  function humanLiveSyncSummary(status) {
    const s = String(status || '');
    if (s === 'LIVE_SYNC_OK') return L('Alteracoes aplicadas na tela do jogo.', 'Changes applied on the game screen.');
    if (s === 'RELOAD_PERSISTED_OK') return L('Alteracoes salvas e mantidas apos recarregar o jogo.', 'Changes saved and kept after reloading the game.');
    if (s === 'REVERTIDO_PELO_HOST') return L('O jogo desfez a alteracao e voltou para o estado anterior.', 'The game undid the change and reverted to the previous state.');
    if (s === 'COMBAT_LOCKED') return L('O jogo nao permitiu trocar agora porque ha luta ou instancia ativa.', 'The game did not allow swapping now due to an active fight or instance.');
    if (s === 'LIVE_SYNC_PENDING') return L('Salvou no arquivo, mas o jogo ainda nao confirmou na tela.', 'Saved to file, but the game has not confirmed on screen yet.');
    if (s === 'FALLBACK_RELOAD') return L('Salvou no arquivo, mas o jogo nao atualizou na tela sozinho.', 'Saved to file, but the game did not refresh on screen automatically.');
    return L('Pronto para aplicar alteracoes no jogo.', 'Ready to apply changes in game.');
  }

  function renderEquipConfirmationCard() {
    const log = STATE.lastExecutionLog;
    const ec = log && log.equipConfirmation ? log.equipConfirmation : null;
    if (!ec || !num(ec.totalEquipSlots, 0)) return '';
    const allConfirmed = ec.confirmedCount === ec.totalEquipSlots && num(ec.revertedCount, 0) === 0;
    const hasRevert = num(ec.revertedCount, 0) > 0;
    const badgeCls = hasRevert ? 'err' : (allConfirmed ? 'ok' : 'warn');
    const headline = L(
      `${ec.confirmedCount}/${ec.totalEquipSlots} slots confirmados no save`,
      `${ec.confirmedCount}/${ec.totalEquipSlots} slots confirmed in save`
    );
    const rowsHtml = (ec.entries || []).slice(0, 12).map((en) => {
      const eCls = en.statusCode === 'CONFIRMADO_NO_SAVE' ? 'ok' : (en.statusCode === 'NO_OP' ? 'warn' : 'err');
      return `<div class="rio-mono" style="border-top:1px solid rgba(90,104,148,0.3);padding:2px 0;">
        <span class="rio-badge ${eCls}">${esc(en.statusCode)}</span>
        <strong>${esc(en.heroName)} · ${esc(humanSlotLabel(en.slotKey))}</strong>:
        ${esc(en.prevUid)} → ${esc(en.actualUid)}
      </div>`;
    }).join('');
    return `<div class="rio-card" style="margin-bottom:7px;border-color:${hasRevert ? 'rgba(235,87,87,0.7)' : (allConfirmed ? 'rgba(60,208,112,0.55)' : 'rgba(240,168,60,0.6)')};">
      <div class="rio-row" style="margin-bottom:3px;">
        <strong>${esc(headline)}</strong>
        <span class="rio-badge ${badgeCls}">${hasRevert ? L('Revertido', 'Reverted') : (allConfirmed ? L('Confirmado', 'Confirmed') : L('Parcial', 'Partial'))}</span>
      </div>
      ${hasRevert ? `<div class="rio-sub" style="color:#ffb3ba;margin-bottom:3px;">${L('O jogo reverteu um ou mais equipamentos/cartas/gemas.', 'The game reverted one or more items/cards/gems.')}</div>` : ''}
      <div class="rio-list" style="max-height:115px;">${rowsHtml}</div>
    </div>`;
  }

  function renderLastExecutionLogCard() {
    const log = STATE.lastExecutionLog;
    if (!log) return '';
    const modeLabel = log.executionModeUsed === 'dispatching_to_game'
      ? L('Aplicando trocas no jogo', 'Applying swaps in game')
      : L('Checklist manual (nada alterado sozinho)', 'Manual checklist (nothing changed automatically)');
    const seqMeta = `saveSeq: ${log.saveSeqBefore !== null && log.saveSeqBefore !== undefined ? log.saveSeqBefore : '-'} -> ${log.saveSeqAfter !== null && log.saveSeqAfter !== undefined ? log.saveSeqAfter : '-'} · epoch: ${log.worldEpochAfter !== null && log.worldEpochAfter !== undefined ? log.worldEpochAfter : '-'}`;
    const backupTxt = log.backupKey ? ` · Backup: ${log.backupKey}` : '';
    const vetoedNum = num(log.vetoedCount, 0);
    const stepRows = (log.steps || []).slice(0, 16).map((st) => {
      const code = st.statusCode || (st.status === 'ok' ? 'CONFIRMADO_NO_SAVE' : (st.status === 'no_op' ? 'NO_OP' : (st.status === 'pending_in_game' ? 'MANUAL' : (st.status === 'vetoed' ? 'VETADO' : 'FALHOU'))));
      const badgeCls = (code === 'APLICADO' || code === 'CONFIRMADO_NO_SAVE') ? 'ok' : ((code === 'MANUAL' || code === 'NO_OP') ? 'warn' : (code === 'VETADO' ? 'veto' : 'err'));
      const detail = getLang() === 'en' ? (st.detailEn || st.reasonCode || '') : (st.detailPt || st.reasonCode || '');
      const xfer = st.transferLabel || `${st.fromLabel || '-'} -> ${st.toLabel || '-'}`;
      return `<div class="rio-mono" style="border-top:1px solid rgba(90,104,148,0.35);padding:3px 0;">
        <span class="rio-badge ${badgeCls}">${esc(code)}</span>
        <strong>${esc(st.heroName)} · ${esc(humanSlotLabel(st.slotKey))}</strong>
        <div style="color:#d8e2fc;padding-left:2px;">${esc(xfer)}</div>
        <div style="color:var(--rio-muted);padding-left:2px;">${esc(detail)}</div>
      </div>`;
    }).join('');
    const liveSyncStatus = log.liveSyncStatus || (num(log.saveMutatedCount, 0) > 0 ? (log.liveSyncOk ? 'LIVE_SYNC_OK' : 'FALLBACK_RELOAD') : null);
    const liveSyncBadgeCls = (liveSyncStatus === 'LIVE_SYNC_OK' || liveSyncStatus === 'RELOAD_PERSISTED_OK')
      ? 'ok'
      : ((liveSyncStatus === 'COMBAT_LOCKED' || liveSyncStatus === 'REVERTIDO_PELO_HOST') ? 'err' : 'warn');
    const liveSyncBadgeHtml = liveSyncStatus
      ? `<span class="rio-badge ${liveSyncBadgeCls}" title="${esc(liveSyncStatus)}">${esc(humanLiveSyncBadge(liveSyncStatus))}</span>`
      : '';
    const liveSyncHumanText = liveSyncStatus ? humanLiveSyncSummary(liveSyncStatus) : '';
    const liveSyncDetail = liveSyncStatus
      ? (getLang() === 'en' ? (log.liveSyncDetailEn || '') : (log.liveSyncDetailPt || ''))
      : '';
    const respondedHooks = Array.isArray(log.liveSyncRespondedHooks) ? log.liveSyncRespondedHooks : [];
    const hooksLineHtml = liveSyncStatus
      ? `<div class="rio-mono" style="margin-bottom:3px;color:#b8c7ef;">Hooks: ${esc(respondedHooks.length ? respondedHooks.join(', ') : L('(nenhum)', '(none)'))}</div>`
      : '';
    const rbEv = log.readbackEvidence || null;
    const revertedBoxHtml = liveSyncStatus === 'REVERTIDO_PELO_HOST'
      ? `<div style="margin:5px 0;padding:6px 7px;border-radius:6px;border:1px solid rgba(235,87,87,0.75);background:rgba(78,24,28,0.58);">
          <div class="rio-row" style="gap:6px;">
            <span class="rio-sub" style="color:#ffb3ba;font-weight:700;">${esc(liveSyncHumanText)}</span>
            ${STATE.lastCommittedPayload ? `<button class="rio-btn pri" style="padding:2px 7px;font-size:10px;" data-act="reload-game">${L('Recarregar jogo', 'Reload game')}</button>` : ''}
          </div>
          <div class="rio-sub" style="margin-top:2px;color:#ffd6da;">${L('Tente sair da luta/instancia e aplicar novamente.', 'Try leaving the fight/instance and applying again.')}</div>
        </div>`
      : '';
    const combatLockHtml = (log.combatLock && log.combatLock.locked)
      ? `<div style="margin:5px 0;padding:5px 7px;border-radius:6px;border:1px solid rgba(235,87,87,0.65);background:rgba(78,24,28,0.52);">
          <div class="rio-sub" style="color:#ffb3ba;font-weight:700;">${esc(getLang() === 'en' ? (log.combatLock.detailEn || 'Swap locked by active combat/instance.') : (log.combatLock.detailPt || 'Troca bloqueada por combate/instancia ativa.'))}</div>
        </div>`
      : '';
    const showReloadBox = Boolean(
      liveSyncStatus !== 'REVERTIDO_PELO_HOST'
      && log.liveSyncOk === false
      && (log.needsReload || STATE.needsGameReloadHint)
      && num(log.okCount, 0) > 0
    );
    const liveOkBox = Boolean(
      log.liveSyncOk === true
      && (liveSyncStatus === 'LIVE_SYNC_OK' || liveSyncStatus === 'RELOAD_PERSISTED_OK')
      && num(log.okCount, 0) > 0
    )
      ? `<div style="margin:5px 0;padding:6px 7px;border-radius:6px;border:1px solid rgba(60,208,112,0.55);background:rgba(20,56,40,0.48);">
          <div class="rio-sub" style="color:#9df5ca;font-weight:700;">${esc(liveSyncHumanText)}</div>
          ${Array.isArray(log.appliedSummary) && log.appliedSummary.length
            ? `<div class="rio-mono" style="margin-top:3px;color:#e6ffef;">${log.appliedSummary.slice(0, 6).map((line) => `• ${esc(line)}`).join('<br/>')}</div>`
            : ''}
        </div>`
      : '';
    const reloadBox = showReloadBox
      ? `<div style="margin:5px 0;padding:6px 7px;border-radius:6px;border:1px solid rgba(240,168,60,0.65);background:rgba(68,42,18,0.45);">
          <div class="rio-row" style="gap:6px;">
            <span class="rio-sub" style="color:#ffd486;font-weight:700;">${esc(liveSyncHumanText)}</span>
            <button class="rio-btn pri" style="padding:2px 7px;font-size:10px;" data-act="reload-game">${L('Recarregar jogo', 'Reload game')}</button>
          </div>
          ${Array.isArray(log.appliedSummary) && log.appliedSummary.length
            ? `<div class="rio-mono" style="margin-top:3px;color:#fff4db;">${log.appliedSummary.slice(0, 6).map((line) => `• ${esc(line)}`).join('<br/>')}</div>`
            : ''}
        </div>`
      : '';
    return `<div class="rio-exec-log" style="border-color:rgba(230,184,76,0.55);">
      <div class="rio-row" style="margin-bottom:4px;">
        <strong style="color:var(--rio-gold-hi);">${L('Log de Execucao no Jogo', 'In-Game Execution Log')}</strong>
        <button class="rio-btn" data-act="clear-exec-log">${L('Limpar', 'Clear')}</button>
      </div>
      <div class="rio-sub" style="margin-bottom:4px;">
        ${esc(modeLabel)} ·
        <span class="rio-badge ok">APLICADO: ${num(log.okCount, 0)}</span>
        <span class="rio-badge warn">MANUAL: ${num(log.pendingInGameCount, 0)}</span>
        <span class="rio-badge veto">VETADO: ${vetoedNum}</span>
        <span class="rio-badge err">FALHOU: ${num(log.failedCount, 0)}</span>
        ${liveSyncBadgeHtml}
      </div>
      ${revertedBoxHtml}${combatLockHtml}${liveOkBox}${reloadBox}
      <div class="rio-divider"></div>
      <div class="rio-list" style="max-height:175px;">${stepRows}</div>
      <details class="rio-details" style="margin-top:6px;">
        <summary>
          <span>${L('Ver detalhes tecnicos', 'View technical details')}</span>
          <span class="rio-sub">${esc(liveSyncStatus || '-')}</span>
        </summary>
        <div class="rio-details-body" style="padding:4px 6px;">
          <div class="rio-mono" style="opacity:0.92;">${esc(seqMeta)} · rawHash: ${esc(STATE.rawHash || '-')}${esc(backupTxt)}</div>
          ${liveSyncDetail ? `<div class="rio-mono" style="color:#c9d6f8;">${esc(liveSyncDetail)}</div>` : ''}
          ${hooksLineHtml}
          ${rbEv ? `<div class="rio-mono" style="color:#d8e2fc;">readback: ${esc(rbEv.saveKeyMasked || '-')} | seq ${esc(rbEv.expectedSaveSeq)}→${esc(rbEv.actualSaveSeq)} | party ${esc((rbEv.expectedParty || []).join(','))} vs ${esc((rbEv.actualParty || []).join(','))} (${esc(rbEv.reason || '-')})</div>` : ''}
          ${(log.combatLock && log.combatLock.locked) ? `<div class="rio-mono" style="color:#ffd6da;">combatLock: ${esc(log.combatLock.reasonCode || '-')} (${esc(log.combatLock.source || '-')})</div>` : ''}
        </div>
      </details>
    </div>`;
  }

  function renderExecutionProgressBar(asOverlay) {
    const p = STATE.executionProgress;
    if (!p) return '';
    const txt = getLang() === 'en' ? p.labelEn : p.labelPt;
    const waitNote = p.active
      ? L('Aguarde — executando de forma transacional...', 'Please wait — executing transactionally...')
      : '';
    return `<div class="${asOverlay ? 'rio-progress-overlay' : 'rio-progress-box'}">
      <div class="rio-row" style="font-size:10px;">
        <strong style="color:${p.status === 'failed' ? '#ffb3ba' : 'var(--rio-gold-hi)'};">${esc(txt)}</strong>
        <span><strong>${p.pct}%</strong> · ${p.processedItems}/${p.totalItems} ${L('itens', 'items')}</span>
      </div>
      <div class="rio-progress-track"><div class="rio-progress-fill ${p.status === 'failed' ? 'failed' : ''}" style="width:${p.pct}%;"></div></div>
      ${waitNote ? `<div class="rio-sub" style="margin-top:2px;">${esc(waitNote)}</div>` : ''}
    </div>`;
  }

  function renderExecutionToggleBar() {
    const allowAuto = getAllowAutoApply();
    const manualMode = getManualChecklistMode();
    const statusCls = manualMode ? 'warn' : (allowAuto ? 'ok' : '');
    const statusTxt = manualMode
      ? L('Modo manual (checklist)', 'Manual checklist mode')
      : (allowAuto ? L('Auto-aplicar ativo (ao clicar/ativar)', 'Auto-apply ON (on toggle/click)') : L('Confirmacao por clique', 'Per-click confirm'));
    const reloadBar = STATE.needsGameReloadHint
      ? `<div class="rio-row" style="margin-top:5px;padding-top:5px;border-top:1px solid rgba(58,74,120,0.45);">
          <span class="rio-sub" style="color:#8af0ab;">${L('Save v3 atualizado! Recarregue se o jogo nao refletir.', 'Save v3 updated! Reload if game does not refresh.')}</span>
          <div style="display:flex;gap:4px;">
            <button class="rio-btn pri" style="padding:2px 6px;font-size:10px;" data-act="reload-game">${L('Recarregar jogo', 'Reload game')}</button>
            <button class="rio-btn" style="padding:2px 5px;font-size:10px;" data-act="dismiss-reload">x</button>
          </div>
        </div>`
      : '';
    return `<div class="rio-card" style="padding:6px 8px;margin-bottom:7px;background:rgba(13,18,36,0.8);">
      <div class="rio-row" style="gap:6px;flex-wrap:wrap;">
        <label class="rio-check" style="font-size:10.5px;">
          <input type="checkbox" data-act="toggle-allow-auto" ${allowAuto ? 'checked' : ''} />
          <span>${L('Permitir auto-equipar / aplicar', 'Allow auto-equip / apply')}</span>
        </label>
        <label class="rio-check" style="font-size:10.5px;">
          <input type="checkbox" data-act="toggle-manual-mode" ${manualMode ? 'checked' : ''} />
          <span>${L('Modo manual (checklist)', 'Manual mode (checklist)')}</span>
        </label>
        <span class="rio-badge ${statusCls}">${esc(statusTxt)}</span>
      </div>
      ${renderExecutionProgressBar(false)}
      ${reloadBar}
    </div>`;
  }

  function rarityBadgeHtml(rarity) {
    const r = String(rarity || '').toLowerCase();
    if (r === 'mythic' || r === 'mitico') return `<span class="rio-badge rio-rarity-mythic">${L('Mitico', 'Mythic')}</span>`;
    if (r === 'legendary' || r === 'lendario') return `<span class="rio-badge rio-rarity-legendary">${L('Lendario', 'Legendary')}</span>`;
    if (r === 'epic' || r === 'epico') return `<span class="rio-badge rio-rarity-epic">${L('Epico', 'Epic')}</span>`;
    if (!r) return '';
    return `<span class="rio-badge">${esc(r)}</span>`;
  }

  function friendlyOriginLabel(it) {
    if (!it || typeof it !== 'object') return '';
    if (it.fromHeroName) return L(`tirar de ${it.fromHeroName}`, `take from ${it.fromHeroName}`);
    if (it.category === 'equip' || it.category === 'gems' || it.category === 'cards') return L('da bolsa', 'from bag');
    return L('ficha atual', 'current sheet');
  }

  function renderQuickGuideCard() {
    const open = !!STATE.guideOpen;
    if (!open) {
      return `<div class="rio-guide-card" style="padding:5px 9px;">
        <div class="rio-row">
          <strong style="font-size:10.5px;color:#d6def5;">${L('Como usar', 'How to use')}</strong>
          <button class="rio-btn" style="padding:1px 7px;font-size:9.5px;" data-act="toggle-guide">${L('mostrar', 'show')}</button>
        </div>
      </div>`;
    }
    return `<div class="rio-guide-card">
      <div class="rio-row">
        <strong style="font-size:11px;color:var(--rio-gold-hi);">${L('Como usar (3 passos simples)', 'How to use (3 simple steps)')}</strong>
        <button class="rio-btn" style="padding:1px 7px;font-size:9.5px;" data-act="toggle-guide">${L('esconder', 'hide')}</button>
      </div>
      <ol>
        <li>${L('Escolha <strong>o desafio</strong> e <strong>quem vai lutar</strong> no Passo 1.', 'Pick <strong>the challenge</strong> and <strong>who goes</strong> in Step 1.')}</li>
        <li>${L('Veja no Passo 2 o dano novo e toque em qualquer heroi para conferir cada troca (de onde vem cada item).', 'Check the new DPS in Step 2 and tap any hero to see each swap (where each item comes from).')}</li>
        <li>${L('Clique em <strong>Aplicar Tudo</strong> — o app salva backup automatico e confere que nada sumiu.', 'Click <strong>Apply All</strong> — the app saves an automatic backup and verifies nothing is lost.')}</li>
      </ol>
    </div>`;
  }

  function renderStatGridRow(label, subLabel, statsObj, deltaObj, accentGreen) {
    const keys = [
      { k: 'str', pt: 'FOR', en: 'STR' },
      { k: 'agi', pt: 'AGI', en: 'AGI' },
      { k: 'vit', pt: 'VIT', en: 'VIT' },
      { k: 'int', pt: 'INT', en: 'INT' },
      { k: 'dex', pt: 'DES', en: 'DEX' },
      { k: 'luk', pt: 'SOR', en: 'LUK' },
    ];
    const boxes = keys.map((sk) => {
      const val = Math.round(num(statsObj && statsObj[sk.k], 0));
      const d = Math.round(num(deltaObj && deltaObj[sk.k], 0));
      const changed = d !== 0;
      const dHtml = changed ? `<div class="dlt ${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '+' : ''}${d}</div>` : '';
      return `<div class="rio-stat-box ${changed ? 'changed' : ''}">
        <div class="lbl">${getLang() === 'en' ? sk.en : sk.pt}</div>
        <div class="val">${val}</div>${dHtml}
      </div>`;
    }).join('');
    return `<div style="margin-top:5px;">
      <div style="font-size:9.8px;font-weight:700;color:${accentGreen ? '#8af0ab' : 'var(--rio-text)'};">${esc(label)}${subLabel ? ` <span style="font-weight:600;color:var(--rio-muted);">· ${esc(subLabel)}</span>` : ''}</div>
      <div class="rio-stat-grid">${boxes}</div>
    </div>`;
  }

  function renderHeroChangesDiffHtml(sim, heroIdFallback) {
    const slots = (sim && Array.isArray(sim.proposedTeamSlots)) ? sim.proposedTeamSlots.filter((sl) => sl && sl.created) : [];
    if (!slots.length || !STATE.save || !Array.isArray(STATE.save.heroes)) return '';
    const allItems = (sim && Array.isArray(sim.items)) ? sim.items : [];
    const heroChangeCount = (hid) => allItems.filter((it) => it && it.heroId === hid && it.category !== 'characters').length;

    let activeHid = STATE.selectedDiffHeroId || heroIdFallback || '';
    if (!slots.some((sl) => sl.heroId === activeHid)) {
      const withChanges = slots.find((sl) => heroChangeCount(sl.heroId) > 0);
      activeHid = withChanges ? withChanges.heroId : slots[0].heroId;
    }

    const pillsHtml = slots.map((sl) => {
      const n = heroChangeCount(sl.heroId);
      const isAct = sl.heroId === activeHid;
      const countTxt = n > 0 ? `${n}` : L('OK', 'OK');
      return `<button class="rio-hero-pill ${isAct ? 'active' : ''}" data-act="select-diff-hero" data-hero-id="${esc(sl.heroId)}">${esc(sl.name)} <span style="opacity:0.8;">(${countTxt})</span></button>`;
    }).join('');

    const hIdx = STATE.save.heroes.findIndex((h, idx) => getHeroId(h, idx) === activeHid);
    const selHero = hIdx >= 0 ? STATE.save.heroes[hIdx] : null;
    if (!selHero) return `<div class="rio-hero-pills">${pillsHtml}</div>`;

    const selSlotMeta = slots.find((sl) => sl.heroId === activeHid) || {};
    const heroItems = allItems.filter((it) => it && it.heroId === activeHid && it.category !== 'characters');
    const equipChanges = heroItems.filter((it) => it.category === 'equip');
    const cardChanges = heroItems.filter((it) => it.category === 'cards');
    const gemChanges = heroItems.filter((it) => it.category === 'gems');
    const skillChanges = heroItems.filter((it) => it.category === 'skills');
    const statChanges = heroItems.filter((it) => it.category === 'stats');

    const bySlot = new Map();
    const touchSlot = (sk) => {
      const key = String(sk || 'other');
      if (!bySlot.has(key)) bySlot.set(key, { equip: null, cards: [], gems: [] });
      return bySlot.get(key);
    };
    equipChanges.forEach((it) => { touchSlot(it.slotKey).equip = it; });
    cardChanges.forEach((it) => { touchSlot(it.slotKey).cards.push(it); });
    gemChanges.forEach((it) => { touchSlot(it.slotKey).gems.push(it); });

    const invMap = flushInventoryIndexSync(STATE.save);
    const diffRowsHtml = Array.from(bySlot.entries()).map(([sk, bucket]) => {
      const curEntry = (sk !== 'acc1+acc2' && CANONICAL_EQUIP_SLOTS.indexOf(sk) >= 0) ? resolveEquipEntry(selHero, sk, invMap) : { item: null };
      const curLabel = bucket.equip
        ? bucket.equip.fromLabel
        : (curEntry.item ? formatItemLabel(curEntry.item) : L('(vazio)', '(empty)'));
      const newLabel = bucket.equip ? bucket.equip.toLabel : curLabel;
      const originTxt = bucket.equip ? friendlyOriginLabel(bucket.equip) : L('item que ja esta com ele', 'already equipped');
      const cardBadges = bucket.cards.map((cd) => {
        const rmHtml = (cd.fromLabel && cd.fromLabel !== '(vazio)' && cd.fromLabel !== '(empty)')
          ? `<span class="rio-pill-rm">${L('tirar carta:', 'remove card:')} ${esc(cd.fromLabel)}</span> `
          : '';
        const addHtml = `<span class="rio-pill-add">${L('colocar carta:', 'add card:')} ${esc(cd.toLabel)} (${esc(friendlyOriginLabel(cd))})</span>`;
        return rmHtml + addHtml;
      }).join(' ');
      const gemBadges = bucket.gems.map((gm) => `<span class="rio-pill-gem">${L('engastar gema:', 'socket gem:')} ${esc(gm.toLabel)} (${esc(friendlyOriginLabel(gm))})</span>`).join(' ');
      const deltaDps = (bucket.equip ? num(bucket.equip.estimatedDpsDelta, 0) : 0)
        + bucket.cards.reduce((a, x) => a + num(x.estimatedDpsDelta, 0), 0)
        + bucket.gems.reduce((a, x) => a + num(x.estimatedDpsDelta, 0), 0);
      return `<div class="rio-diff-row">
        <div class="rio-row">
          <strong style="font-size:10.5px;color:var(--rio-gold-hi);">${esc(humanSlotLabel(sk))}</strong>
          ${deltaDps > 0 ? `<span class="rio-delta" style="font-size:10px;">+${fmtCompactNumber(deltaDps)}/s</span>` : ''}
        </div>
        <div class="rio-diff-swap">
          ${bucket.equip
            ? `<span class="rio-diff-old">${esc(curLabel)}</span><span>→</span><span class="rio-diff-new">${esc(newLabel)}</span>`
            : `<span class="rio-diff-new">${esc(curLabel)}</span>`}
          <span class="rio-pill-origin">${esc(originTxt)}</span>
        </div>
        ${(cardBadges || gemBadges) ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:2px;">${cardBadges}${gemBadges}</div>` : ''}
      </div>`;
    }).join('');

    const selCsp = extractHeroLoadoutCSP(selHero);
    const selSkills = extractHeroSkillEntries(selHero);
    const selArch = evaluateHeroArchetype(selHero, hIdx, invMap, STATE.save);
    const selDist = getHeroDistributedStats(selHero);
    const skillChangesHtml = skillChanges.map((sk) => `<div class="rio-diff-swap"><span class="rio-diff-old">${esc(sk.fromLabel)}</span><span>→</span><span class="rio-diff-new">${esc(sk.toLabel)}</span></div>`).join('');
    const statChangesHtml = statChanges.map((st) => `<div class="rio-diff-swap"><span class="rio-diff-old">${esc(st.fromLabel)}</span><span>→</span><span class="rio-diff-new">${esc(st.toLabel)}</span></div>`).join('');

    const allSlotsHtml = CANONICAL_EQUIP_SLOTS.map((slot) => {
      const cur = resolveEquipEntry(selHero, slot, invMap);
      if (!cur.item) return `<div class="rio-sub"><strong>${esc(humanSlotLabel(slot))}:</strong> ${L('(vazio)', '(empty)')}</div>`;
      const awk = getItemAwakening(cur.item);
      const gems = Array.isArray(cur.item.gems) ? cur.item.gems.filter(Boolean).map((g) => typeof g === 'string' ? g : (g.name || g.stat || '')).filter(Boolean) : [];
      const cards = Array.isArray(cur.item.cards) ? cur.item.cards.filter(Boolean).map((c) => typeof c === 'string' ? c : (c.name || c.defId || '')).filter(Boolean) : [];
      const extra = [gems.length ? `Gemas: ${esc(gems.join(', '))}` : '', cards.length ? `Cartas: ${esc(cards.join(', '))}` : ''].filter(Boolean).join(' · ');
      return `<div class="rio-sub" style="border-top:1px solid rgba(58,74,120,0.28);padding:2px 0;"><strong>${esc(humanSlotLabel(slot))}:</strong> ${esc(formatItemLabel(cur.item))}${awk > 0 ? ` ★${awk}` : ''}${extra ? ` <span style="color:#b8c7ef;">(${extra})</span>` : ''}</div>`;
    }).join('');

    const roleCls = normalizeRole(selSlotMeta.role) === 'tank' ? 'role-tank' : (normalizeRole(selSlotMeta.role) === 'support' ? 'role-support' : 'role-dps');
    return `<div class="rio-diff-box">
      <div class="rio-hero-pills">${pillsHtml}</div>
      <div class="rio-row" style="margin-bottom:4px;">
        <span><strong>${esc(selHero.name || activeHid)}</strong> <span class="rio-badge ${roleCls}">${esc(humanRoleLabel(selSlotMeta.role))}</span></span>
        <span class="rio-sub">${selArch.active ? `<span style="color:#8af0ab;">✓ ${esc(getLang() === 'en' ? selArch.nameEn : selArch.namePt)}</span>` : `<span style="color:#ffd486;">✗ ${esc(getLang() === 'en' ? selArch.hintEn : selArch.hintPt)}</span>`}</span>
      </div>
      ${diffRowsHtml || `<div class="rio-sub" style="color:#8af0ab;padding:4px 0;">✓ ${L(`Tudo certo com ${selHero.name || activeHid}! Ele ja esta com o melhor equipamento disponivel.`, `${selHero.name || activeHid} already has the best available gear!`)}</div>`}
      ${(skillChangesHtml || statChangesHtml) ? `<div class="rio-diff-row">
        <strong style="font-size:10px;color:var(--rio-gold-hi);">${L('Skills & Atributos', 'Skills & Stats')}</strong>
        ${skillChangesHtml}${statChangesHtml}
      </div>` : ''}
      <div class="rio-sub" style="margin-top:4px;border-top:1px solid rgba(58,74,120,0.3);padding-top:4px;">
        <strong>${L('Skills hoje:', 'Current skills:')}</strong> ${selCsp.c.length ? `Golpes: ${esc(selCsp.c.slice(0, 4).join(', '))}` : (selSkills.length ? esc(selSkills.slice(0, 5).map((x) => `${x[0]}(${x[1]})`).join(', ')) : L('nenhuma lida', 'none read'))}${selCsp.s.length ? ` · Suporte: ${esc(selCsp.s.slice(0, 3).join(', '))}` : ''}${selCsp.p.length ? ` · Passivas: ${esc(selCsp.p.slice(0, 3).join(', '))}` : ''}
      </div>
      <details class="rio-details" style="margin-top:5px;margin-bottom:0;">
        <summary style="padding:4px 8px;font-size:10px;"><span>${L('Ver todos os 10 slots equipados e atributos', 'View all 10 equipped slots & stats')}</span></summary>
        <div class="rio-details-body" style="padding-bottom:5px;">
          <div class="rio-sub" style="margin-bottom:3px;"><strong>FOR</strong> ${selDist.str} · <strong>AGI</strong> ${selDist.agi} · <strong>VIT</strong> ${selDist.vit} · <strong>INT</strong> ${selDist.int} · <strong>DES</strong> ${selDist.dex} · <strong>SOR</strong> ${selDist.luk}</div>
          <div class="rio-list" style="max-height:130px;">${allSlotsHtml}</div>
        </div>
      </details>
    </div>`;
  }

  function renderReloadHintIfNeeded() {
    if (!STATE.needsGameReloadHint) return '';
    return `<div class="rio-diff-box" style="margin-top:7px;border-color:rgba(60,208,112,0.55);">
      <div class="rio-row">
        <span class="rio-sub" style="color:#8af0ab;">${L('Save atualizado! Recarregue se o jogo nao atualizar sozinho.', 'Save updated! Reload if the game did not refresh.')}</span>
        <div style="display:flex;gap:4px;">
          <button class="rio-btn pri" style="padding:2px 7px;font-size:10px;" data-act="reload-game">${L('Recarregar', 'Reload')}</button>
          <button class="rio-btn" style="padding:2px 5px;font-size:10px;" data-act="dismiss-reload">x</button>
        </div>
      </div>
    </div>`;
  }

  function renderWhoGoesSectionHtml() {
    const whoGoesMode = getWhoGoesMode();
    const pickedHeroIds = getPickedHeroIds();
    const whoCards = [
      { id: 'current_party', pt: 'Grupo atual', en: 'Current party', subPt: 'Os herois que estao no grupo do save', subEn: 'Heroes currently in party' },
      { id: 'pick_heroes', pt: 'Escolher herois', en: 'Pick heroes', subPt: 'Voce marca ate 4 herois', subEn: 'You pick up to 4 heroes' },
      { id: 'best_comp', pt: 'Melhor composicao', en: 'Best comp', subPt: 'Compara os grupos de 4 da conta', subEn: 'Tests all 4-hero comps' },
    ].map((wm) => `<button class="rio-choice-card ${whoGoesMode === wm.id ? 'active' : ''}" data-act="who-goes" data-who="${wm.id}">
      <strong>${esc(getLang() === 'en' ? wm.en : wm.pt)}</strong>
      <small>${esc(getLang() === 'en' ? wm.subEn : wm.subPt)}</small>
    </button>`).join('');
    const pickHeroesHtml = (whoGoesMode === 'pick_heroes' && STATE.save && Array.isArray(STATE.save.heroes))
      ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;">${STATE.save.heroes.map((h, idx) => {
          const hid = getHeroId(h, idx);
          const chk = pickedHeroIds.indexOf(hid) >= 0;
          return `<button class="rio-btn ${chk ? 'pri' : ''}" style="padding:2px 7px;font-size:10px;" data-act="toggle-pick-hero" data-hero-id="${esc(hid)}">${chk ? '✓ ' : ''}${esc(h.name || hid)}</button>`;
        }).join('')}</div>`
      : '';
    return `<div class="rio-sub-lbl"><span class="rio-sub-letter">B</span><span>${L('Quem vai?', 'Who goes?')}</span></div>
      <div class="rio-choice-grid cols-3">${whoCards}</div>${pickHeroesHtml}`;
  }

  function renderDecksSectionHtml() {
    const selDecks = getSelectedDeckIds();
    return `<details class="rio-details" style="margin-top:7px;margin-bottom:0;">
      <summary style="padding:5px 8px;font-size:10px;">
        <span><span class="rio-sub-letter" style="margin-right:5px;">C</span>${L(`Decks do jogo (${selDecks.length}/${IN_GAME_DECK_MAX})`, `In-game decks (${selDecks.length}/${IN_GAME_DECK_MAX})`)}</span>
        <span class="rio-sub">${L('opcional', 'optional')}</span>
      </summary>
      <div class="rio-details-body" style="padding-bottom:6px;">
        <div class="rio-sub" style="margin-bottom:5px;">${L('Salva cada build como deck dentro do jogo para trocar com 1 clique.', 'Saves each build as an in-game deck for 1-click switching.')}</div>
        <div style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:6px;">
          ${IN_GAME_DECK_CATALOG.map((dk) => {
            const on = selDecks.indexOf(dk.deckId) >= 0;
            return `<button class="rio-btn ${on ? 'pri' : ''}" style="padding:2px 6px;font-size:9.5px;" data-act="toggle-deck-id" data-deck-id="${esc(dk.deckId)}">${on ? '✓ ' : ''}${esc(getLang() === 'en' ? dk.labelEn : dk.labelPt)}</button>`;
          }).join('')}
        </div>
        <button class="rio-btn pri" style="width:100%;" data-act="save-selected-decks" ${selDecks.length === 0 ? 'disabled' : ''}>${L(`Salvar ${selDecks.length} Deck(s) no Jogo`, `Save ${selDecks.length} Deck(s) In-Game`)}</button>
      </div>
    </details>`;
  }

  function renderActionableSubtabsHtml(sim) {
    const ap = sim && sim.actionablePlans ? sim.actionablePlans : null;
    if (!ap) return '';
    const allSimItems = sim && Array.isArray(sim.items) ? sim.items : [];
    const sub = STATE.activeActionSubtab || 'do_now';
    const doNowN = (ap.jaDaPraFazer ? ap.jaDaPraFazer.totalCount : 0) + allSimItems.filter((it) => it && it.category !== 'characters').length;
    const chaseN = (ap.correrAtras || []).length;
    const futN = (ap.valeUparFuturamente || []).length;
    const marN = (ap.marcos || []).length;
    const tabBtn = (id, label, count) => `<button class="rio-subtab ${sub === id ? 'active' : ''}" data-act="action-subtab" data-subtab="${id}">${esc(label)} <span class="rio-cnt">${count}</span></button>`;

    const renderAwakenCard = (u, isFuture) => {
      const selStar = Math.max(u.nextStar, Math.min(10, Math.round(num(STATE.awakeningSliderByItem[u.itemKey], u.nextStar))));
      const step = (u.projection || []).find((p) => p.star === selStar) || (u.projection && u.projection[0]) || null;
      const pctVal = step ? step.gainPct : u.gainPct;
      const barPct = Math.max(6, Math.min(100, Math.round((selStar / 10) * 100)));
      const copyBadge = isFuture
        ? `<span class="rio-pill-missing">${L(`voce tem ${u.copiesOwned}, faltam ${u.copiesMissing}`, `you have ${u.copiesOwned}, missing ${u.copiesMissing}`)}</span>`
        : `<span class="rio-pill-add">${L(`voce tem ${u.copiesOwned} livres`, `${u.copiesOwned} free copies`)}</span>`;
      return `<div class="rio-upg-card">
        <div class="rio-upg-pct">+${pctVal}%</div>
        <div class="rio-upg-body">
          <div class="rio-row"><strong style="font-size:11px;">${esc(u.itemName)} <span style="color:var(--rio-gold-hi);">★${u.curStar} → ★${u.nextStar}</span></strong></div>
          <div class="rio-sub" style="margin:1px 0 3px;">${esc(u.heroName)} · ${esc(humanSlotLabel(u.slotKey))}</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:3px;">
            ${copyBadge}
            <span class="rio-pill-origin">${L(`chance ${u.chancePct}%`, `${u.chancePct}% chance`)}</span>
            <span class="rio-pill-origin">${fmtCompactNumber(u.zenyCost)} zeny</span>
          </div>
          ${u.projection && u.projection.length > 0 ? `<div>
            <div class="rio-sub" style="font-size:9.3px;">${L('E se for subindo?', 'What if you push higher?')}</div>
            <input type="range" class="rio-star-range" min="${u.nextStar}" max="10" value="${selStar}" data-act="awaken-slider" data-item-key="${esc(u.itemKey)}" />
            <div class="rio-mini-bar"><div style="width:${barPct}%;"></div></div>
            <div class="rio-sub" style="font-size:9.3px;margin-top:2px;">★${selStar}: <strong style="color:#8af0ab;">+${step.gainPct}%</strong> · ${step.cumCopies} ${L('copias e', 'copies &')} ${fmtCompactNumber(step.cumZeny)} zeny ${L(`desde ★${u.curStar}`, `from ★${u.curStar}`)} · ${L(`chance ${step.chancePct}%`, `${step.chancePct}% chance`)}${step.milestone ? ` · ${L('marco:', 'milestone:')} <strong>${esc(step.milestone)}</strong>` : ''}</div>
          </div>` : ''}
        </div>
      </div>`;
    };

    let bodyHtml = '';
    if (sub === 'do_now') {
      const upHtml = (ap.jaDaPraFazer.uparAgora || []).map((u) => renderAwakenCard(u, false)).join('')
        || `<div class="rio-sub" style="padding:3px 0;">${L('Nenhum item com copias livres prontas para despertar agora.', 'No items with free copies ready to awaken.')}</div>`;
      const attrHtml = (ap.jaDaPraFazer.attributes || []).map((at) => {
        const hasFree = at.freePoints > 0;
        const freeRow = hasFree
          ? renderStatGridRow(
              L(`Com os pontos livres (+${at.withFreePoints.groupGainPct}% no grupo)`, `With free points (+${at.withFreePoints.groupGainPct}% party)`),
              getLang() === 'en' ? at.withFreePoints.noteEn : at.withFreePoints.notePt,
              Object.keys(at.currentStats || {}).reduce((acc, k) => { acc[k] = num(at.currentStats[k], 0) + num(at.withFreePoints.deltaByStat[k], 0); return acc; }, {}),
              at.withFreePoints.deltaByStat,
              true
            )
          : `<div class="rio-sub">${L('Sem pontos livres.', 'No free points.')}</div>`;
        const resetRow = (at.ifReset && Object.keys(at.ifReset.deltaByStat || {}).length)
          ? renderStatGridRow(
              L(`Se resetar (+${at.ifReset.groupGainPct}% grupo · +${at.ifReset.heroGainPct}% heroi)`, `If reset (+${at.ifReset.groupGainPct}% party · +${at.ifReset.heroGainPct}% hero)`),
              L('so informacao — o jogo cobra o reset', 'info only — reset costs zeny'),
              at.ifReset.targetStats,
              at.ifReset.deltaByStat,
              false
            )
          : '';
        return `<div class="rio-diff-box" style="margin-bottom:5px;">
          <strong style="font-size:10.5px;">${esc(at.heroName)}</strong> <span class="rio-sub">· ${at.freePoints} ${L('ponto(s) livre(s)', 'free point(s)')}</span>
          ${freeRow}${resetRow}
        </div>`;
      }).join('');
      const asc = ap.jaDaPraFazer.ascension;
      const ascRows = (asc.nextBestNodes || []).slice(0, 6).map((nd) => `<tr><td>${esc(getLang() === 'en' ? nd.nameEn : nd.namePt)}</td><td>${nd.curLevel}→${nd.nextLevel}</td><td>${nd.cost}</td><td class="rio-delta">+${nd.gainPct}%</td><td>${nd.missingCrystals}</td></tr>`).join('');
      bodyHtml = `
        <div style="margin-bottom:8px;">
          <div class="rio-sub-lbl" style="margin-top:0;">${L('Trocas de equipamento, cartas e skills', 'Gear, card & skill swaps')}</div>
          ${renderHeroChangesDiffHtml(sim, STATE.selectedHeroDetailId)}
        </div>
        <div style="margin-bottom:8px;">
          <div class="rio-sub-lbl">${L('Upar agora (★ com copias livres)', 'Upgrade now (★ free copies)')}</div>
          ${upHtml}
        </div>
        <div style="margin-bottom:8px;">
          <div class="rio-sub-lbl">${L('Atributos', 'Attributes')}</div>
          <div class="rio-sub" style="margin-bottom:5px;">${L('<strong>Com pontos livres</strong> ja esta somado e o Aplicar coloca no jogo. <strong>Se resetar</strong> e so informacao.', '<strong>With free points</strong> is already included and applied. <strong>If reset</strong> is info only.')}</div>
          ${attrHtml}
        </div>
        <details class="rio-details" style="margin-bottom:0;">
          <summary><span>${L(`Ascensao (${asc.freeCrystals} cristais livres)`, `Ascension (${asc.freeCrystals} free crystals)`)}</span><span class="rio-sub">${L('ver tabela', 'view table')}</span></summary>
          <div class="rio-details-body">
            <div class="rio-sub" style="margin-bottom:4px;">${(asc.spendNow || []).length ? asc.spendNow.map((x) => `<strong>${esc(x.namePt)}</strong> ${x.fromLv}→${x.toLv} (${x.cost})`).join(' · ') : L('Nenhum no acessivel com os cristais livres atuais.', 'No affordable node.')}</div>
            <table style="width:100%;border-collapse:collapse;font-size:9.3px;"><thead><tr style="text-align:left;border-bottom:1px solid var(--rio-border);color:var(--rio-muted);"><th>${L('No', 'Node')}</th><th>${L('Nv', 'Lv')}</th><th>${L('Custo', 'Cost')}</th><th>${L('Ganho', 'Gain')}</th><th>${L('Faltam', 'Need')}</th></tr></thead><tbody>${ascRows}</tbody></table>
          </div>
        </details>`;
    } else if (sub === 'chase') {
      bodyHtml = `<div class="rio-sub" style="margin-bottom:6px;">${L('Itens que a conta ainda nao tem, testados em <strong>+20 sem estrela</strong>. O +20 e o refino maximo.', 'Items not owned yet, tested at <strong>+20 with 0 stars</strong>.')}</div>`
        + ((ap.correrAtras || []).map((c) => `<div class="rio-upg-card chase">
            <div class="rio-upg-pct">+${c.gainPct}%</div>
            <div class="rio-upg-body">
              <div class="rio-row"><span><strong style="font-size:11px;">${esc(c.name)}</strong> ${rarityBadgeHtml(c.rarity)}</span></div>
              <div class="rio-sub">${esc(c.heroName)} · ${esc(humanSlotLabel(c.slotKey))} · ${L('no lugar de', 'replaces')} <strong>${esc(c.replacesLabel)}</strong></div>
              ${(c.droppedBy || []).length ? `<details class="rio-details" style="margin-top:4px;margin-bottom:0;"><summary style="padding:3px 7px;font-size:9.5px;"><span>${L('onde dropa ›', 'where it drops ›')}</span></summary><div class="rio-details-body rio-sub">${esc(c.droppedBy.join(', '))}</div></details>` : ''}
            </div>
          </div>`).join('') || `<div class="rio-sub">${L('Nenhum item superior ausente encontrado no catalogo.', 'No superior missing item found.')}</div>`);
    } else if (sub === 'future') {
      bodyHtml = `<div class="rio-sub" style="margin-bottom:6px;">${L('Itens que voce ja tem e cuja proxima estrela aumenta o dano, mas ainda faltam copias.', 'Items you own that gain power with more stars, but still need copies.')}</div>`
        + ((ap.valeUparFuturamente || []).map((u) => renderAwakenCard(u, true)).join('') || `<div class="rio-sub">${L('Nenhum item pendente de copias.', 'No items missing copies.')}</div>`);
    } else {
      bodyHtml = `<div class="rio-sub" style="margin-bottom:6px;">${L('Para itens ★3 ou mais. <strong>E so recomendacao:</strong> a troca de marco e feita por voce dentro do jogo.', 'For ★3+ items. <strong>Recommendation only:</strong> changed manually in-game.')}</div>`
        + ((ap.marcos || []).map((mk) => `<div class="rio-upg-card">
            <div class="rio-upg-pct">+${mk.gainPct}%</div>
            <div class="rio-upg-body">
              <strong style="font-size:11px;">${esc(mk.itemName)} <span style="color:var(--rio-gold-hi);">★${mk.curStar}</span></strong>
              <div class="rio-sub" style="margin-bottom:3px;">${esc(mk.heroName)} · ${esc(humanSlotLabel(mk.slotKey))}</div>
              ${mk.swaps.map((sw) => `<div class="rio-sub" style="color:var(--rio-text);"><span style="color:var(--rio-gold-hi);">★${sw.star}</span> ${esc(sw.from)} → <strong>${esc(sw.to)}</strong></div>`).join('')}
            </div>
          </div>`).join('') || `<div class="rio-sub">${L('Nenhuma troca de marco recomendada para itens ★3+.', 'No milestone swaps recommended.')}</div>`);
    }

    return `<div class="rio-step-card">
      <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-step-num">3</span><span>${L('O que mudar e evoluir', 'What to change & upgrade')}</span></div></div>
      <div class="rio-subtabs">
        ${tabBtn('do_now', L('Ja da pra fazer', 'Do now'), doNowN)}
        ${tabBtn('chase', L('Correr atras', 'Chase'), chaseN)}
        ${tabBtn('future', L('Vale upar futuramente', 'Future'), futN)}
        ${tabBtn('marcos', L('Marcos', 'Milestones'), marN)}
      </div>
      ${bodyHtml}
    </div>`;
  }

  function renderOptimizeTab() {
    if (!STATE.save) {
      return `<div class="rio-step-card">
        <div style="font-weight:700;margin-bottom:4px;">${L('Nenhum save v3 ativo encontrado', 'No active v3 save found')}</div>
        <div class="rio-sub">${L('Aguardando idle-ragnarok-save-v3::<uuid> (saves ::guest sao ignorados).', 'Waiting for idle-ragnarok-save-v3::<uuid> (::guest saves are ignored).')}</div>
        <button class="rio-btn pri" style="margin-top:8px;" data-act="refresh">${L('Reler save', 'Re-read save')}</button>
      </div>`;
    }

    const rawMode = getMode();
    const mode = rawMode === 'abismo' ? 'wb_morroc' : rawMode;
    const target = getTarget();
    const sim = STATE.lastSimulation && rawMode !== 'abismo'
      ? STATE.lastSimulation
      : buildDetailedSimulationReport(STATE.save, { mode, target });
    if (rawMode !== 'abismo') STATE.lastSimulation = sim;
    STATE.lastPlan = STATE.lastPlan || analyzeEquipOptimizations(STATE.save);
    const dps = sim.dps || { before: { modeDps: 0 }, after: { modeDps: 0 }, deltaAbs: 0, deltaPct: 0 };
    const live = STATE.liveContentState || readLiveContentState(STATE.save);
    const fresh = getFreshnessSummary(mode);
    const isWbMode = mode === 'wb_freya' || mode === 'wb_morroc' || mode === 'wb';

    const topChoiceCard = (mKey, title, subtitle, isActive) =>
      `<button class="rio-choice-card ${isActive ? 'active' : ''}" data-act="mode-pill" data-mode="${mKey}"><strong>${title}</strong><small>${esc(subtitle)}</small></button>`;

    const wbSubSelectorHtml = isWbMode ? `<div class="rio-choice-grid" style="margin-top:6px;">
      ${topChoiceCard('wb_morroc', `SATAN MOROCC${live.activeWorldBoss === 'wb_morroc' ? ' ★' : ''}`, L('Sombra 4 · Demonio · Grande', 'Shadow 4 · Demon · Large'), mode === 'wb_morroc' || (mode === 'wb' && live.activeWorldBoss === 'wb_morroc'))}
      ${topChoiceCard('wb_freya', `TWISTED GOD FREYJA${live.activeWorldBoss === 'wb_freya' ? ' ★' : ''}`, L('Sagrado 2 · Anjo · Medio', 'Holy 2 · Angel · Medium'), mode === 'wb_freya' || (mode === 'wb' && live.activeWorldBoss !== 'wb_morroc'))}
    </div>` : '';

    const gbPanelHtml = mode === 'guild_boss' ? (() => {
      const gb = (live && live.guildBoss) || getActiveContentBossProfile('guild_boss');
      const gbOv = getGuildBossOverride();
      const gbBtns = [`<button class="rio-mode-pill ${gbOv === 'auto' ? 'active' : ''}" style="padding:3px 7px;font-size:9.5px;" data-act="guild-boss-type" data-gb-type="auto">${L('Auto', 'Auto')}</button>`]
        .concat(GUILD_BOSS_TYPE_ORDER.map((tid) => {
          const sp = GUILD_BOSS_TYPES[tid];
          return `<button class="rio-mode-pill ${gbOv === tid ? 'active' : ''}" style="padding:3px 7px;font-size:9.5px;" data-act="guild-boss-type" data-gb-type="${tid}">${esc(getLang() === 'en' ? sp.labelEn : sp.labelPt)}</button>`;
        })).join('');
      return `<div class="rio-diff-box" style="margin-top:6px;">
        <div class="rio-sub" style="margin-bottom:4px;"><strong style="color:var(--rio-gold-hi);">${esc(getLang() === 'en' ? gb.nameEn : gb.namePt)}</strong> · ${esc(getLang() === 'en' ? gb.elementLabelEn : gb.elementLabelPt)} · ${esc(getLang() === 'en' ? gb.raceLabelEn : gb.raceLabelPt)}</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">${gbBtns}</div>
      </div>`;
    })() : '';

    const covilPanelHtml = mode === 'covil' ? (() => {
      const selCovil = getSelectedCovilId();
      return `<div class="rio-choice-grid" style="margin-top:6px;">${COVIL_BOSS_ORDER.map((cid) => {
        const cv = COVIL_BOSS_CATALOG[cid];
        return `<button class="rio-choice-card ${selCovil === cid ? 'active' : ''}" data-act="covil-boss" data-covil-id="${cid}"><strong>${esc(getLang() === 'en' ? cv.labelEn : cv.labelPt)}</strong><small>${L('1 deck: o time da fase 3', '1 deck: phase 3 team')}</small></button>`;
      }).join('')}</div>`;
    })() : '';

    const pkgCount = (sim.fullTeamPackageIds || []).length;
    const allSimItems = Array.isArray(sim.items) ? sim.items : [];
    const roleBadgeCls = (r) => {
      const nr = normalizeRole(r);
      return nr === 'tank' ? 'role-tank' : (nr === 'support' ? 'role-support' : 'role-dps');
    };
    const teamTilesHtml = (sim.proposedTeamSlots || []).map((sl) => {
      const heroSwaps = sl.created ? allSimItems.filter((it) => it && it.heroId === sl.heroId && it.category !== 'characters').length : 0;
      const isSelected = sl.created && (STATE.selectedDiffHeroId === sl.heroId || STATE.selectedHeroDetailId === sl.heroId);
      const clsObj = sl.classId ? RAGNAIDLE_CLASSES.find((c) => c.id === sl.classId) : null;
      return `<div class="rio-hero-tile ${sl.created ? '' : 'uncreated'} ${isSelected ? 'selected' : ''}" ${sl.created ? `data-act="inspect-hero" data-hero-id="${esc(sl.heroId)}"` : ''}>
        <div class="rio-row" style="margin-bottom:2px;">
          <strong style="font-size:10.5px;">${esc(sl.name)}</strong>
          <span class="rio-badge ${roleBadgeCls(sl.role)}">${esc(humanRoleLabel(sl.role))}</span>
        </div>
        <div class="rio-sub" style="font-size:9.5px;">${sl.created ? esc(clsObj ? clsObj.name : humanRoleLabel(sl.role)) : L('Nao criada', 'Not created')}</div>
        <div style="font-size:12px;font-weight:800;color:#f6f8ff;margin-top:2px;">${sl.created ? `${fmtCompactNumber(sl.dpsEst)}/s` : '—'}</div>
        ${sl.created ? `<div style="font-size:9.3px;color:${heroSwaps > 0 ? 'var(--rio-gold-hi)' : '#8af0ab'};margin-top:2px;font-weight:700;">${heroSwaps > 0 ? L(`Ver ${heroSwaps} troca(s) ▾`, `${heroSwaps} swap(s) ▾`) : L('Otimo ✓', 'Optimal ✓')}</div>` : ''}
      </div>`;
    }).join('');

    return `
      ${renderPartialCatalogNotice()}
      ${renderQuickGuideCard()}

      <div class="rio-step-card ${fresh.pulsing && fresh.changedHero ? 'rio-pulse' : ''}">
        <div class="rio-step-hdr">
          <div class="rio-step-title"><span class="rio-step-num">1</span><span>${L('Configurar a simulacao', 'Set up simulation')}</span></div>
          <button class="rio-btn" style="padding:2px 8px;font-size:10px;" data-act="refresh">${L('Atualizar', 'Refresh')}</button>
        </div>
        <div class="rio-sub-lbl"><span class="rio-sub-letter">A</span><span>${L('O que voce vai enfrentar?', 'What are you fighting?')}</span></div>
        <div class="rio-choice-grid cols-4">
          ${topChoiceCard('wb_morroc', L('Chefe Mundial', 'World Boss'), L('alvo unico', 'single target'), isWbMode)}
          ${topChoiceCard('guild_boss', L('Chefe da Guilda', 'Guild Boss'), L('guardiao da semana', 'weekly guardian'), mode === 'guild_boss')}
          ${topChoiceCard('torre', L('Torre de Thanatos', 'Thanatos Tower'), L('monstros e chefe do andar', 'floor mobs & boss'), mode === 'torre')}
          ${topChoiceCard('covil', L('Covil', 'Lair'), L('3 fases, um time por fase', '3 phases, 1 team each'), mode === 'covil')}
        </div>
        ${wbSubSelectorHtml}
        ${gbPanelHtml}
        ${covilPanelHtml}
        ${renderWhoGoesSectionHtml()}
        ${renderDecksSectionHtml()}
      </div>

      <div class="rio-step-card result">
        <div class="rio-step-hdr">
          <div class="rio-step-title"><span class="rio-step-num">2</span><span>${L('Comp pronta', 'Ready team')}</span></div>
        </div>
        <div class="rio-result-banner">
          <div class="rio-row" style="align-items:baseline;">
            <div class="rio-big-dps">${fmtCompactNumber(dps.after.modeDps)}<span style="font-size:12px;font-weight:600;color:var(--rio-muted);">/s</span></div>
            <span class="rio-gain-pill ${dps.deltaAbs > 0 ? '' : 'flat'}">${dps.deltaAbs > 0 ? `+${dps.deltaPct.toFixed(1)}%` : L('ja e o melhor', 'already best')}</span>
          </div>
          <div class="rio-sub" style="margin-top:3px;">${L(`hoje ${fmtCompactNumber(dps.before.modeDps)}/s · ${pkgCount} troca(s)`, `now ${fmtCompactNumber(dps.before.modeDps)}/s · ${pkgCount} swap(s)`)}</div>
        </div>
        <div class="rio-hero-grid">${teamTilesHtml}</div>
        <div class="rio-cta-row">
          <button class="rio-btn hero-cta" data-act="apply-all-atomic" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`Aplicar Tudo (${pkgCount})`, `Apply All (${pkgCount})`)}</button>
          <button class="rio-btn gem-cta" data-act="socket-gems-native" title="${L('Engastar e gratis; remover depois custa recursos no jogo.', 'Socketing is free; removing costs resources.')}">${L('Engastar Gemas', 'Socket Gems')}</button>
          <button class="rio-btn" data-act="open-official-builder">${L('Ver no Builder', 'Open Builder')}</button>
        </div>
        ${renderReloadHintIfNeeded()}
      </div>

      ${renderActionableSubtabsHtml(sim)}
    `;
  }

  function renderAbyssNightmareTab() {
    if (!STATE.save) {
      return `<div class="rio-step-card">
        <div style="font-weight:700;margin-bottom:4px;">${L('Nenhum save v3 ativo encontrado', 'No active v3 save found')}</div>
        <button class="rio-btn pri" style="margin-top:8px;" data-act="refresh">${L('Reler save', 'Re-read save')}</button>
      </div>`;
    }
    const sim = buildDetailedSimulationReport(STATE.save, { mode: 'abismo', target: getTarget(), force: false });
    const abyssSt = sim.abyssState;
    const abyssSim = sim.abyssSimulation;
    if (!abyssSt) return `<div class="rio-step-card"><div class="rio-sub">${L('Dados de Pesadelo e Abismo indisponiveis.', 'Abyss data unavailable.')}</div></div>`;
    const mCfg = abyssSt.mapCfg;
    const diffLabels = { normal: 'Normal', pesadelo: L('Pesadelo', 'Nightmare'), abismo: L('Abismo', 'Abyss') };
    const mapCards = ABYSS_MAP_ORDER.map((mid) => {
      const mc = ABYSS_MAP_CATALOG[mid];
      return `<button class="rio-choice-card ${abyssSt.mapId === mid ? 'active' : ''}" data-act="abyss-map" data-map="${mid}">
        <strong>${esc(getLang() === 'en' ? mc.labelEn : mc.labelPt)}</strong>
        <small>MVP: ${esc(getLang() === 'en' ? mc.mvpEn : mc.mvpPt)}</small>
      </button>`;
    }).join('');
    const diffBtns = ABYSS_DIFFICULTIES.map((df) =>
      `<button class="rio-mode-pill ${abyssSt.difficulty === df ? 'active' : ''}" style="padding:3px 10px;font-size:10px;" data-act="abyss-diff" data-diff="${df}">${esc(diffLabels[df])}</button>`
    ).join('');

    const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${String(s).replace('.', ',')} s`);
    const renderRows = (rows) => (rows || []).map((r) => `<tr>
      <td><strong>${esc(r.name)}</strong><div class="rio-sub" style="font-size:8.5px;">${esc(humanRoleLabel(r.role))} · ${r.damageType === 'magic' ? L('magia', 'magic') : L('fisico', 'phys')}</div></td>
      <td>${fmtCompactNumber(r.maxHp)}</td>
      <td>${fmtCompactNumber(r.areaDps)}/s</td>
      <td>${fmtCompactNumber(r.incomingDps)}/s</td>
      <td>${fmtCompactNumber(r.totalHealPerSec)}/s</td>
      <td><strong style="color:${r.holdsCommon ? '#8af0ab' : '#ffb3ba'};">${r.holdsCommon ? L('aguenta', 'holds') : L('cai', 'dies')}</strong></td>
      <td>${r.uptimePct}%</td>
    </tr>`).join('');
    const pkgCount = (sim.fullTeamPackageIds || []).length;
    const kpiHtml = abyssSim ? (() => {
      const k = abyssSim.kpis;
      return `<div class="rio-dps-grid" style="grid-template-columns:1fr 1fr;gap:6px;margin-bottom:7px;">
        <div class="rio-dps-box"><div class="rio-sub">${L('Monstros comuns/min', 'Common mobs/min')}</div><div style="font-size:15px;font-weight:800;">${String(k.commonPerMin).replace('.', ',')}</div><div class="rio-sub">${L(`hoje ${k.commonPerMinCurrent} · chegam ${k.spawnsPerMin}/min`, `now ${k.commonPerMinCurrent} · spawn ${k.spawnsPerMin}/min`)}</div></div>
        <div class="rio-dps-box"><div class="rio-sub">${L('Cada monstro comum', 'Per common mob')}</div><div style="font-size:15px;font-weight:800;">${esc(fmtSec(k.secPerCommon))}</div><div class="rio-sub">${fmtCompactNumber(k.commonHp)} ${L('de vida', 'HP')}</div></div>
        <div class="rio-dps-box"><div class="rio-sub">MVP</div><div style="font-size:15px;font-weight:800;">${esc(fmtSec(k.secPerMvp))}</div><div class="rio-sub">${fmtCompactNumber(k.mvpHp)} ${L('de vida', 'HP')}</div></div>
        <div class="rio-dps-box"><div class="rio-sub">${L('Em campo', 'On field')}</div><div style="font-size:15px;font-weight:800;">${k.mobsOnField} ${L('mobs', 'mobs')}</div><div class="rio-sub" style="font-size:8.8px;">${esc((k.mobNames || []).slice(0, 2).join(', '))}</div></div>
      </div>
      <div class="rio-sub" style="margin-bottom:6px;">${L(`pocao ${abyssSim.rules.potionHealPct}% · cura ${Math.round(abyssSim.rules.healEfficiency * 100)}% · roubo de vida ${Math.round(abyssSim.rules.lifestealEfficiency * 100)}% · tanque 85% · revive ${abyssSim.rules.reviveDelaySec}s`, `potion ${abyssSim.rules.potionHealPct}% · heal ${Math.round(abyssSim.rules.healEfficiency * 100)}% · lifesteal ${Math.round(abyssSim.rules.lifestealEfficiency * 100)}% · tank 85% · revive ${abyssSim.rules.reviveDelaySec}s`)}</div>
      <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;">
        <thead><tr style="border-bottom:1px solid var(--rio-border);text-align:left;color:var(--rio-muted);"><th>${L('Heroi', 'Hero')}</th><th>HP</th><th>DPS</th><th>${L('Recebe', 'Taken')}</th><th>${L('Cura', 'Heal')}</th><th>${L('Aguenta?', 'Holds?')}</th><th>%</th></tr></thead>
        <tbody>${renderRows(abyssSim.suggested.heroRows)}</tbody>
      </table></div>
      <details class="rio-details" style="margin-top:6px;margin-bottom:0;"><summary style="padding:5px 8px;font-size:10px;"><span>${L('Com a build de hoje', 'With current build')}</span></summary><div class="rio-details-body" style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;"><tbody>${renderRows(abyssSim.current.heroRows)}</tbody></table></div></details>`;
    })() : '';

    return `
      ${renderPartialCatalogNotice()}
      <div class="rio-step-card">
        <div class="rio-step-hdr">
          <div class="rio-step-title"><span class="rio-step-num">1</span><span>${L('Pesadelo e Abismo', 'Nightmare & Abyss')}</span></div>
          <button class="rio-btn" style="padding:2px 8px;font-size:10px;" data-act="refresh">${L('Atualizar', 'Refresh')}</button>
        </div>
        <div class="rio-choice-grid" style="margin-bottom:6px;">${mapCards}</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;">${diffBtns}</div>
        <div class="rio-sub" style="color:var(--rio-text);margin-bottom:3px;">
          <strong>${L('Regra especial:', 'Special rule:')}</strong>
          ${abyssSt.specialRuleActive
            ? `<span style="color:#ffd486;">${esc(getLang() === 'en' ? mCfg.specialRuleNameEn : mCfg.specialRuleNamePt)}</span> — ${esc(getLang() === 'en' ? mCfg.specialRuleEn : mCfg.specialRulePt)}`
            : `<span style="color:var(--rio-muted);">${L(`nao vale no ${diffLabels[abyssSt.difficulty]} (so no Abismo)`, `Abyss only`)}</span>`}
        </div>
        <div class="rio-sub"><strong>${esc(getLang() === 'en' ? mCfg.trialNameEn : mCfg.trialNamePt)}:</strong> ${esc(getLang() === 'en' ? mCfg.trialDescEn : mCfg.trialDescPt)}</div>
        ${abyssSt.liveVerdict !== 'none' ? `<div class="rio-surv-strip ${abyssSt.liveVerdict === 'verifying_in_game' ? '' : 'risk'}" style="margin-top:5px;">${esc(abyssSt.liveVerdictText)}</div>` : ''}
      </div>

      <div class="rio-step-card result">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-step-num">2</span><span>${L('Resultado da simulacao', 'Simulation result')}</span></div></div>
        ${kpiHtml}
        <div class="rio-cta-row">
          <button class="rio-btn hero-cta" data-act="apply-all-atomic" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`Aplicar Tudo (${pkgCount})`, `Apply All (${pkgCount})`)}</button>
          <button class="rio-btn gem-cta" data-act="socket-gems-native">${L('Engastar Gemas', 'Socket Gems')}</button>
          <button class="rio-btn" data-act="open-official-builder">${L('Ver no Builder', 'Open Builder')}</button>
        </div>
        ${renderReloadHintIfNeeded()}
      </div>

      <div class="rio-step-card">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-step-num">3</span><span>${L('Trocas recomendadas', 'Recommended swaps')}</span></div></div>
        ${renderHeroChangesDiffHtml(sim, STATE.selectedHeroDetailId)}
      </div>
    `;
  }

  function renderEquipTab() {
    if (!STATE.save) return `<div class="rio-card"><span class="rio-sub">${L('Carregue um save v3 para otimizar equipamentos, gemas e cartas.', 'Load a v3 save to optimize gear, gems and cards.')}</span></div>`;
    const mode = getMode();
    const target = getTarget();
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { mode, target });
    STATE.lastSimulation = sim;
    const grouped = sim.groupedByCategory || {};
    const eqList = Array.isArray(grouped.equip) ? grouped.equip : [];
    const gemList = Array.isArray(grouped.gems) ? grouped.gems : [];
    const cardList = Array.isArray(grouped.cards) ? grouped.cards : [];
    const totalScope = eqList.length + gemList.length + cardList.length;
    const conflicts = Array.isArray(sim.skippedConflicts) ? sim.skippedConflicts : [];

    const renderGroup = (title, list) => {
      if (!list.length) return `<div class="rio-card"><div class="rio-row"><strong>${esc(title)}</strong><span class="rio-badge ok">0</span></div><div class="rio-sub">${L('Sem melhorias acima do limiar.', 'No upgrades above threshold.')}</div></div>`;
      const rows = list.map((it) => {
        const queued = STATE.queue.some((q) => q.id === it.id);
        const confCls = it.confidence === 'high' ? 'ok' : (it.confidence === 'medium' ? 'warn' : 'err');
        const xfer = friendlyOriginLabel(it);
        return `<div class="rio-card" style="margin-bottom:6px;padding:7px 9px;">
          <div class="rio-row">
            <strong>${esc(it.heroName)} · ${esc(humanSlotLabel(it.slotKey))}</strong>
            <span class="rio-delta">+${fmtCompactNumber(num(it.estimatedDpsDelta, 0))}/s</span>
          </div>
          <div class="rio-diff-swap" style="margin:2px 0;">
            <span class="rio-diff-old">${esc(it.fromLabel)}</span><span>→</span><span class="rio-diff-new">${esc(it.toLabel)}</span>
            ${xfer ? `<span class="rio-pill-origin">${esc(xfer)}</span>` : ''}
          </div>
          <div class="rio-row" style="margin-top:4px;">
            <span><span class="rio-badge ${confCls}">${esc(humanConfidenceLabel(it.confidence))}</span> <span class="rio-sub">${esc(it.costSummary || '')}</span></span>
            <button class="rio-btn" style="padding:2px 7px;font-size:10px;" data-act="enqueue-sim" data-id="${esc(it.id)}" ${queued ? 'disabled' : ''}>${queued ? L('Na Fila', 'Queued') : L('+ Fila', '+ Queue')}</button>
          </div>
        </div>`;
      }).join('');
      return `<div class="rio-sub" style="font-weight:700;margin:6px 0 3px;color:var(--rio-gold-hi);">${esc(title)} (${list.length})</div>${rows}`;
    };

    const conflictBox = conflicts.length
      ? `<div class="rio-card" style="border-color:rgba(240,168,60,0.65);background:rgba(68,42,18,0.42);">
          <strong style="color:#ffd486;">${L(`Trocas repetidas evitadas (${conflicts.length})`, `Duplicate swaps skipped (${conflicts.length})`)}</strong>
          ${conflicts.slice(0, 5).map((cf) => `<div class="rio-mono" style="margin-top:2px;">• ${esc(getLang() === 'en' ? cf.reasonEn : cf.reasonPt)}</div>`).join('')}
        </div>`
      : '';

    return `
      ${renderExecutionToggleBar()}
      ${renderPartialCatalogNotice()}
      <div class="rio-card" style="border-color:var(--rio-gold);">
        <div class="rio-row" style="margin-bottom:4px;">
          <strong style="color:var(--rio-gold-hi);">${L('Equipamentos, Gemas & Cartas', 'Equipment, Gems & Cards')}</strong>
          <span class="rio-badge ok">${totalScope}</span>
        </div>
        <div class="rio-sub" style="margin-bottom:6px;">
          ${L('Equipamentos, gemas e cartas prontos para melhorar seu time sem repetir a mesma peca.', 'Equipment, gems and cards ready to upgrade your team without reusing the same item.')}
        </div>
        <button class="rio-btn hero-cta" data-act="apply-equip-scope" ${STATE.approvalRunning ? 'disabled' : ''}>
          ${L(`Melhorar / Equipar (${totalScope})`, `Upgrade / Equip (${totalScope})`)}
        </button>
      </div>
      ${conflictBox}
      ${renderEquipConfirmationCard()}
      ${renderLastExecutionLogCard()}
      ${renderGroup(L('Equipamentos (10 slots)', 'Equipment (10 slots)'), eqList)}
      ${renderGroup(L('Gemas', 'Gems'), gemList)}
      ${renderGroup(L('Cartas', 'Cards'), cardList)}
    `;
  }

  function renderSkillsStatsTab() {
    if (!STATE.save) return `<div class="rio-card"><span class="rio-sub">${L('Carregue um save v3 para otimizar skills e atributos.', 'Load a v3 save to optimize skills and stats.')}</span></div>`;
    const mode = getMode();
    const target = getTarget();
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { mode, target });
    STATE.lastSimulation = sim;
    const grouped = sim.groupedByCategory || {};
    const skList = Array.isArray(grouped.skills) ? grouped.skills : [];
    const stList = Array.isArray(grouped.stats) ? grouped.stats : [];
    const totalScope = skList.length + stList.length;

    const renderGroup = (title, list) => {
      if (!list.length) return `<div class="rio-card"><div class="rio-row"><strong>${esc(title)}</strong><span class="rio-badge ok">0</span></div><div class="rio-sub">${L('Nenhum ajuste pendente.', 'No pending adjustments.')}</div></div>`;
      return `<div class="rio-sub" style="font-weight:700;margin:6px 0 3px;color:var(--rio-gold-hi);">${esc(title)} (${list.length})</div>`
        + list.map((it) => {
          const queued = STATE.queue.some((q) => q.id === it.id);
          return `<div class="rio-card" style="margin-bottom:6px;padding:7px 9px;">
            <div class="rio-row">
              <strong>${esc(it.heroName)} · ${esc(humanSlotLabel(it.slotKey))}</strong>
              <span class="rio-delta">+${fmtCompactNumber(num(it.estimatedDpsDelta, 0))}/s</span>
            </div>
            <div class="rio-diff-swap" style="margin:2px 0;">
              <span class="rio-diff-old">${esc(it.fromLabel)}</span><span>→</span><span class="rio-diff-new">${esc(it.toLabel)}</span>
            </div>
            <div class="rio-row" style="margin-top:4px;">
              <span class="rio-sub">${esc(it.costSummary || '')}</span>
              <button class="rio-btn" style="padding:2px 7px;font-size:10px;" data-act="enqueue-sim" data-id="${esc(it.id)}" ${queued ? 'disabled' : ''}>${queued ? L('Na Fila', 'Queued') : L('+ Fila', '+ Queue')}</button>
            </div>
          </div>`;
        }).join('');
    };

    return `
      ${renderExecutionToggleBar()}
      ${renderPartialCatalogNotice()}
      <div class="rio-card" style="border-color:var(--rio-gold);">
        <div class="rio-row" style="margin-bottom:4px;">
          <strong style="color:var(--rio-gold-hi);">${L('Skills & Atributos', 'Skills & Stats')}</strong>
          <span class="rio-badge ok">${totalScope}</span>
        </div>
        <div class="rio-sub" style="margin-bottom:6px;">
          ${L('Usa apenas pontos livres e estilo de combate sem resetar sua ficha.', 'Uses only unspent points and combat style without resetting your sheet.')}
        </div>
        <button class="rio-btn hero-cta" data-act="apply-skills-stats-scope" ${STATE.approvalRunning ? 'disabled' : ''}>
          ${L(`Aplicar Skills & Atributos (${totalScope})`, `Apply Skills & Stats (${totalScope})`)}
        </button>
      </div>
      ${renderLastExecutionLogCard()}
      ${renderGroup(L('Skills & Loadout', 'Skills & Loadout'), skList)}
      ${renderGroup(L('Atributos', 'Attributes'), stList)}
    `;
  }

  function renderQueueTab() {
    const pendingSteps = getPendingManualSteps();
    const toggleBar = renderExecutionToggleBar();
    const manualForced = getManualChecklistMode();
    const invMap = INVENTORY_INDEX.map;

    if (!STATE.queue.length) {
      if (pendingSteps.length > 0) {
        const pendingCards = pendingSteps.map((st) => `
          <div class="rio-card" style="border-color:rgba(240,168,60,0.65);">
            <div class="rio-row">
              <strong>${esc(humanCategoryLabel(st.category || 'equip'))} · ${esc(st.heroName)} · ${esc(humanSlotLabel(st.slotKey))}</strong>
              <span class="rio-badge warn">${L('Manual no jogo', 'Manual in game')}</span>
            </div>
            <div class="rio-sub" style="margin:3px 0;">${esc(st.fromLabel)} → <strong>${esc(st.toLabel)}</strong></div>
            <div class="rio-row">
              <span class="rio-sub">${esc(getLang() === 'en' ? (st.detailEn || 'Apply in game and mark done') : (st.detailPt || 'Aplique no jogo e marque como feito'))}</span>
              <button class="rio-btn pri" data-act="mark-step-done" data-id="${esc(st.id)}">${L('Marcar feito', 'Mark done')}</button>
            </div>
          </div>
        `).join('');
        return `
          ${toggleBar}
          <div class="rio-card" style="border-color:var(--rio-warn);background:rgba(46,33,18,0.42);">
            <div class="rio-row" style="margin-bottom:4px;">
              <strong style="color:#ffd486;">${L(`Checklist pendente no jogo (${pendingSteps.length})`, `Pending in-game checklist (${pendingSteps.length})`)}</strong>
              <button class="rio-btn pri" data-act="mark-all-done">${L('Concluir todos', 'Complete all')}</button>
            </div>
            <div class="rio-sub">${L(
              'Apenas itens em modo manual ou sem mutacao direta segura no RagnaIdle ficam neste checklist.',
              'Only manual-mode items or actions without safe direct mutation stay in this checklist.'
            )}</div>
            <div style="margin-top:6px;">
              <button class="rio-btn" data-act="tab" data-tab="optimize">${L('Ir para Otimizar', 'Go to Optimize')}</button>
            </div>
          </div>
          ${pendingCards}
          ${renderLastExecutionLogCard()}
        `;
      }
      return `${toggleBar}${renderLastExecutionLogCard()}<div class="rio-card">
        <div style="font-weight:700;margin-bottom:4px;">${L('Nenhum item pendente na Fila', 'No pending items in Queue')}</div>
        <div class="rio-sub" style="margin-bottom:6px;">${L(
          '1) Use a aba Otimizar -> 2) Clique em "Aprovar/Revisar e Trocar Time Completo". Nada roda sozinho ao abrir o jogo (LEGACY_AUTO = false).',
          '1) Use the Optimize tab -> 2) Click "Approve/Review & Swap Full Team". Nothing runs automatically on load (LEGACY_AUTO = false).'
        )}</div>
        <button class="rio-btn pri" data-act="tab" data-tab="optimize">${L('Ir para Otimizar', 'Go to Optimize')}</button>
      </div>`;
    }

    const allAuto = STATE.queue.every((q) => q.autoEquip === true);
    let autoCount = 0;
    let manualCount = 0;
    const rowsMeta = STATE.queue.map((q) => {
      const sup = getActionAutoApplySupport(q, STATE.save, invMap);
      const willAuto = !manualForced && sup.supported && (q.autoEquip === true || getAllowAutoApply());
      if (willAuto) autoCount++; else manualCount++;
      return { q, sup, willAuto };
    });
    const totalCost = STATE.queue.reduce((acc, q) => acc + num(q.costZeny, 0), 0);
    const totalDelta = STATE.queue.reduce((acc, q) => acc + num(q.netGainDeltaPerHour, 0), 0);
    const confirmBanner = STATE.pendingFullTeamConfirm
      ? `<div class="rio-card" style="border-color:var(--rio-gold);background:rgba(230,184,76,0.14);">
          <strong style="color:var(--rio-gold-hi);">${L('Revise antes de aplicar', 'Review before applying')}</strong>
          <div class="rio-sub" style="margin-top:2px;">${L(
            'Nada foi alterado ainda. Confira o que sera automatico vs. manual e clique em "Aplicar selecionados / lote".',
            'Nothing has been changed yet. Check what is auto vs. manual and click "Apply selected / batch".'
          )}</div>
        </div>`
      : '';

    const rows = rowsMeta.map(({ q, sup, willAuto }) => {
      const confCls = q.confidence === 'high' ? 'ok' : (q.confidence === 'medium' ? 'warn' : 'err');
      const gapText = q.milestoneGapDeltaPt ? (getLang() === 'en' ? q.milestoneGapDeltaEn : q.milestoneGapDeltaPt) : '';
      const originLbl = friendlyOriginLabel(q);
      const execBadge = willAuto
        ? `<span class="rio-badge ok">${L('Automatico', 'Automatic')}</span>`
        : `<span class="rio-badge warn">${esc(L(sup.supported ? 'Manual (toggle)' : `Manual (${sup.reasonPt})`, sup.supported ? 'Manual (toggle)' : `Manual (${sup.reasonEn})`))}</span>`;
      return `<div class="rio-card">
        <div class="rio-row">
          <strong>${esc(humanCategoryLabel(q.category || 'equip'))} · ${esc(q.heroName)} · ${esc(humanSlotLabel(q.slotKey))}</strong>
          <button class="rio-btn danger" data-act="q-remove" data-id="${esc(q.id)}">x</button>
        </div>
        <div style="margin:3px 0;">
          <div class="rio-diff-swap"><span class="rio-diff-old">${esc(q.fromLabel)}</span><span>→</span><span class="rio-diff-new">${esc(q.toLabel)}</span> <span class="rio-pill-origin">${esc(originLbl)}</span> ${execBadge}</div>
          ${gapText ? `<div class="rio-sub">${esc(gapText)}</div>` : ''}
          <div><span class="rio-sub">${L('Custo:', 'Cost:')}</span> ${esc(q.costSummary)} · <span class="rio-delta">${esc(q.estimatedGainLabel || `${fmtSigned(q.netGainDeltaPerHour, 0)}/h`)}</span> · <span class="rio-badge ${confCls}">${L('Confianca:', 'Confidence:')} ${esc(humanConfidenceLabel(q.confidence || 'high'))}</span></div>
        </div>
        <div class="rio-row">
          <label class="rio-check">
            <input type="checkbox" data-act="q-auto" data-id="${esc(q.id)}" ${q.autoEquip ? 'checked' : ''} />
            <span>${L('Auto-equipar (opt-in)', 'Auto-equip (opt-in)')}</span>
          </label>
          <button class="rio-btn pri" data-act="q-exec-one" data-id="${esc(q.id)}" ${STATE.approvalRunning ? 'disabled' : ''}>${L('Aplicar no jogo', 'Apply in game')}</button>
        </div>
      </div>`;
    }).join('');

    const skippedConflicts = (STATE.lastSimulation && Array.isArray(STATE.lastSimulation.skippedConflicts)) ? STATE.lastSimulation.skippedConflicts : [];
    const queueConflictsHtml = skippedConflicts.length
      ? `<div class="rio-card" style="border-color:rgba(240,168,60,0.65);background:rgba(68,42,18,0.42);">
          <strong style="color:#ffd486;">${L(`Conflitos de UID evitados (${skippedConflicts.length})`, `Skipped UID conflicts (${skippedConflicts.length})`)}</strong>
          ${skippedConflicts.slice(0, 6).map((cf) => `<div class="rio-mono" style="margin-top:2px;">• ${esc(getLang() === 'en' ? cf.reasonEn : cf.reasonPt)}</div>`).join('')}
        </div>`
      : '';

    return `
      ${toggleBar}
      ${confirmBanner}
      ${queueConflictsHtml}
      ${renderLastExecutionLogCard()}
      <div class="rio-card">
        <div class="rio-row">
          <strong>${L('Itens em revisao:', 'Items in review:')} ${STATE.queue.length}</strong>
          <span class="rio-delta">${fmtSigned(totalDelta, 0)}/h</span>
        </div>
        <div class="rio-sub" style="margin:3px 0;">
          <span class="rio-badge ok">${L('Auto:', 'Auto:')} ${autoCount}</span>
          <span class="rio-badge warn">${L('Manual (checklist):', 'Manual (checklist):')} ${manualCount}</span>
          · ${L('Custo total:', 'Total cost:')} <strong>${fmtInt(totalCost)} zeny</strong>
        </div>
        <div class="rio-row" style="margin-bottom:6px;">
          <label class="rio-check">
            <input type="checkbox" data-act="q-auto-batch" ${allAuto ? 'checked' : ''} />
            <span>${L('Auto-equipar lote (opt-in)', 'Auto-equip batch (opt-in)')}</span>
          </label>
        </div>
        <div class="rio-row">
          <button class="rio-btn pri" data-act="q-exec" ${STATE.approvalRunning ? 'disabled' : ''}>${L('Aplicar Fila', 'Apply Queue')}</button>
          <button class="rio-btn danger" data-act="q-clear">${L('Limpar fila', 'Clear queue')}</button>
        </div>
      </div>
      ${rows}
    `;
  }

  function renderRulesTab() {
    const minRefine = getMinRefineProtect();
    const invSummary = summarizeInventoryGuards(STATE.save);
    const heroes = Array.isArray(STATE.save && STATE.save.heroes) ? STATE.save.heroes : [];
    const invMap = INVENTORY_INDEX.map;

    const heroesHtml = heroes.slice(0, 4).map((hero, idx) => {
      const rows = CANONICAL_EQUIP_SLOTS.map((slot) => {
        const cur = resolveEquipEntry(hero, slot, invMap);
        const safety = cur.item ? classifyItemSafety(cur.item, minRefine) : { eligible: true, vetoReason: '' };
        const badge = safety.vetoReason ? `<span class="rio-badge ${safety.vetoReason === 'matFav' ? 'err' : 'warn'}">${esc(humanVetoLabel(safety.vetoReason, minRefine))}</span>` : '';
        return `<div class="rio-row" style="border-top:1px solid rgba(58,74,120,0.35);padding:2px 0;">
          <span title="${esc(slot)}">${esc(humanSlotLabel(slot))}</span>
          <span>${esc(formatItemLabel(cur.item))} ${badge}</span>
        </div>`;
      }).join('');
      return `<div class="rio-card">
        <div style="font-weight:700;margin-bottom:3px;">${esc((hero && hero.name) || `Hero #${idx + 1}`)} <span class="rio-badge">${esc(humanRoleLabel(resolveEffectiveHeroRole(hero, idx)))}</span></div>
        ${rows}
      </div>`;
    }).join('');

    return `
      <div class="rio-card" style="padding:6px 9px;background:rgba(13,18,36,0.72);">
        <div class="rio-sub" style="color:var(--rio-text);">${L(
          'Protege seus itens importantes antes de qualquer sugestao ou troca do otimizador.',
          'Protects your important items before any optimizer suggestion or swap.'
        )}</div>
      </div>
      <div class="rio-card">
        <div class="rio-row">
          <label for="rio-min-ref" title="minRefineProtect"><strong>${L('Proteger refino a partir de (+)', 'Protect refine from (+)')}</strong></label>
          <input id="rio-min-ref" class="rio-input" type="number" min="0" max="20" style="width:68px;" data-act="min-refine" value="${minRefine}" />
        </div>
        <div class="rio-sub" style="margin-top:4px;">${L(
          'Ordem de protecao: 1) Favoritos > 2) Protegido por refino / Aegis > 3) Nao identificado.',
          'Protection order: 1) Favorites > 2) Refine / Aegis protected > 3) Unidentified.'
        )}</div>
        <div class="rio-row" style="margin-top:6px;">
          <span class="rio-badge err">${L('Favoritos:', 'Favorites:')} ${invSummary.matFavCount}</span>
          <span class="rio-badge warn">${L(`Protegido +${minRefine}:`, `Protected +${minRefine}:`)} ${invSummary.refineProtectedCount}</span>
          <span class="rio-badge warn">${L('Aegis:', 'Aegis:')} ${invSummary.aegisCount}</span>
          <span class="rio-badge warn">${L('Nao identificado:', 'Unidentified:')} ${invSummary.quarantineCount}</span>
        </div>
      </div>
      ${heroesHtml || `<div class="rio-card"><span class="rio-sub">${L('Nenhum heroi carregado.', 'No heroes loaded.')}</span></div>`}
      ${(() => {
        if (!heroes.length) return '';
        const locks = getRoleLocks();
        const roleRows = heroes.map((h, idx) => {
          if (!h) return '';
          const hid = getHeroId(h, idx);
          const created = isHeroCreated(h);
          const effRole = resolveEffectiveHeroRole(h, idx);
          return `<div class="rio-row" style="border-top:1px solid rgba(58,74,120,0.35);padding:3px 0;">
            <span>${esc(h.name || h.job || `Hero #${idx + 1}`)} ${created ? '' : `<span class="rio-badge warn">${L('bloqueado', 'locked')}</span>`}</span>
            <select class="rio-select" data-act="role-lock" data-hero-id="${esc(hid)}" ${created ? '' : 'disabled'}>
              <option value="" ${!locks[hid] ? 'selected' : ''}>auto (${esc(effRole)})</option>
              <option value="dps" ${locks[hid] === 'dps' ? 'selected' : ''}>DPS</option>
              <option value="tank" ${locks[hid] === 'tank' ? 'selected' : ''}>Tank</option>
              <option value="support" ${locks[hid] === 'support' ? 'selected' : ''}>${L('Suporte', 'Support')}</option>
            </select>
          </div>`;
        }).join('');
        return `<details class="rio-details" style="margin-top:6px;">
          <summary><span>${L('Papeis manuais por heroi (opcional)', 'Manual hero role overrides (optional)')}</span><span class="rio-sub">${heroes.length}</span></summary>
          <div class="rio-details-body" style="padding:4px 8px;">${roleRows}</div>
        </details>`;
      })()}
    `;
  }

  function renderDiagnosticsTab() {
    if (!STATE.lastStorageAudit && STATE.saveKey) {
      safeSection('storageAudit', () => auditGameStorageKeys(STATE.saveKey));
    }
    const report = STATE.lastDriftReport || detectSchemaDrift(STATE.save, { dryRun: true });
    const diff = report.diff || { added: [], removed: [], typeChanged: [] };
    const calSamples = (PROFILE_CONFIG.calibration && PROFILE_CONFIG.calibration.samples) || [];
    const errors = ERROR_RING.getAll().slice(-8).reverse();
    const history = ACTION_HISTORY_RING.getAll().slice(-8).reverse();

    const diffSummary = (diff.added.length || diff.removed.length || diff.typeChanged.length)
      ? `<div class="rio-mono" style="margin-top:4px;">
           +${diff.added.length} ${esc(diff.added.slice(0, 6).join(', '))}<br/>
           -${diff.removed.length} ${esc(diff.removed.slice(0, 6).join(', '))}<br/>
           ~${diff.typeChanged.length} ${esc(diff.typeChanged.slice(0, 4).map((x) => `${x.path}:${x.prevType}->${x.nextType}`).join(', '))}
         </div>`
      : `<div class="rio-sub">${L('Sem diferencas no formato do save.', 'No differences in save format.')}</div>`;

    const lsDiag = STATE.lastLiveSyncDiagnostics || (STATE.lastExecutionLog && STATE.lastExecutionLog.liveSyncStatus ? {
      status: STATE.lastExecutionLog.liveSyncStatus,
      channel: STATE.lastExecutionLog.liveSyncChannel || '-',
      liveSeq: null,
      targetSeq: STATE.lastExecutionLog.saveSeqAfter,
      respondedHooks: STATE.lastExecutionLog.liveSyncRespondedHooks || [],
      hookTrace: STATE.lastExecutionLog.liveSyncHookTrace || [],
      combatLock: STATE.lastExecutionLog.combatLock || null,
    } : null);
    const curLock = detectActiveCombatOrInstanceLock(STATE.save);
    const lockCls = curLock.locked ? 'err' : 'ok';
    const stBadge = lsDiag
      ? `<span class="rio-badge ${(lsDiag.status === 'LIVE_SYNC_OK' || lsDiag.status === 'RELOAD_PERSISTED_OK') ? 'ok' : ((lsDiag.status === 'COMBAT_LOCKED' || lsDiag.status === 'REVERTIDO_PELO_HOST') ? 'err' : 'warn')}" title="${esc(lsDiag.status)}">${esc(humanLiveSyncBadge(lsDiag.status))}</span>`
      : `<span class="rio-badge">${L('Aguardando uso', 'Awaiting use')}</span>`;
    const humanGameSummary = lsDiag
      ? humanLiveSyncSummary(lsDiag.status)
      : L('Ainda nenhuma troca foi aplicada nesta sessao.', 'No swap has been applied yet in this session.');
    const hookList = lsDiag && Array.isArray(lsDiag.respondedHooks) && lsDiag.respondedHooks.length
      ? lsDiag.respondedHooks.join(', ')
      : L('(nenhum)', '(none)');
    const traceHtml = lsDiag && Array.isArray(lsDiag.hookTrace) && lsDiag.hookTrace.length
      ? `<div class="rio-list" style="max-height:95px;margin-top:4px;">${lsDiag.hookTrace.map((ht) => `<div class="rio-mono">${ht.responded ? '✓' : '·'} ${esc(ht.hook)} [${esc(ht.kind)}] — ${esc(ht.detail)}</div>`).join('')}</div>`
      : '';

    return `
      <div class="rio-card">
        <div class="rio-row" style="margin-bottom:4px;">
          <strong>${L('Formato do save', 'Save format')}</strong>
          <div style="display:flex;gap:4px;">
            <span class="rio-badge ${report.ok ? 'ok' : 'warn'}">${report.ok ? L('Save compativel', 'Save compatible') : L('O jogo mudou campos do save', 'Game changed save fields')}</span>
            ${stBadge}
          </div>
        </div>
        <div class="rio-sub" style="color:var(--rio-text);margin-bottom:4px;">${esc(humanGameSummary)}</div>
        <div class="rio-sub" style="margin-bottom:6px;">
          <span class="rio-badge ${lockCls}">${curLock.locked ? L('Bloqueado em luta', 'Locked in combat') : L('Livre p/ trocar', 'Ready')}</span>
          ${L('So use "Atualizar formato" se o jogo atualizou e parou de ler seus herois/itens.', 'Only use "Update format" if the game updated and stopped reading your heroes/items.')}
        </div>
        <div class="rio-row">
          <button class="rio-btn pri" data-act="copy-drift">${L('Copiar diagnostico', 'Copy diagnostics')}</button>
          <button class="rio-btn" data-act="accept-fp" title="${esc(L('So use se o jogo atualizou e parou de ler seus herois/itens', 'Only use if the game updated and stopped reading your heroes/items'))}">${L('Atualizar formato', 'Update format')}</button>
          <button class="rio-btn" data-act="lang">${getLang() === 'en' ? 'EN -> PT-BR' : 'PT-BR -> EN'}</button>
        </div>
      </div>
      ${renderEquipConfirmationCard()}
      ${renderPartialCatalogNotice()}
      ${renderLastExecutionLogCard()}
      <details class="rio-details" style="margin-bottom:8px;">
        <summary>
          <span><strong>${L('Ver detalhes tecnicos', 'View technical details')}</strong></span>
          <span class="rio-sub">v${VERSION}</span>
        </summary>
        <div class="rio-details-body" style="padding:6px;">
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Formato do save & Metadados', 'Save format & Metadata')}</strong>
            <div class="rio-mono" style="margin:5px 0;">
              version: ${VERSION} | LEGACY_AUTO: ${String(LEGACY_AUTO)} | rev: ${num(PROFILE_CONFIG.revision, 1)}<br/>
              profile: ${esc(getProfileId())} | save: ${esc(STATE.saveUuidMasked || '(none)')}<br/>
              backup: ${esc(getSaveBackupStorageKey())}<br/>
              seq: ${esc(STATE.saveSeq)} | epoch: ${esc(STATE.worldEpoch)} | rawHash: ${esc(STATE.rawHash || '-')} | calib: x${getCalibrationFactor().toFixed(2)} (${calSamples.length})<br/>
              wb_hoje: ${esc(STATE.liveContentState ? STATE.liveContentState.activeWorldBoss : '-')} | rot_src: ${esc(STATE.liveContentState && STATE.liveContentState.publicRotationMeta ? STATE.liveContentState.publicRotationMeta.source : '-')} | stale: ${String(!!(STATE.liveContentState && STATE.liveContentState.publicRotationMeta && STATE.liveContentState.publicRotationMeta.stale))}
            </div>
            ${diffSummary}
          </div>
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Live-Sync & Hooks do Jogo (WebView2)', 'Game Live-Sync & Hooks (WebView2)')}</strong>
            <div class="rio-mono" style="margin-top:4px;">
              status: ${stBadge} | ch: ${esc(lsDiag ? (lsDiag.channel || '-') : '-')}<br/>
              liveSeq -> targetSeq: ${esc(lsDiag && lsDiag.liveSeq !== null && lsDiag.liveSeq !== undefined ? lsDiag.liveSeq : '-')} -> ${esc(lsDiag && lsDiag.targetSeq !== null && lsDiag.targetSeq !== undefined ? lsDiag.targetSeq : '-')}<br/>
              respondedHooks: ${esc(hookList)}<br/>
              combatLock: <span class="rio-badge ${lockCls}">${curLock.locked ? esc(curLock.reasonCode) : 'OK'}</span>
            </div>
            ${traceHtml}
          </div>
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Catalogo & Planejamento Estendido', 'Catalog & Extended Planning')}</strong>
            <div class="rio-mono" style="margin-top:4px;">
              partialSimulation: ${esc(STATE.catalogStatus ? String(Boolean(STATE.catalogStatus.partialSimulation)) : 'true')} | esmStoreLoaded: ${esc(String(!!getCachedGameEsmModule()))}<br/>
              bazarProtectedCount: ${esc(String(STATE.activeBazarUidSet ? STATE.activeBazarUidSet.size : 0))}${STATE.lastCatalogSyncRejection ? `<br/>lastCatalogSyncRejection: ${esc(STATE.lastCatalogSyncRejection.reason || '-')}` : ''}${STATE.lastSimulation && STATE.lastSimulation.extendedPlanning ? `<br/>covil3F: ${STATE.lastSimulation.extendedPlanning.covilPhases ? 'OK' : '-'} | liberar[]: ${STATE.lastSimulation.extendedPlanning.cardReleasePlan ? STATE.lastSimulation.extendedPlanning.cardReleasePlan.liberar.length : 0}` : ''}
            </div>
          </div>
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Auditoria de Storage do Jogo', 'Game Storage Audit')}</strong>
            <div class="rio-mono" style="margin-top:4px;">
              localKeys: ${esc(STATE.lastStorageAudit && STATE.lastStorageAudit.localKeys && STATE.lastStorageAudit.localKeys.length ? STATE.lastStorageAudit.localKeys.join(', ') : '-')}<br/>
              sessionKeys: ${esc(STATE.lastStorageAudit && STATE.lastStorageAudit.sessionKeys && STATE.lastStorageAudit.sessionKeys.length ? STATE.lastStorageAudit.sessionKeys.join(', ') : '-')}<br/>
              indexedDB: ${esc(STATE.lastStorageAudit && STATE.lastStorageAudit.indexedDbNames && STATE.lastStorageAudit.indexedDbNames.length ? STATE.lastStorageAudit.indexedDbNames.join(', ') : '-')}
            </div>
          </div>
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Auto-Update (GitHub Releases)', 'Auto-Update (GitHub Releases)')}</strong>
            <div class="rio-mono" style="margin-top:4px;">
              lastUpdateCheck: ${esc((STATE.updateDiagnostics && STATE.updateDiagnostics.lastUpdateCheck) || '(pendente)')}<br/>
              local -> remote: v${esc((STATE.updateDiagnostics && STATE.updateDiagnostics.localVersion) || VERSION)} -> ${esc((STATE.updateDiagnostics && STATE.updateDiagnostics.remoteVersion) ? ('v' + STATE.updateDiagnostics.remoteVersion) : '-')}<br/>
              sha256Match: ${esc(STATE.updateDiagnostics && STATE.updateDiagnostics.sha256Match !== null ? String(STATE.updateDiagnostics.sha256Match) : '-')}${STATE.updateDiagnostics && STATE.updateDiagnostics.failureReason ? `<br/>failure: ${esc(STATE.updateDiagnostics.failureReason)}` : ''}
            </div>
          </div>
          <div class="rio-card" style="margin-bottom:6px;">
            <strong>${L('Historico de acoes', 'Action history')} (${ACTION_HISTORY_RING.size()}/${ACTION_HISTORY_RING.capacity()})</strong>
            <div class="rio-list">${history.length ? history.map((h) => `<div class="rio-mono">[${esc(h.status)}] ${esc(h.detail)}</div>`).join('') : `<div class="rio-sub">-</div>`}</div>
          </div>
          <details class="rio-details" style="margin-bottom:6px;">
            <summary>
              <span>${L('Auditoria de Formulas (Save v3 / Wiki / Aprox.)', 'Formula Audit (Save v3 / Wiki / Approx.)')}</span>
              <span class="rio-badge">${FORMULA_PROVENANCE.length}</span>
            </summary>
            <div class="rio-details-body" style="padding-bottom:6px;">
              ${FORMULA_PROVENANCE.map((fp) => {
                const srcBadge = fp.source === 'save_v3' ? 'ok' : (fp.source === 'wiki_official' ? '' : 'warn');
                const srcTxt = fp.source === 'save_v3' ? 'save_v3' : (fp.source === 'wiki_official' ? 'wiki' : 'aprox.');
                return `<div class="rio-mono" style="border-top:1px solid rgba(58,74,120,0.35);padding:3px 0;">
                  <span class="rio-badge ${srcBadge}">${srcTxt}</span>
                  <span class="rio-badge">${esc(fp.confidence)}</span>
                  <strong>${esc(fp.key)}</strong> — ${esc(getLang() === 'en' ? fp.en : fp.pt)}
                </div>`;
              }).join('')}
            </div>
          </details>
          <div class="rio-card">
            <strong>${L('Erros internos (sem Sentry)', 'Internal errors (no Sentry)')} (${ERROR_RING.size()}/${ERROR_RING.capacity()})</strong>
            <div class="rio-list">${errors.length ? errors.map((e) => `<div class="rio-mono">[${esc(e.section)}] ${esc(e.message)}</div>`).join('') : `<div class="rio-sub">-</div>`}</div>
          </div>
        </div>
      </details>
    `;
  }

  function renderNow() {
    if (STATE.disposed || !document.body) return;
    const root = ensureRoot();
    const totalPending = getQueueTotalPendingCount();
    if (!STATE.panelOpen) {
      const qBadge = totalPending ? ` · ${L('Fila', 'Queue')}: ${totalPending}` : '';
      root.innerHTML = `<button class="rio-pill" data-act="toggle-panel">RagnaIdle v${VERSION}${qBadge}</button>`
        + (STATE.toast ? `<div class="rio-toast ${esc(STATE.toast.kind)}">${esc(STATE.toast.message)}</div>` : '');
      bindEvents(root);
      return;
    }

    const drift = STATE.lastDriftReport;
    const driftBanner = drift && !drift.ok
      ? `<div class="rio-drift-banner">
           <span>${L('O jogo mudou campos do save', 'Game changed save fields')}</span>
           <div style="display:flex;gap:4px;">
             <button class="rio-btn" data-act="accept-fp" title="${esc(L('So use se o jogo atualizou e parou de ler seus herois/itens', 'Only use if the game updated and stopped reading your heroes/items'))}">${L('Atualizar formato', 'Update format')}</button>
             <button class="rio-btn pri" data-act="copy-drift">${L('Copiar diagnostico', 'Copy diagnostics')}</button>
           </div>
         </div>`
      : '';

    STATE.activeTab = normalizeActiveTab(STATE.activeTab);
    let bodyHtml = '';
    if (STATE.activeTab === 'abismo_tab') bodyHtml = safeSection('ui.abismo', renderAbyssNightmareTab, '<div class="rio-card">Abyss error</div>');
    else if (STATE.activeTab === 'equip') bodyHtml = safeSection('ui.equip', renderEquipTab, '<div class="rio-card">Equip error</div>');
    else if (STATE.activeTab === 'skills_stats') bodyHtml = safeSection('ui.skills_stats', renderSkillsStatsTab, '<div class="rio-card">Skills/Stats error</div>');
    else if (STATE.activeTab === 'queue') bodyHtml = safeSection('ui.queue', renderQueueTab, '<div class="rio-card">Queue error</div>');
    else if (STATE.activeTab === 'rules') bodyHtml = safeSection('ui.rules', renderRulesTab, '<div class="rio-card">Rules error</div>');
    else if (STATE.activeTab === 'diag') bodyHtml = safeSection('ui.diag', renderDiagnosticsTab, '<div class="rio-card">Diagnostics error</div>');
    else bodyHtml = safeSection('ui.optimize', renderOptimizeTab, '<div class="rio-card">Optimize error</div>');

    const toastHtml = STATE.toast ? `<div class="rio-toast ${esc(STATE.toast.kind)}">${esc(STATE.toast.message)}</div>` : '';
    const hdrSubText = (STATE.executionMode === 'dispatching_to_game' || (STATE.executionProgress && STATE.executionProgress.active))
      ? L('Aplicando trocas no jogo...', 'Applying swaps in game...')
      : (() => {
          if (!STATE.save) return L(`Perfil: ${getProfileId()}`, `Profile: ${getProfileId()}`);
          const hs = Array.isArray(STATE.save.heroes) ? STATE.save.heroes.length : 0;
          const inv = Array.isArray(STATE.save.inventory) ? STATE.save.inventory : [];
          let eqC = 0; let cdC = 0; let gmC = 0;
          for (let i = 0; i < inv.length; i++) {
            const x = inv[i];
            if (!x || typeof x !== 'object') continue;
            const k = String(x.kind || x.type || '').toLowerCase();
            if (k === 'gema' || k === 'gem') gmC++;
            else if (k === 'card' || k === 'carta' || /_Card$|^Card_/.test(String(x.aegis || ''))) cdC++;
            else eqC++;
          }
          return L(`Conta: ${hs} herois · ${eqC} equips · ${cdC} cartas · ${gmC} gemas`, `Account: ${hs} heroes · ${eqC} gear · ${cdC} cards · ${gmC} gems`);
        })();

    const hdrHtml = `
      <div class="rio-hdr">
        <div class="rio-hdr-brand">
          <svg class="rio-crest" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <defs>
              <linearGradient id="rioGoldRim" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#fae08a"/>
                <stop offset="100%" stop-color="#a87a22"/>
              </linearGradient>
              <linearGradient id="rioShieldBg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#24346c"/>
                <stop offset="100%" stop-color="#0e1224"/>
              </linearGradient>
            </defs>
            <path d="M16 1.5 L28.5 6.5 C28.5 18 24.5 25.5 16 30.5 C7.5 25.5 3.5 18 3.5 6.5 Z" fill="url(#rioGoldRim)"/>
            <path d="M16 3.5 L26.5 7.7 C26.5 17.5 23 24 16 28.2 C9 24 5.5 17.5 5.5 7.7 Z" fill="url(#rioShieldBg)" stroke="#98aed9" stroke-width="0.7"/>
            <path d="M16 5.5 L18.2 9 L17.6 20.5 L16 21.5 L14.4 20.5 L13.8 9 Z" fill="#eaf1ff" stroke="#5b6d96" stroke-width="0.4"/>
            <line x1="11" y1="20" x2="21" y2="20" stroke="#f4c654" stroke-width="1.8" stroke-linecap="round"/>
            <line x1="16" y1="20.5" x2="16" y2="24.5" stroke="#d49e32" stroke-width="1.6"/>
            <polygon points="16,7.5 17.6,12.2 22.3,13.8 17.6,15.4 16,20 14.4,15.4 9.7,13.8 14.4,12.2" fill="#ffe894" stroke="#9e6712" stroke-width="0.45"/>
          </svg>
          <div>
            <div class="rio-title">${L('Otimizador RagnaIdle', 'RagnaIdle Optimizer')} <span style="font-size:10px;font-weight:500;color:var(--rio-muted);">v${VERSION}</span></div>
            <div class="rio-sub">${esc(hdrSubText)}</div>
          </div>
        </div>
        <div style="display:flex;gap:5px;">
          <button class="rio-btn" data-act="toggle-wide" title="${esc(L('Expandir ou compactar largura', 'Expand or compact width'))}">${STATE.wideMode ? '⇥⇤' : '⇤⇥'}</button>
          <button class="rio-btn" data-act="lang">${getLang() === 'en' ? 'EN' : 'PT-BR'}</button>
          <button class="rio-btn" data-act="toggle-panel">—</button>
        </div>
      </div>`;
    const progressHtml = (STATE.executionProgress && STATE.executionProgress.active) ? renderExecutionProgressBar(true) : '';
    const tabsHtml = `
      <button class="rio-tab ${STATE.activeTab === 'optimize' ? 'active' : ''}" data-act="tab" data-tab="optimize">${L('Otimizar', 'Optimize')}</button>
      <button class="rio-tab ${STATE.activeTab === 'abismo_tab' ? 'active' : ''}" data-act="tab" data-tab="abismo_tab">${L('Pesadelo e Abismo', 'Nightmare & Abyss')}</button>
      <button class="rio-tab ${STATE.activeTab === 'diag' ? 'active' : ''}" style="flex:0 0 auto;padding:6px 10px;" data-act="tab" data-tab="diag" title="${esc(L('Diagnostico e Configuracoes', 'Diagnostics & Settings'))}">⚙${totalPending ? ` ${totalPending}` : ''}</button>`;

    const existingBody = typeof root.querySelector === 'function' ? root.querySelector('.rio-body') : null;
    const existingPanel = typeof root.querySelector === 'function' ? root.querySelector('.rio-panel') : null;
    if (existingBody && existingPanel) {
      if (existingPanel.classList && typeof existingPanel.classList.toggle === 'function') {
        existingPanel.classList.toggle('wide', !!STATE.wideMode);
      }
      const prevTab = STATE.lastRenderedTab || STATE.activeTab;
      const curScrollTop = Math.max(0, num(existingBody.scrollTop, 0));
      if (curScrollTop > 0 || STATE.tabScrollMap[prevTab] === undefined) {
        STATE.tabScrollMap[prevTab] = curScrollTop;
      }

      const hdrSlot = root.querySelector('#rio-hdr-slot');
      const driftSlot = root.querySelector('#rio-drift-slot');
      const progSlot = root.querySelector('#rio-progress-slot');
      const tabsSlot = root.querySelector('#rio-tabs-slot');
      const toastSlot = root.querySelector('#rio-toast-slot');

      if (hdrSlot) { hdrSlot.innerHTML = hdrHtml; bindEvents(hdrSlot); }
      if (driftSlot) { driftSlot.innerHTML = driftBanner; bindEvents(driftSlot); }
      if (progSlot) { progSlot.innerHTML = progressHtml; }
      if (tabsSlot) { tabsSlot.innerHTML = tabsHtml; bindEvents(tabsSlot); }
      existingBody.innerHTML = bodyHtml;
      bindEvents(existingBody);
      if (toastSlot) { toastSlot.innerHTML = toastHtml; }

      const targetTab = STATE.activeTab;
      STATE.lastRenderedTab = targetTab;
      const savedTop = Math.max(0, num(STATE.tabScrollMap[targetTab], 0));
      existingBody.scrollTop = savedTop;
      const restore = () => {
        if (STATE.disposed || STATE.activeTab !== targetTab || !existingBody) return;
        existingBody.scrollTop = savedTop;
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
      else setTimeout(restore, 0);
      return;
    }

    root.innerHTML = `
      <div class="rio-panel${STATE.wideMode ? ' wide' : ''}">
        <div id="rio-hdr-slot">${hdrHtml}</div>
        <div id="rio-drift-slot">${driftBanner}</div>
        <div id="rio-progress-slot">${progressHtml}</div>
        <div class="rio-tabs" id="rio-tabs-slot">${tabsHtml}</div>
        <div class="rio-body" id="rio-body-slot">${bodyHtml}</div>
      </div>
      <div id="rio-toast-slot">${toastHtml}</div>
    `;
    bindEvents(root);
    const mountedBody = typeof root.querySelector === 'function' ? root.querySelector('.rio-body') : null;
    if (mountedBody && typeof mountedBody.addEventListener === 'function') {
      mountedBody.addEventListener('scroll', () => {
        STATE.tabScrollMap[STATE.activeTab] = Math.max(0, num(mountedBody.scrollTop, 0));
      }, { passive: true });
      const targetTab = STATE.activeTab;
      STATE.lastRenderedTab = targetTab;
      const savedTop = Math.max(0, num(STATE.tabScrollMap[targetTab], 0));
      mountedBody.scrollTop = savedTop;
      const restore = () => {
        if (STATE.disposed || STATE.activeTab !== targetTab || !mountedBody) return;
        mountedBody.scrollTop = savedTop;
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore);
      else setTimeout(restore, 0);
    } else {
      STATE.lastRenderedTab = STATE.activeTab;
    }
  }

  let renderQueued = false;
  function scheduleRender() {
    if (STATE.disposed || renderQueued) return;
    renderQueued = true;
    setTimeout(() => {
      renderQueued = false;
      safeSection('renderNow', renderNow);
    }, 0);
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'awaken-slider') {
        const applySlider = (ev) => {
          const t = ev.currentTarget;
          const key = String(t.getAttribute('data-item-key') || '');
          if (key) { STATE.awakeningSliderByItem[key] = Number(t.value); scheduleRender(); }
        };
        el.addEventListener('input', applySlider);
        el.addEventListener('change', applySlider);
        return;
      }
      if (act === 'preset' || act === 'mode' || act === 'target' || act === 'min-refine' || act === 'role-lock' || act === 'q-auto' || act === 'q-auto-batch' || act === 'toggle-allow-auto' || act === 'toggle-manual-mode') {
        el.addEventListener('change', (ev) => {
          const t = ev.currentTarget;
          if (act === 'preset') setPreset(t.value);
          else if (act === 'mode') setMode(t.value);
          else if (act === 'target') setTarget(t.value);
          else if (act === 'min-refine') setMinRefineProtect(t.value);
          else if (act === 'role-lock') setHeroRoleLock(t.getAttribute('data-hero-id'), t.value);
          else if (act === 'q-auto') toggleQueueItemAutoEquip(t.getAttribute('data-id'), t.checked);
          else if (act === 'q-auto-batch') toggleQueueBatchAutoEquip(t.checked);
          else if (act === 'toggle-allow-auto') setAllowAutoApply(t.checked);
          else if (act === 'toggle-manual-mode') setManualChecklistMode(t.checked);
        });
        return;
      }
      el.addEventListener('click', (ev) => {
        const t = ev.currentTarget;
        if (act === 'toggle-panel') {
          STATE.panelOpen = !STATE.panelOpen;
          lsSet(STORAGE_KEYS.panelOpen, STATE.panelOpen);
          scheduleRender();
        } else if (act === 'toggle-wide') {
          STATE.wideMode = !STATE.wideMode;
          lsSet(STORAGE_KEYS.wideMode, STATE.wideMode);
          clampPanelToViewport();
          scheduleRender();
        } else if (act === 'toggle-guide') {
          STATE.guideOpen = !STATE.guideOpen;
          lsSet(STORAGE_KEYS.guideDismissed, STATE.guideOpen ? 'open' : 'closed');
          scheduleRender();
        } else if (act === 'select-diff-hero') {
          STATE.selectedDiffHeroId = String(t.getAttribute('data-hero-id') || '');
          scheduleRender();
        } else if (act === 'tab') {
          const nextTab = normalizeActiveTab(t.getAttribute('data-tab'));
          STATE.activeTab = nextTab;
          lsSet(STORAGE_KEYS.activeTab, STATE.activeTab);
          if (nextTab === 'abismo_tab' && getMode() !== 'abismo') setMode('abismo');
          else if (nextTab === 'optimize' && getMode() === 'abismo') setMode('wb_morroc');
          scheduleRender();
        } else if (act === 'lang') {
          setLang(getLang() === 'en' ? 'pt-BR' : 'en', false);
        } else if (act === 'refresh') {
          invalidateSimCaches();
          refreshCycle(true);
          const snap = recordRefreshSnapshot(STATE.lastSimulation, STATE.lastContentMatrix, true);
          fetchPublicDailyRotationAsync(true).then(() => {
            if (!STATE.disposed && STATE.save) {
              invalidateSimCaches();
              STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
              STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(STATE.save, { force: true }), null);
              recordRefreshSnapshot(STATE.lastSimulation, STATE.lastContentMatrix, false);
              scheduleRender();
            }
          }).catch(() => {});
          showToast(
            (snap.changedHero || snap.changedModesCount > 0)
              ? L(`Atualizado (${snap.changedModesCount} modo(s) alterado(s)).`, `Updated (${snap.changedModesCount} mode(s) changed).`)
              : L('Atualizado — sem mudanca no save/DOM.', 'Updated — no changes in save/DOM.'),
            'ok'
          );
          scheduleRender();
        } else if (act === 'guild-boss-type') {
          setGuildBossOverride(String(t.getAttribute('data-gb-type') || 'auto'));
        } else if (act === 'sim-filter') {
          STATE.simFilter = String(t.getAttribute('data-cat') || 'all');
          scheduleRender();
        } else if (act === 'mode-pill') {
          setMode(String(t.getAttribute('data-mode') || 'covil'));
        } else if (act === 'abyss-map') {
          setAbyssMap(String(t.getAttribute('data-map') || 'magma_3'));
        } else if (act === 'abyss-diff') {
          setAbyssDifficulty(String(t.getAttribute('data-diff') || 'abismo'));
        } else if (act === 'action-subtab') {
          STATE.activeActionSubtab = String(t.getAttribute('data-subtab') || 'do_now');
          scheduleRender();
        } else if (act === 'who-goes') {
          setWhoGoesMode(String(t.getAttribute('data-who') || 'best_comp'));
        } else if (act === 'toggle-pick-hero') {
          togglePickedHeroId(String(t.getAttribute('data-hero-id') || ''));
        } else if (act === 'covil-boss') {
          setSelectedCovilId(String(t.getAttribute('data-covil-id') || 'covil_baphomet'));
        } else if (act === 'toggle-deck-id') {
          toggleSelectedDeckId(String(t.getAttribute('data-deck-id') || ''));
        } else if (act === 'save-selected-decks') {
          saveSelectedInGameDecksAsync().then((res) => {
            showToast(res.ok ? L(`${res.savedDecks.length} deck(s) salvos no jogo!`, `${res.savedDecks.length} deck(s) saved in-game!`) : L(`Nao foi possivel salvar decks (${res.reason || 'verifique combate/ESM'}).`, `Could not save decks (${res.reason || 'check combat/ESM'}).`), res.ok ? 'ok' : 'warn');
          }).catch(() => {});
        } else if (act === 'socket-gems-native') {
          showToast(L('Engastar e gratis, mas TIRAR a gema depois custa recursos no jogo.', 'Socketing is free, but REMOVING a gem later costs in-game resources.'), 'warn');
          executeNativeGemsPlanAsync([], {}).then((res) => {
            if (!res.ok) showToast(L(`Gemas: ${res.reason}`, `Gems: ${res.reason}`), 'warn');
          }).catch(() => {});
        } else if (act === 'target-preset') {
          setTarget(String(t.getAttribute('data-val') || '1'));
        } else if (act === 'queue-full-team') {
          queueFullTeamSwapPackage('dps');
        } else if (act === 'apply-all-atomic' || act === 'apply-team-only' || act === 'apply-formation' || act === 'apply-equip-scope' || act === 'apply-skills-stats-scope') {
          applyPartyAtomicAndAutoEquip({ trigger: act, directUserClick: true });
        } else if (act === 'queue-survival-plan') {
          queueFullTeamSwapPackage('survival');
        } else if (act === 'log-wipe') {
          const sel = root.querySelector('#rio-wipe-cause');
          const causeHint = sel ? String(sel.value || 'auto') : 'auto';
          recordCombatEvent({ mode: getMode(), target: getTarget(), outcome: 'wipe', causeHint, source: 'user_logged' });
        } else if (act === 'clear-wipe') {
          clearCombatEvents(getMode());
        } else if (act === 'open-official-builder') {
          openOfficialBuilderForTeam();
        } else if (act === 'inspect-hero') {
          const hid = String(t.getAttribute('data-hero-id') || '');
          STATE.selectedHeroDetailId = hid;
          if (hid) {
            STATE.selectedDiffHeroId = hid;
            STATE.activeActionSubtab = 'do_now';
          }
          scheduleRender();
        } else if (act === 'open-sim-cat') {
          const cat = String(t.getAttribute('data-cat') || '');
          if (cat && STATE.expandedSimCats) {
            STATE.expandedSimCats[cat] = true;
            scheduleRender();
          }
        } else if (act === 'clear-exec-log') {
          STATE.lastExecutionLog = null;
          STATE.needsGameReloadHint = false;
          try { window.localStorage.removeItem(getLastExecLogStorageKey()); } catch (_) { /* ignore */ }
          scheduleRender();
        } else if (act === 'enqueue-sim') {
          enqueueSimulationItem(t.getAttribute('data-id'));
        } else if (act === 'optimize-queue') {
          enqueueSimulationBatch(STATE.simFilter);
        } else if (act === 'enqueue') {
          enqueueCandidate(t.getAttribute('data-id'));
        } else if (act === 'q-remove') {
          removeQueueItem(t.getAttribute('data-id'));
        } else if (act === 'q-clear') {
          clearQueue();
        } else if (act === 'q-exec-one') {
          executeSingleApprovalItemAtomic(t.getAttribute('data-id'));
        } else if (act === 'q-exec') {
          executeApprovalBatchAtomic();
        } else if (act === 'mark-step-done') {
          markManualStepDone(t.getAttribute('data-id'));
        } else if (act === 'mark-all-done') {
          markAllManualStepsDone();
        } else if (act === 'reload-game') {
          reloadGameWithCommittedSave();
        } else if (act === 'dismiss-reload') {
          STATE.needsGameReloadHint = false;
          scheduleRender();
        } else if (act === 'copy-drift') {
          copyDriftDiagnostic();
        } else if (act === 'accept-fp') {
          acceptCurrentFingerprint();
        }
      });
    });
  }

  // ----------------------------------------------------------- Runtime Loops
  function refreshCycle(force) {
    if (STATE.disposed) return;
    const read = readSaveReadOnly(!!force);
    if (read.dirty || force) {
      if (read.save) {
        STATE.activeBazarUidSet = extractActiveBazarUidSet(read.save, getCachedGameEsmModule());
        STATE.catalogStatus = evaluateLocalCatalogStatus(read.save, getCachedGameEsmModule());
        observeCombatTelemetryFromSave(read.save);
        readLiveContentState(read.save);
        recordCalibrationObservation(read.save);
        scheduleInventoryIndexUpdate(read.save);
        safeSection('detectSchemaDrift', () => detectSchemaDrift(read.save));
        safeSection('storageAudit', () => auditGameStorageKeys(STATE.saveKey));
        STATE.lastPlan = safeSection('analyze', () => analyzeEquipOptimizations(read.save), null);
        STATE.lastSimulation = safeSection('simulateDetailed', () => buildDetailedSimulationReport(read.save, { force: !!force }), null);
        STATE.lastContentMatrix = safeSection('contentMatrix', () => buildContentMatrix(read.save, { force: !!force }), null);
        recordRefreshSnapshot(STATE.lastSimulation, STATE.lastContentMatrix, false);
      } else {
        cancelInventorySweep();
        STATE.lastPlan = null;
        STATE.lastSimulation = null;
        STATE.lastContentMatrix = null;
      }
      scheduleRender();
    }
  }

  function handleHostMessage(ev) {
    const data = ev && ev.data;
    if (!data || typeof data !== 'object' || data.source !== HOST_EXPECTED_SOURCE) return;
    if (data.type === 'set_lang') {
      setLang(data.lang, true);
    } else if (data.type === 'profile_config_sync' && data.config) {
      applyIncomingProfileConfig(data.config);
    } else if (data.type === 'catalog_sync') {
      setNormalizedLocalCatalog(data.catalog, { fromHostSync: true });
    } else if (data.type === 'focus_approval_queue') {
      STATE.panelOpen = true;
      STATE.activeTab = 'queue';
      lsSet(STORAGE_KEYS.panelOpen, true);
      lsSet(STORAGE_KEYS.activeTab, 'queue');
      scheduleRender();
    } else if (data.type === 'script_update_ready') {
      showToast(L(`Hot-reload pronto (${String(data.version || 'nova')}).`, `Hot-reload ready (${String(data.version || 'new')}).`), 'warn');
    } else if (data.type === 'update_diag_sync' && data.diag && typeof data.diag === 'object') {
      STATE.updateDiagnostics = Object.assign({}, STATE.updateDiagnostics, data.diag);
      scheduleRender();
    } else if (data.type === 'hot_reload_applied') {
      showToast(L(`Hot-reload aplicado: v${String(data.version || VERSION)}`, `Hot-reload applied: v${String(data.version || VERSION)}`), 'ok');
    }
  }

  // ----------------------------------------- Official Builder v3 Export (#z=...)
  function buildOfficialBuilderPayload(save, members, opts) {
    const o = opts || {};
    const applySwaps = o.applyRecommendedSwaps !== false;
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const invMap = flushInventoryIndexSync(save);
    const selected = (Array.isArray(members) && members.length ? members : []).slice(0, PARTY_SIZE);
    const simItems = (applySwaps && STATE.lastSimulation && Array.isArray(STATE.lastSimulation.items))
      ? STATE.lastSimulation.items
      : [];
    const entries = [];

    for (let i = 0; i < selected.length; i++) {
      const m = selected[i];
      const hIdx = num(m.heroIndex, -1);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero || typeof hero !== 'object') continue;
      const heroId = getHeroId(hero, hIdx);
      const clsId = matchHeroClassId(hero) || m.classId || '';
      const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
      const cKey = (hero.classKey || hero.c || (clsObj ? clsObj.builderKey : 'Merchant|B|third'));
      const g = (String(hero.gender || hero.g || 'm').toLowerCase().startsWith('f')) ? 'f' : 'm';
      const dist = getHeroDistributedStats(hero);
      const sArr = [dist.str, dist.agi, dist.vit, dist.int, dist.dex, dist.luk].map((x) => Math.max(1, Math.min(130, Math.round(num(x, 1)))));

      // In-memory overlay of recommended equip/gem/card swaps (strictly read-only, never mutates save)
      const slotOverrides = {};
      const gemOverrides = {};
      const cardOverrides = {};
      if (applySwaps) {
        simItems.forEach((it) => {
          if (it.heroId !== heroId) return;
          if (it.category === 'equip') {
            if (it.kind === 'acc_pair') {
              const m1 = it.toUid && invMap.get(it.toUid);
              const m2 = it.toUid2 && invMap.get(it.toUid2);
              if (m1) slotOverrides.acc1 = m1.item;
              if (m2) slotOverrides.acc2 = m2.item;
            } else {
              const mt = it.toUid && invMap.get(it.toUid);
              if (mt) slotOverrides[it.slotKey] = mt.item;
            }
          } else if (it.category === 'gems' && it.toUid) {
            const mt = invMap.get(it.toUid);
            gemOverrides[it.slotKey] = mt && mt.item ? (mt.item.stat || mt.item.key || mt.item.name || '') : it.toUid;
          } else if (it.category === 'cards' && it.toUid) {
            const mt = invMap.get(it.toUid);
            cardOverrides[it.slotKey] = mt && mt.item ? getItemDefId(mt.item) : it.toUid;
          }
        });
      }

      const eArr = [];
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const it = slotOverrides[slot] || resolveEquipEntry(hero, slot, invMap).item;
        if (!it) continue;
        const defId = getItemDefId(it);
        if (!defId) continue;
        const refine = getItemRefine(it);
        const awaken = getItemAwakening(it);
        const cards = Array.isArray(it.cards)
          ? it.cards.filter(Boolean).map((cd) => typeof cd === 'string' ? cd : getItemDefId(cd)).filter(Boolean)
          : [];
        if (cardOverrides[slot] && cards.indexOf(cardOverrides[slot]) < 0) cards.push(cardOverrides[slot]);
        const gems = Array.isArray(it.gems)
          ? it.gems.map((gm) => typeof gm === 'string' ? gm : (gm ? String(gm.stat || gm.key || gm.defId || gm.name || '') : '')).filter(Boolean)
          : [];
        if (gemOverrides[slot] && gems.indexOf(gemOverrides[slot]) < 0) gems.push(gemOverrides[slot]);
        const affixes = normalizeAffixesForBuilder(it);
        eArr.push([slot, defId, refine, awaken, cards, gems, affixes]);
      }

      const kArr = extractHeroSkillEntries(hero);
      const asc = parseAscensionBonus(hero, save);
      const xArr = [];
      Object.keys(asc.nodes).forEach((ak) => { xArr.push([ak, asc.nodes[ak]]); });

      const csp = extractHeroLoadoutCSP(hero);
      const oObj = {};
      if (csp.c.length) oObj.c = csp.c;
      if (csp.s.length) oObj.s = csp.s;
      if (csp.p.length) oObj.p = csp.p;

      const lArr = Array.isArray(hero.l) ? hero.l : [Math.max(1, num(hero.ascensionCount || hero.rebirths, 1)), 0, 0, 0];
      const bEntry = { v: 1, c: cKey, g, s: sArr, e: eArr, k: kArr, l: lArr, x: xArr, o: oObj };
      const homun = extractHeroHomunculus(hero, save);
      if (homun) bEntry.y = homun;
      const pet = extractHeroPet(hero);
      if (pet) bEntry.q = pet;
      entries.push(bEntry);
    }

    return { v: 3, b: entries, g: PARTY_SIZE, c: null };
  }

  function summarizeBuilderPayload(payload) {
    const heroes = (payload && Array.isArray(payload.b)) ? payload.b : [];
    let equipCount = 0;
    let skillsCount = 0;
    let ascensionCount = 0;
    let gemsCount = 0;
    let cardsCount = 0;
    heroes.forEach((h) => {
      if (Array.isArray(h.e)) {
        equipCount += h.e.length;
        h.e.forEach((eq) => {
          if (Array.isArray(eq[4])) cardsCount += eq[4].length;
          if (Array.isArray(eq[5])) gemsCount += eq[5].length;
        });
      }
      if (Array.isArray(h.k)) skillsCount += h.k.length;
      if (Array.isArray(h.x)) ascensionCount = Math.max(ascensionCount, h.x.length);
    });
    return { heroesCount: heroes.length, equipCount, skillsCount, ascensionCount, gemsCount, cardsCount };
  }

  async function encodeOfficialBuilderUrlAsync(payload) {
    const jsonStr = JSON.stringify(payload || { v: 3, b: [], g: PARTY_SIZE, c: null });
    if (typeof CompressionStream !== 'function' || typeof TextEncoder !== 'function') {
      throw new Error('CompressionStream unavailable');
    }
    const bytes = new TextEncoder().encode(jsonStr);
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const compressedBuf = await new Response(cs.readable).arrayBuffer();
    const arr = new Uint8Array(compressedBuf);
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    const b64url = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `${GAME_ORIGIN}/wiki/builder#z=${b64url}`;
  }

  async function openOfficialBuilderForTeam() {
    if (!STATE.save) {
      showToast(L('Nenhum save ativo para exportar.', 'No active save to export.'), 'warn');
      return '';
    }
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget() });
    const members = (sim.proposedTeamSlots || []).filter((s) => s.created).map((s) => {
      const heroes = Array.isArray(STATE.save.heroes) ? STATE.save.heroes : [];
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === s.heroId);
      return { heroIndex: hIdx >= 0 ? hIdx : 0, classId: s.classId || '' };
    });
    const payload = buildOfficialBuilderPayload(STATE.save, members, { applyRecommendedSwaps: true });
    const stats = summarizeBuilderPayload(payload);
    let url = `${GAME_ORIGIN}/wiki/builder`;
    try {
      url = await encodeOfficialBuilderUrlAsync(payload);
    } catch (_) {
      showToast(L('Abrindo Simulador Oficial (exportacao comprimida indisponivel neste ambiente).', 'Opening Official Builder (compressed export unavailable here).'), 'warn');
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(url).catch(() => {});
      }
    } catch (_) { /* ignore */ }
    postDesktop('open_external_url', { url });
    showToast(
      L(
        `Simulador Oficial aberto: ${stats.heroesCount} herois · ${stats.equipCount} itens · ${stats.skillsCount} skills · ${stats.ascensionCount} asc.`,
        `Official Builder opened: ${stats.heroesCount} heroes · ${stats.equipCount} items · ${stats.skillsCount} skills · ${stats.ascensionCount} asc.`
      ),
      'ok'
    );
    return url;
  }

  // ---------------------------------------------------- Hot-Reload Teardown
  function teardown() {
    if (STATE.disposed) return;
    STATE.disposed = true;
    cancelInventorySweep();
    clearReadbackTimers();
    flushConfigPatchDebounced.cancel();
    debouncedResize.cancel();
    ACTIVE_INTERVALS.forEach((id) => clearInterval(id));
    ACTIVE_INTERVALS.clear();
    ACTIVE_TIMEOUTS.forEach((id) => clearTimeout(id));
    ACTIVE_TIMEOUTS.clear();
    if (STATE.toastTimer !== null) {
      clearTimeout(STATE.toastTimer);
      STATE.toastTimer = null;
    }
    for (let i = 0; i < CLEANUP_FNS.length; i++) {
      try { CLEANUP_FNS[i](); } catch (_) { /* ignore */ }
    }
    CLEANUP_FNS.length = 0;
    STATE.queue = [];
    STATE.pendingFullTeamConfirm = false;
    STATE.executionMode = 'readonly_sim';
    STATE.executionProgress = null;
    STATE.lastProgressTrace = [];
    STATE.lastExecutionLog = null;
    STATE.save = null;
    STATE.lastPlan = null;
    STATE.lastSimulation = null;
    STATE.lastContentMatrix = null;
    STATE.lastQuartets = null;
    try { EXECUTION_LOG_RING.clear(); } catch (_) { /* ignore */ }
    try { COMBAT_TELEMETRY_RING.clear(); } catch (_) { /* ignore */ }
    try { quartetCache.clear(); } catch (_) { /* ignore */ }
    try { contentMatrixCache.clear(); } catch (_) { /* ignore */ }
    try { INVENTORY_INDEX.map.clear(); } catch (_) { /* ignore */ }
    const el = document.getElementById(ROOT_ID);
    if (el) el.remove();
    const st = document.getElementById(STYLE_ID);
    if (st) st.remove();
    try { delete window.__rioHostAuthorized; } catch (_) { window.__rioHostAuthorized = ''; }
    try { delete window.__rioDebug; } catch (_) { window.__rioDebug = undefined; }
    window.__rioInjected = false;
  }

  const debouncedResize = debounce(() => {
    if (!STATE.disposed) clampPanelToViewport();
  }, 200);

  // ------------------------------------------------------------------ Debug Handle
  function buildDebugHandle() {
    return {
      VERSION,
      LEGACY_AUTO,
      SAVE_PREFIX,
      PARTY_SIZE,
      MAX_ROSTER,
      INVENTORY_CHUNK_SIZE,
      BALANCE_CONFIG,
      CONTENT_MODE_ORDER,
      BOSS_PROFILES,
      GUILD_BOSS_TYPE_ORDER,
      GUILD_BOSS_TYPES,
      getGuildBossOverride,
      setGuildBossOverride,
      detectGuildBossTypeFromText,
      deduplicateAndAnnotateSimItems,
      executeScopedCategories,
      applyPartyAtomicAndAutoEquip,
      syncSaveToLiveGameHost,
      readLiveHostStateProbe,
      detectActiveCombatOrInstanceLock,
      tryNativeDomRehydrateFallback,
      auditGameStorageKeys,
      verifyCommittedSaveReadback,
      reloadGameWithCommittedSave,
      verifyPendingReloadReadback,
      isCardCompatibleWithSlot,
      CLASS_ALLOWED_WEAPON_SUBTYPES,
      resolveItemWeaponMeta,
      canHeroEquipItem,
      isNoOpSimulationItem,
      getTabScrollMap: () => Object.assign({}, STATE.tabScrollMap),
      getLastStorageAudit: () => STATE.lastStorageAudit,
      getLastLiveSyncDiagnostics: () => STATE.lastLiveSyncDiagnostics,
      getExecutionProgress: () => STATE.executionProgress,
      getLastProgressTrace: () => (Array.isArray(STATE.lastProgressTrace) ? STATE.lastProgressTrace.slice() : []),
      evaluateSurvivalGateContext,
      buildSurvivalVerdict,
      getFreshnessSummary,
      ABYSS_DIFFICULTIES,
      ABYSS_MAP_ORDER,
      PERMITIDAS,
      COVIL_BOSS_ORDER,
      COVIL_BOSS_CATALOG,
      IN_GAME_DECK_CATALOG,
      IN_GAME_DECK_MAX,
      WHO_GOES_MODES,
      resolveNativeGameStore,
      resolveExactGameRpc,
      captureAccountInventorySnapshot,
      verifyAccountInventorySnapshot,
      executeNativeGamePlanAsync,
      executeNativeGemsPlanAsync,
      saveSelectedInGameDecksAsync,
      getWhoGoesMode,
      setWhoGoesMode,
      getPickedHeroIds,
      togglePickedHeroId,
      getSelectedCovilId,
      setSelectedCovilId,
      getSelectedDeckIds,
      toggleSelectedDeckId,
      simulateAbyssNightmareMap,
      fmtCompactNumber,
      AWAKENING_CURVE,
      computeAwakeningProjection,
      buildActionableUpgradePlans,
      discoverGameEsmUrl,
      loadGameEsmModuleAsync,
      getCachedGameEsmModule,
      callGameAllowedAction,
      hydrateInventoryFromServerIfAvailable,
      extractActiveBazarUidSet,
      isItemListedInBazar,
      validateMonsterDummyCatalog,
      evaluateLocalCatalogStatus,
      getCatalogStatus: () => STATE.catalogStatus,
      normalizeLocalCatalogBundle,
      setNormalizedLocalCatalog,
      getNormalizedLocalCatalog,
      getLastCatalogSyncRejection: () => STATE.lastCatalogSyncRejection,
      resolveCatalogTargetProfile,
      ABYSS_GLOBAL_RULES,
      ABYSS_MAP_CATALOG,
      getAbyssMap,
      setAbyssMap,
      getAbyssDifficulty,
      setAbyssDifficulty,
      isHeroMagicOriented,
      evaluateAbyssState,
      FORMULA_PROVENANCE,
      CANONICAL_EQUIP_SLOTS,
      RAGNAIDLE_CLASSES,
      DEATH_CAUSE_CODES,
      readLiveContentState,
      fetchPublicDailyRotationAsync,
      computeObjectiveMilestoneGap,
      getLiveContentState: () => STATE.liveContentState,
      getUpdateDiagnostics: () => Object.assign({}, STATE.updateDiagnostics),
      getProfileConfig: () => deepMerge({}, PROFILE_CONFIG),
      getEffectiveBalanceConfig,
      getCalibrationFactor,
      findActiveSaveKey,
      readSaveReadOnly,
      classifyItemSafety,
      inferItemSlotAndKind,
      getSaveMatFavSet,
      isItemMatFav,
      scheduleInventoryIndexUpdate,
      flushInventoryIndexSync,
      summarizeInventoryGuards,
      scoreItemForHero,
      scoreAccPairSynergy,
      estimatePartyNetGainPerHour,
      analyzeEquipOptimizations,
      simulateQuartets,
      buildDetailedSimulationReport,
      buildCovilThreePhasePlan,
      buildAbyssNightmarePlan,
      buildWorldAndGuildBossPlan,
      buildDeckRotationPlan,
      buildCardReleaseAndSwapPlan,
      buildContentMatrix,
      recordCombatEvent,
      clearCombatEvents,
      getCombatTelemetry,
      classifyDeathCause,
      buildAdaptiveSurvivalPlan,
      evaluateHeroArchetype,
      buildOfficialBuilderPayload,
      encodeOfficialBuilderUrlAsync,
      openOfficialBuilderForTeam,
      detectSchemaDrift,
      buildDriftDiagnosticJson,
      copyDriftDiagnostic,
      optimizeAndQueueAll,
      enqueueCandidate,
      enqueueSimulationItem,
      enqueueSimulationBatch,
      queueFullTeamSwapPackage,
      queueSurvivalPlanPackage: () => queueFullTeamSwapPackage('survival'),
      executeSingleApprovalItemAtomic,
      toggleQueueItemAutoEquip,
      toggleQueueBatchAutoEquip,
      executeApprovalBatchAtomic,
      getLastExecutionLog: () => STATE.lastExecutionLog,
      getExecutionLogs: () => EXECUTION_LOG_RING.getAll(),
      getAllowAutoApply,
      setAllowAutoApply,
      getManualChecklistMode,
      setManualChecklistMode,
      isAutoApplyActive,
      getActionAutoApplySupport,
      getQueue: () => STATE.queue.slice(),
      getPendingManualSteps,
      getQueueTotalPendingCount,
      markManualStepDone,
      markAllManualStepsDone,
      humanVetoLabel,
      getState: () => ({
        profileId: getProfileId(),
        saveSeq: STATE.saveSeq,
        worldEpoch: STATE.worldEpoch,
        currentMap: STATE.currentMap,
        uuidMasked: STATE.saveUuidMasked,
        executionMode: STATE.executionMode,
        pendingFullTeamConfirm: STATE.pendingFullTeamConfirm,
        queueCount: STATE.queue.length,
        errorsCount: ERROR_RING.size(),
        driftCount: DRIFT_RING.size(),
        minRefineProtect: getMinRefineProtect(),
        preset: getPreset(),
        mode: getMode(),
        target: getTarget(),
        lang: getLang(),
      }),
      teardown,
    };
  }

  // ------------------------------------------------------------------ Boot
  window.__rioHotReloadTeardown = teardown;
  window.__rioDebug = buildDebugHandle();

  if (window.location.origin !== GAME_ORIGIN) return;

  injectStyles();
  ensureRoot();

  addTrackedListener(window, 'resize', debouncedResize);
  addTrackedListener(document, 'visibilitychange', () => {
    if (document.hidden === true) {
      cancelInventorySweep();
    } else {
      rioTimeout(() => refreshCycle(false), 250);
    }
  });
  addTrackedListener(window, 'storage', (ev) => {
    if (ev && ev.key && ev.key.startsWith(SAVE_PREFIX)) {
      rioTimeout(() => refreshCycle(false), 150);
    }
  });
  addTrackedListener(window, 'pagehide', teardown);
  addTrackedListener(window, 'beforeunload', teardown);

  try {
    const wv = window.chrome && window.chrome.webview;
    if (wv && typeof wv.addEventListener === 'function') {
      wv.addEventListener('message', handleHostMessage);
      CLEANUP_FNS.push(() => {
        try { wv.removeEventListener('message', handleHostMessage); } catch (_) { /* ignore */ }
      });
    }
  } catch (_) { /* standalone browser */ }

  postDesktop('profile_config_pull', {});
  loadGameEsmModuleAsync().catch(() => {});
  refreshCycle(true);
  verifyPendingReloadReadback();
  postDesktop('status', { state: 'assistant' });
  postApprovalState();

  rioInterval(() => refreshCycle(false), 10000);
})();
