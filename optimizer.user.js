// ==UserScript==
// @name         RagnaIdle — Otimizador Local
// @namespace    ragnaidle-otimizador
// @version      1.1.9
// @description  Otimizador local limpo para RagnaIdle: fluxo fiel ao site (Otimizar + Pesadelo e Abismo + Diag.), filtro estrito classe/arma/escudo, executor nativo ESM com allowlist PERMITIDAS, snapshot anti-perda, gemas no Builder #z, 100% PT-BR/EN e Correr atras curado.
// @match        https://www.ragnaidle.com.br/play*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function rioMain() {
  'use strict';

  if (typeof window.__rioHotReloadTeardown === 'function') {
    try { window.__rioHotReloadTeardown('reinit'); } catch (_) { /* ignore */ }
  }

  // Fail-closed C# shell authorization guard: requires 64-hex nonce injected exclusively by C# host after Fluxo B RS256 check.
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

  // ------------------------------------------------------------------ Constants
  const VERSION = '1.1.9';
  const LEGACY_AUTO = false;
  const SAVE_PREFIX = 'idle-ragnarok-save-v3::';
  const HOST_SOURCE = 'rio';
  const HOST_EXPECTED_SOURCE = 'rio_host';
  const GAME_ORIGIN = 'https://www.ragnaidle.com.br';
  const PARTY_SIZE = 4;
  const MAX_ROSTER = 16;
  const IN_GAME_DECK_MAX = 10;
  const ROOT_ID = 'rio-root';
  const STYLE_ID = 'rio-style';
  const VALID_TABS = ['optimize', 'abismo_tab', 'diag'];
  const VALID_ROLES = ['dps', 'tank', 'support'];
  const CANONICAL_EQUIP_SLOTS = [
    'rightHand', 'leftHand', 'armor', 'garment', 'shoes',
    'headTop', 'headMid', 'headLow', 'acc1', 'acc2',
  ];

  const STORAGE_KEYS = {
    lang: 'rio.lang',
    panelOpen: 'rio.panelOpen',
    panelPos: 'rio.panelPos',
    activeTab: 'rio.activeTab',
    wideMode: 'rio.wideMode',
    guideState: 'rio.guideState',
    profileConfigPrefix: 'rio.profileConfig::',
    lastExecLogPrefix: 'rio.lastExecLog::',
    saveBackupPrefix: 'rio.lastSaveBackup::',
  };

  // Closed allowlist of native RagnaIdle ESM store actions & isolated single-RPCs.
  const PERMITIDAS = Object.freeze([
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
  ]);
  const PERMITIDAS_SET = new Set(PERMITIDAS);

  // Official 16 RagnaIdle classes (Base|Branch|Tier -> role, archetype, aliases).
  const RAGNAIDLE_CLASSES = [
    { id: 'rune_knight', builderKey: 'Swordman|A|third', name: 'Rune Knight', pt: 'Cavaleiro Runico', en: 'Rune Knight', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'letalidade', aliases: ['rune knight', 'cavaleiro runico', 'lord knight', 'knight', 'rk'] },
    { id: 'royal_guard', builderKey: 'Swordman|B|third', name: 'Royal Guard', pt: 'Guardiao Real', en: 'Royal Guard', defaultRole: 'tank', primaryStat: 'vit', nativeArchetype: 'sentinela', aliases: ['royal guard', 'guardiao real', 'crusader', 'paladin', 'rg'] },
    { id: 'ranger', builderKey: 'Archer|A|third', name: 'Ranger', pt: 'Sentinela', en: 'Ranger', defaultRole: 'dps', primaryStat: 'dex', nativeArchetype: 'letalidade', aliases: ['ranger', 'sentinela', 'hunter', 'sniper'] },
    { id: 'minstrel_wanderer', builderKey: 'Archer|B|third', name: 'Minstrel', pt: 'Trovador / Musa', en: 'Minstrel / Wanderer', defaultRole: 'support', primaryStat: 'dex', nativeArchetype: 'regencia', aliases: ['minstrel', 'wanderer', 'trovador', 'musa', 'bard', 'dancer', 'clown', 'gypsy'] },
    { id: 'warlock', builderKey: 'Mage|A|third', name: 'Warlock', pt: 'Arcano', en: 'Warlock', defaultRole: 'dps', primaryStat: 'int', nativeArchetype: 'harmonia', aliases: ['warlock', 'arcano', 'wizard', 'high wizard', 'wl'] },
    { id: 'sorcerer', builderKey: 'Mage|B|third', name: 'Sorcerer', pt: 'Feiticeiro', en: 'Sorcerer', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['sorcerer', 'feiticeiro', 'sage', 'professor', 'scholar'] },
    { id: 'arch_bishop', builderKey: 'Acolyte|A|third', name: 'Arch Bishop', pt: 'Arcebispo', en: 'Arch Bishop', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['arch bishop', 'arcebispo', 'priest', 'high priest', 'ab'] },
    { id: 'sura', builderKey: 'Acolyte|B|third', name: 'Sura', pt: 'Shura', en: 'Sura', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'encadear', aliases: ['sura', 'shura', 'monk', 'champion'] },
    { id: 'mechanic', builderKey: 'Merchant|A|third', name: 'Mechanic', pt: 'Mecanico', en: 'Mechanic', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'alcateia', aliases: ['mechanic', 'mecanico', 'blacksmith', 'whitesmith', 'mastersmith'] },
    { id: 'geneticist', builderKey: 'Merchant|B|third', name: 'Genetic', pt: 'Bioquimico', en: 'Geneticist', defaultRole: 'dps', primaryStat: 'int', nativeArchetype: 'alcateia', aliases: ['geneticist', 'genetic', 'genetico', 'bioquimico', 'alchemist', 'creator'] },
    { id: 'guillotine_cross', builderKey: 'Thief|A|third', name: 'Guillotine Cross', pt: 'Sicario', en: 'Guillotine Cross', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['guillotine cross', 'sicario', 'assassin', 'sinx', 'gx'] },
    { id: 'shadow_chaser', builderKey: 'Thief|B|third', name: 'Shadow Chaser', pt: 'Renegado', en: 'Shadow Chaser', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['shadow chaser', 'renegado', 'rogue', 'stalker', 'sc'] },
    { id: 'star_emperor', builderKey: 'Taekwon|A|third', name: 'Star Emperor', pt: 'Mestre Taekwon', en: 'Star Emperor', defaultRole: 'dps', primaryStat: 'str', nativeArchetype: 'encadear', aliases: ['star emperor', 'taekwon', 'star gladiator'] },
    { id: 'soul_reaper', builderKey: 'Taekwon|B|third', name: 'Soul Reaper', pt: 'Espiritualista', en: 'Soul Reaper', defaultRole: 'support', primaryStat: 'int', nativeArchetype: 'regencia', aliases: ['soul reaper', 'espiritualista', 'soul linker'] },
    { id: 'rebellion', builderKey: 'Gunslinger|A|third', name: 'Rebellion', pt: 'Justiceiro', en: 'Rebellion', defaultRole: 'dps', primaryStat: 'dex', nativeArchetype: 'encadear', aliases: ['rebellion', 'justiceiro', 'gunslinger'] },
    { id: 'kagerou_oboro', builderKey: 'Ninja|A|third', name: 'Kagerou / Oboro', pt: 'Ninja (Kagerou/Oboro)', en: 'Ninja (Kagerou/Oboro)', defaultRole: 'dps', primaryStat: 'agi', nativeArchetype: 'letalidade', aliases: ['kagerou', 'oboro', 'ninja'] },
  ];

  // Official weapon subType compatibility across all 16 classes & 25 catalog subTypes.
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

  const PARTY_BUFF_SKILLS = new Set([
    'PA_GOSPEL', 'RG3_KINGSGRACE', 'RG3_FAITH', 'PA_SACRIFICE',
    'AB_CLEMENTIA', 'AB_EXPIATIO', 'AB_SECRAMENT', 'AB_EPICLESIS', 'AB_OFFERTORIUM',
    'AB_HEALPARTY', 'AB_LAUDA', 'PR_SANCTUARY', 'PR_BLESSING', 'PR_MAGNIFICAT', 'PR_IMPOSITIO', 'PR_GLORIA',
    'MI_WINDWALK_MI', 'MI_TALENT', 'MI_DONTFORGETME', 'MI_HARMONIZE', 'MI_RUSH_WINDMILL',
    'BA_POEMBRAGI', 'BA_APPLEIDUN', 'DC_SERVICEFORYOU', 'DC_FORTUNEKISS',
    'SO_STRIKING', 'SO_ELEMENTAL', 'SO_WARMER', 'SL_KAITE', 'SL_KAAHI', 'SL_KAUPE', 'SR_SOULLINK',
  ]);

  const SLOT_ALIASES = {
    righthand: 'rightHand', right_hand: 'rightHand', both_hand: 'rightHand', weapon: 'rightHand', mainhand: 'rightHand', arma: 'rightHand',
    lefthand: 'leftHand', left_hand: 'leftHand', offhand: 'leftHand', shield: 'leftHand', escudo: 'leftHand',
    armor: 'armor', armour: 'armor', armadura: 'armor', body: 'armor',
    garment: 'garment', cloak: 'garment', manteau: 'garment', cape: 'garment', capa: 'garment',
    shoes: 'shoes', boots: 'shoes', footgear: 'shoes', botas: 'shoes',
    headtop: 'headTop', head_top: 'headTop', costume_head_top: 'headTop', head: 'headTop', helm: 'headTop', topo: 'headTop',
    headmid: 'headMid', head_mid: 'headMid', mid: 'headMid', meio: 'headMid',
    headlow: 'headLow', head_low: 'headLow', low: 'headLow', baixo: 'headLow',
    acc1: 'acc1', acc: 'acc1', accessory: 'acc1', accessory1: 'acc1', right_accessory: 'acc1', both_accessory: 'acc1', acessorio1: 'acc1',
    acc2: 'acc2', accessory2: 'acc2', left_accessory: 'acc2', acessorio2: 'acc2',
  };

  const WHO_GOES_MODES = ['current_party', 'pick_heroes', 'best_comp'];

  const BOSS_PROFILES = {
    wb_morroc: { id: 'wb_morroc', namePt: 'Satan Morocc', nameEn: 'Satan Morocc', element: 'shadow', elementLabelPt: 'Sombra 4', elementLabelEn: 'Shadow 4', race: 'demon', raceLabelPt: 'Demonio', raceLabelEn: 'Demon', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    wb_freya: { id: 'wb_freya', namePt: 'Twisted God Freyja', nameEn: 'Twisted God Freyja', element: 'holy', elementLabelPt: 'Sagrado 2', elementLabelEn: 'Holy 2', race: 'angel', raceLabelPt: 'Anjo', raceLabelEn: 'Angel', size: 'medium', sizeLabelPt: 'Medio', sizeLabelEn: 'Medium' },
    guild_boss: { id: 'guild_boss', namePt: 'Chefe da Guilda', nameEn: 'Guild Boss', element: 'fire', elementLabelPt: 'Fogo 3', elementLabelEn: 'Fire 3', race: 'demihuman', raceLabelPt: 'Humanoide', raceLabelEn: 'Demi-Human', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    torre: { id: 'torre', namePt: 'Torre de Thanatos', nameEn: 'Thanatos Tower', element: 'neutral', elementLabelPt: 'Misto', elementLabelEn: 'Mixed', race: 'demon', raceLabelPt: 'Misto', raceLabelEn: 'Mixed', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    covil: { id: 'covil', namePt: 'Covil', nameEn: 'Lair', element: 'shadow', elementLabelPt: 'Sombra 3', elementLabelEn: 'Shadow 3', race: 'demon', raceLabelPt: 'Demonio', raceLabelEn: 'Demon', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    abismo: { id: 'abismo', namePt: 'Abismo & Pesadelo', nameEn: 'Abyss & Nightmare', element: 'fire', elementLabelPt: 'Variado', elementLabelEn: 'Mixed', race: 'demon', raceLabelPt: 'Variado', raceLabelEn: 'Mixed', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
  };

  const GUILD_BOSS_TYPE_ORDER = ['gb_pyuriel', 'gb_daehyun', 'gb_kades', 'gb_gioia'];
  const GUILD_BOSS_TYPES = {
    gb_pyuriel: { id: 'gb_pyuriel', labelPt: 'Pyuriel', labelEn: 'Pyuriel', namePt: 'Pyuriel, o Estudante Furioso', nameEn: 'Pyuriel, the Furious Student', element: 'fire', elementLabelPt: 'Fogo 3', elementLabelEn: 'Fire 3', race: 'demihuman', raceLabelPt: 'Humanoide', raceLabelEn: 'Demi-Human', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    gb_daehyun: { id: 'gb_daehyun', labelPt: 'Daehyun', labelEn: 'Daehyun', namePt: 'Daehyun, o General', nameEn: 'Daehyun, the General', element: 'earth', elementLabelPt: 'Terra 3', elementLabelEn: 'Earth 3', race: 'demihuman', raceLabelPt: 'Humanoide', raceLabelEn: 'Demi-Human', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    gb_kades: { id: 'gb_kades', labelPt: 'Kades', labelEn: 'Kades', namePt: 'Kades, o Guardiao Sombrio', nameEn: 'Kades, the Dark Guardian', element: 'shadow', elementLabelPt: 'Sombra 4', elementLabelEn: 'Shadow 4', race: 'undead', raceLabelPt: 'Morto-Vivo', raceLabelEn: 'Undead', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
    gb_gioia: { id: 'gb_gioia', labelPt: 'Gioia', labelEn: 'Gioia', namePt: 'Gioia', nameEn: 'Gioia', element: 'wind', elementLabelPt: 'Vento 4', elementLabelEn: 'Wind 4', race: 'formless', raceLabelPt: 'Sem Forma', raceLabelEn: 'Formless', size: 'large', sizeLabelPt: 'Grande', sizeLabelEn: 'Large' },
  };

  const COVIL_BOSS_ORDER = ['covil_baphomet', 'covil_belzebu', 'covil_gopinich', 'covil_cavaleiro'];
  const COVIL_BOSS_CATALOG = {
    covil_baphomet: { id: 'covil_baphomet', labelPt: 'Covil do Baphomet', labelEn: 'Baphomet Lair', boss: 'Baphomet', element: 'shadow', race: 'demon', size: 'large' },
    covil_belzebu: { id: 'covil_belzebu', labelPt: 'Covil do Belzebu', labelEn: 'Beelzebub Lair', boss: 'Beelzebub', element: 'ghost', race: 'demon', size: 'large' },
    covil_gopinich: { id: 'covil_gopinich', labelPt: 'Covil do Gopinich', labelEn: 'Gopinich Lair', boss: 'Gopinich', element: 'earth', race: 'brute', size: 'large' },
    covil_cavaleiro: { id: 'covil_cavaleiro', labelPt: 'Covil do Cavaleiro do Abismo', labelEn: 'Abyssal Knight Lair', boss: 'Abysmal Knight', element: 'shadow', race: 'demihuman', size: 'large' },
  };

  const IN_GAME_DECK_CATALOG = [
    { deckId: 'wb_morroc', mode: 'wb_morroc', labelPt: 'Satan Morocc', labelEn: 'Satan Morocc', subPt: 'Chefe Mundial', subEn: 'World Boss' },
    { deckId: 'wb_freya', mode: 'wb_freya', labelPt: 'Twisted God Freyja', labelEn: 'Twisted God Freyja', subPt: 'Chefe Mundial', subEn: 'World Boss' },
    { deckId: 'gb_pyuriel', mode: 'guild_boss', labelPt: 'Pyuriel', labelEn: 'Pyuriel', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_daehyun', mode: 'guild_boss', labelPt: 'Daehyun', labelEn: 'Daehyun', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_kades', mode: 'guild_boss', labelPt: 'Kades', labelEn: 'Kades', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'gb_gioia', mode: 'guild_boss', labelPt: 'Gioia', labelEn: 'Gioia', subPt: 'Chefe da Guilda', subEn: 'Guild Boss' },
    { deckId: 'torre', mode: 'torre', labelPt: 'Torre de Thanatos', labelEn: 'Thanatos Tower', subPt: 'andares altos', subEn: 'high floors' },
    { deckId: 'covil_baphomet', mode: 'covil', labelPt: 'Covil do Baphomet', labelEn: 'Baphomet Lair', subPt: '1 deck: fase 3', subEn: '1 deck: phase 3' },
    { deckId: 'covil_belzebu', mode: 'covil', labelPt: 'Covil do Belzebu', labelEn: 'Beelzebub Lair', subPt: '1 deck: fase 3', subEn: '1 deck: phase 3' },
    { deckId: 'covil_gopinich', mode: 'covil', labelPt: 'Covil do Gopinich', labelEn: 'Gopinich Lair', subPt: '1 deck: fase 3', subEn: '1 deck: phase 3' },
    { deckId: 'covil_cavaleiro', mode: 'covil', labelPt: 'Covil do Cav. Abismo', labelEn: 'Abyss Knight Lair', subPt: '1 deck: fase 3', subEn: '1 deck: phase 3' },
  ];

  const ABYSS_DIFFICULTIES = ['normal', 'pesadelo', 'abismo'];
  const ABYSS_MAP_ORDER = ['magma_3', 'varmundt_1', 'rudus_3', 'verus_3'];
  const ABYSS_MAP_CATALOG = {
    magma_3: {
      id: 'magma_3', officialMapId: 'mag_dun03', labelPt: 'Magma 3 (mag_dun03)', labelEn: 'Magma 3 (mag_dun03)',
      mvpPt: 'Despair God Morroc', mvpEn: 'Despair God Morroc',
      commonMobs: ['Rigid Sky Deleter', 'Rigid Earth Deleter', 'Rigid Kaho', 'Rigid Explosion'],
      specialRuleNamePt: 'Sem Pocoes', specialRuleNameEn: 'No Potions',
      specialRulePt: 'Pocoes (0%) e roubo de vida reduzidos (10%); cura do suporte (75%) segura a party.',
      specialRuleEn: 'Potions (0%) and lifesteal reduced (10%); support heal (75%) holds the party.',
      trialNamePt: 'Prova da Chama', trialNameEn: 'Trial of Flame',
      trialDescPt: 'Gastar 55 min de Vigor sem wipe.', trialDescEn: 'Spend 55 min of Vigor without wipe.',
      dmgMul: 1.32, mvpHpScale: 1.25, commonHpScale: 1.15, spawnsPerMin: 24,
    },
    varmundt_1: {
      id: 'varmundt_1', officialMapId: 'ba_2whs01', labelPt: 'Varmundt 1 (ba_2whs01)', labelEn: 'Varmundt 1 (ba_2whs01)',
      mvpPt: 'Ifrit', mvpEn: 'Ifrit',
      commonMobs: ['Broken Cleaning Robot', 'Mutant Dolor', 'Mutant Twin Caput'],
      specialRuleNamePt: 'Enxame', specialRuleNameEn: 'Swarm',
      specialRulePt: 'Hordas de monstros pequenos; exige tanque forte (85% aggro).',
      specialRuleEn: 'Small monster hordes; requires strong tank (85% aggro).',
      trialNamePt: 'Prova da Horda', trialNameEn: 'Trial of the Horde',
      trialDescPt: 'Derrotar 50.000 monstros.', trialDescEn: 'Defeat 50,000 monsters.',
      dmgMul: 1.18, mvpHpScale: 1.18, commonHpScale: 0.92, spawnsPerMin: 36,
    },
    rudus_3: {
      id: 'rudus_3', officialMapId: 'sp_rudus3', labelPt: 'Rudus 3 (sp_rudus3)', labelEn: 'Rudus 3 (sp_rudus3)',
      mvpPt: 'Faceworm Queen', mvpEn: 'Faceworm Queen',
      commonMobs: ['Mutant Twin Caput', 'Mutant Dolor', 'Ashen Goat'],
      specialRuleNamePt: 'Nevoa', specialRuleNameEn: 'Mist',
      specialRulePt: 'Engole golpes fisicos/criticos; magia sempre acerta.',
      specialRuleEn: 'Absorbs physical/crit hits; magic always lands.',
      trialNamePt: 'Prova da Nevoa', trialNameEn: 'Trial of the Mist',
      trialDescPt: 'Derrotar 300 MVPs.', trialDescEn: 'Defeat 300 MVPs.',
      dmgMul: 1.15, mvpHpScale: 1.10, commonHpScale: 1.05, spawnsPerMin: 20,
    },
    verus_3: {
      id: 'verus_3', officialMapId: 'verus03', labelPt: 'Verus 3 (verus03)', labelEn: 'Verus 3 (verus03)',
      mvpPt: 'Detardeurus', mvpEn: 'Detardeurus',
      commonMobs: ['Exploration Rover', 'Repair Robot', 'Heavy Guard'],
      specialRuleNamePt: 'Couraca Arcana', specialRuleNameEn: 'Arcane Shell',
      specialRulePt: 'Blindado contra magia; pede dano fisico.',
      specialRuleEn: 'Armored against magic; requires physical DPS.',
      trialNamePt: 'Prova da Couraca', trialNameEn: 'Trial of the Shell',
      trialDescPt: 'Derrotar 1.500 monstros numa investida sem wipe.', trialDescEn: 'Defeat 1,500 monsters in one run without wipe.',
      dmgMul: 1.24, mvpHpScale: 1.22, commonHpScale: 1.12, spawnsPerMin: 22,
    },
  };

  const AWAKENING_CURVE = [
    { star: 1, copies: 1, zeny: 400000, chancePct: 100, gainStepPct: 7.0, milestone: '' },
    { star: 2, copies: 1, zeny: 800000, chancePct: 100, gainStepPct: 7.2, milestone: '' },
    { star: 3, copies: 1, zeny: 1400000, chancePct: 80, gainStepPct: 7.8, milestone: 'Marco 1' },
    { star: 4, copies: 1, zeny: 2200000, chancePct: 70, gainStepPct: 7.4, milestone: '' },
    { star: 5, copies: 1, zeny: 3500000, chancePct: 60, gainStepPct: 7.5, milestone: '' },
    { star: 6, copies: 1, zeny: 5000000, chancePct: 50, gainStepPct: 8.6, milestone: 'Marco 2' },
    { star: 7, copies: 1, zeny: 6800000, chancePct: 40, gainStepPct: 8.0, milestone: '' },
    { star: 8, copies: 1, zeny: 8200000, chancePct: 35, gainStepPct: 8.2, milestone: '' },
    { star: 9, copies: 1, zeny: 9700000, chancePct: 30, gainStepPct: 11.0, milestone: 'Barreira' },
    { star: 10, copies: 1, zeny: 12000000, chancePct: 20, gainStepPct: 12.0, milestone: 'Max' },
  ];

  const VALID_MODES = ['wb_morroc', 'wb_freya', 'guild_boss', 'torre', 'covil', 'abismo'];
  const ROLE_WEIGHTS = {
    dps: { atk: 1.45, matk: 0.45, def: 0.35, mdef: 0.30, hp: 0.03, str: 3.1, agi: 1.7, vit: 0.6, int: 0.9, dex: 2.1, luk: 1.4, crit: 2.3, critDmg: 2.6, aspd: 2.2, refine: 5.5, card: 22, gem: 15 },
    tank: { atk: 0.55, matk: 0.15, def: 2.5, mdef: 2.1, hp: 0.16, str: 1.1, agi: 0.8, vit: 3.9, int: 0.6, dex: 0.9, luk: 0.5, crit: 0.4, critDmg: 0.5, aspd: 0.7, refine: 6.2, card: 22, gem: 14 },
    support: { atk: 0.25, matk: 1.25, def: 1.2, mdef: 1.4, hp: 0.10, str: 0.3, agi: 0.8, vit: 2.3, int: 3.2, dex: 2.0, luk: 0.8, crit: 0.3, critDmg: 0.3, aspd: 0.7, refine: 4.5, card: 20, gem: 14 },
  };

  // ------------------------------------------------------------------ Utilities
  const NATIVE_LS_GET = (typeof Storage !== 'undefined' && Storage.prototype && Storage.prototype.getItem) || null;
  const NATIVE_LS_SET = (typeof Storage !== 'undefined' && Storage.prototype && Storage.prototype.setItem) || null;

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : (fallback !== undefined ? fallback : 0);
  }
  function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtInt(v) {
    const n = Math.round(num(v, 0));
    try { return n.toLocaleString(getLang() === 'en' ? 'en-US' : 'pt-BR'); } catch (_) { return String(n); }
  }
  function fmtCompactNumber(val) {
    const n = Math.abs(num(val, 0));
    const sign = num(val, 0) < 0 ? '-' : '';
    const dec = (x) => x.toFixed(x >= 10 ? 1 : 2).replace(/\.0+$|(\.[0-9]*[1-9])0+$/, '$1').replace('.', getLang() === 'en' ? '.' : ',');
    if (n >= 1e12) return `${sign}${dec(n / 1e12)} tri`;
    if (n >= 1e9) return `${sign}${dec(n / 1e9)} bi`;
    if (n >= 1e6) return `${sign}${dec(n / 1e6)} mi`;
    if (n >= 1e3) return `${sign}${dec(n / 1e3)} mil`;
    return `${sign}${fmtInt(n)}`;
  }
  function fastHash(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  function lsRawGet(k) { try { return NATIVE_LS_GET ? NATIVE_LS_GET.call(window.localStorage, k) : window.localStorage.getItem(k); } catch (_) { return null; } }
  function lsRawSet(k, v) { try { if (NATIVE_LS_SET) NATIVE_LS_SET.call(window.localStorage, k, v); else window.localStorage.setItem(k, v); } catch (_) { /* ignore */ } }
  function lsGet(k, fb) { try { const r = lsRawGet(k); return r === null ? fb : JSON.parse(r); } catch (_) { return fb; } }
  function lsSet(k, v) { try { lsRawSet(k, JSON.stringify(v)); } catch (_) { /* ignore */ } }
  function debounce(fn, ms) {
    let t = null;
    const w = function () { const a = arguments; if (t !== null) clearTimeout(t); t = setTimeout(() => { t = null; fn.apply(null, a); }, ms); };
    w.cancel = () => { if (t !== null) { clearTimeout(t); t = null; } };
    return w;
  }

  function getProfileId() { return String(window.__rioProfileName || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default'; }
  function getLang() { const raw = String(STATE ? STATE.lang : (lsGet(STORAGE_KEYS.lang, 'pt-BR') || 'pt-BR')).toLowerCase(); return raw.startsWith('en') ? 'en' : 'pt-BR'; }
  function L(pt, en) { return getLang() === 'en' ? en : pt; }
  function normalizeRole(r) { const x = String(r || '').trim().toLowerCase(); return VALID_ROLES.indexOf(x) >= 0 ? x : 'dps'; }
  function normalizeActiveTab(raw) { const t = String(raw || 'optimize').trim().toLowerCase(); return VALID_TABS.indexOf(t) >= 0 ? t : 'optimize'; }
  function postDesktop(type, payload) {
    try {
      window.chrome.webview.postMessage(JSON.stringify(Object.assign({ source: HOST_SOURCE, type }, payload || {})));
    } catch (_) { /* ignore */ }
  }
  function safeSection(name, fn, fallback) {
    try { return fn(); } catch (err) {
      if (STATE && Array.isArray(STATE.errors)) {
        STATE.errors.push({ section: name, message: String((err && err.message) || err) });
        if (STATE.errors.length > 30) STATE.errors.shift();
      }
      return fallback;
    }
  }

  // ------------------------------------------------------------------ App State
  const PROFILE_CFG = Object.assign({
    mode: 'wb_morroc',
    target: '1',
    whoGoesMode: 'best_comp',
    pickedHeroIds: [],
    selectedCovilId: 'covil_baphomet',
    selectedDeckIds: ['wb_morroc'],
    guildBossOverride: 'auto',
    abyssMap: 'magma_3',
    abyssDifficulty: 'abismo',
    minRefineProtect: 7,
    schemaFingerprint: null,
  }, lsGet(`${STORAGE_KEYS.profileConfigPrefix}${getProfileId()}`, {}) || {});

  function saveProfileCfg(patch) {
    Object.assign(PROFILE_CFG, patch || {});
    lsSet(`${STORAGE_KEYS.profileConfigPrefix}${getProfileId()}`, PROFILE_CFG);
    postDesktop('profile_config_update', { config: PROFILE_CFG });
  }

  const STATE = {
    lang: String(lsGet(STORAGE_KEYS.lang, 'pt-BR') || 'pt-BR'),
    saveKey: '',
    saveUuidMasked: '',
    saveSeq: null,
    worldEpoch: null,
    saveSource: 'localStorage',
    lastSaveRefreshAt: 0,
    lastEquipUidSig: '',
    rawHash: '',
    rawLength: 0,
    save: null,
    errors: [],
    lastStorageAudit: null,
    lastDriftReport: null,
    lastSimulation: null,
    lastExecutionLog: lsGet(`${STORAGE_KEYS.lastExecLogPrefix}${getProfileId()}`, null),
    lastAccountSnapshotAudit: null,
    lastCatalogSyncRejection: null,
    lastLiveSyncDiagnostics: null,
    catalogStatus: null,
    normalizedCatalog: null,
    gameModuleCache: null,
    gamedataCardFn: null,
    gamedataRefineFn: null,
    gamedataItemDefFn: null,
    activeBazarUidSet: new Set(),
    invIndexMap: new Map(),
    executionProgress: null,
    needsGameReloadHint: false,
    licenseInfo: null,
    updateDiagnostics: { localVersion: VERSION, remoteVersion: '', lastUpdateCheck: '', sha256Match: null, failureReason: '' },
    activeTab: normalizeActiveTab(lsGet(STORAGE_KEYS.activeTab, 'optimize')),
    activeActionSubtab: 'do_now',
    selectedDiffHeroId: '',
    awakeningSliderByItem: {},
    wideMode: !!lsGet(STORAGE_KEYS.wideMode, false),
    guideOpen: lsGet(STORAGE_KEYS.guideState, 'closed') === 'open',
    panelOpen: lsGet(STORAGE_KEYS.panelOpen, true) !== false,
    tabScrollMap: Object.create(null),
    lastRenderedTab: '',
    toast: null,
    toastTimer: null,
    approvalRunning: false,
    disposed: false,
  };

  function getMode() { return VALID_MODES.indexOf(PROFILE_CFG.mode) >= 0 ? PROFILE_CFG.mode : 'wb_morroc'; }
  function getTarget() { return String(PROFILE_CFG.target || '1'); }
  function getMinRefineProtect() { return Math.max(0, Math.min(20, Math.round(num(PROFILE_CFG.minRefineProtect, 7)))); }
  function getWhoGoesMode() { return WHO_GOES_MODES.indexOf(PROFILE_CFG.whoGoesMode) >= 0 ? PROFILE_CFG.whoGoesMode : 'best_comp'; }
  function getPickedHeroIds() { return Array.isArray(PROFILE_CFG.pickedHeroIds) ? PROFILE_CFG.pickedHeroIds.slice(0, PARTY_SIZE) : []; }
  function getSelectedCovilId() { return COVIL_BOSS_CATALOG[PROFILE_CFG.selectedCovilId] ? PROFILE_CFG.selectedCovilId : 'covil_baphomet'; }
  function getSelectedDeckIds() { return Array.isArray(PROFILE_CFG.selectedDeckIds) ? PROFILE_CFG.selectedDeckIds.slice(0, IN_GAME_DECK_MAX) : ['wb_morroc']; }
  function getAbyssMap() { return ABYSS_MAP_CATALOG[PROFILE_CFG.abyssMap] ? PROFILE_CFG.abyssMap : 'magma_3'; }
  function getAbyssDifficulty() { return ABYSS_DIFFICULTIES.indexOf(PROFILE_CFG.abyssDifficulty) >= 0 ? PROFILE_CFG.abyssDifficulty : 'abismo'; }
  function getGuildBossOverride() { return GUILD_BOSS_TYPES[PROFILE_CFG.guildBossOverride] ? PROFILE_CFG.guildBossOverride : 'auto'; }

  function setMode(m) { saveProfileCfg({ mode: VALID_MODES.indexOf(m) >= 0 ? m : 'wb_morroc' }); if (STATE.save) STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { mode: getMode(), target: getTarget(), force: true }), null); scheduleRender(); }
  function setWhoGoesMode(m) { const next = WHO_GOES_MODES.indexOf(m) >= 0 ? m : 'best_comp'; saveProfileCfg({ whoGoesMode: next }); if (STATE.save) STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { force: true }), null); scheduleRender(); return next; }
  function togglePickedHeroId(hid) {
    const id = String(hid || '').trim();
    if (!id) return getPickedHeroIds();
    const cur = getPickedHeroIds();
    const idx = cur.indexOf(id);
    if (idx >= 0) cur.splice(idx, 1);
    else if (cur.length < PARTY_SIZE) cur.push(id);
    saveProfileCfg({ pickedHeroIds: cur });
    if (STATE.save) STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
    scheduleRender();
    return cur;
  }
  function setAbyssMap(id) { saveProfileCfg({ abyssMap: ABYSS_MAP_CATALOG[id] ? id : 'magma_3' }); scheduleRender(); }
  function setAbyssDifficulty(d) { saveProfileCfg({ abyssDifficulty: ABYSS_DIFFICULTIES.indexOf(d) >= 0 ? d : 'abismo' }); scheduleRender(); }
  function setSelectedCovilId(id) { saveProfileCfg({ selectedCovilId: COVIL_BOSS_CATALOG[id] ? id : 'covil_baphomet' }); if (STATE.save) STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { force: true }), null); scheduleRender(); }
  function setGuildBossOverride(id) { saveProfileCfg({ guildBossOverride: GUILD_BOSS_TYPES[id] ? id : 'auto' }); if (STATE.save) STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { force: true }), null); scheduleRender(); }
  function toggleSelectedDeckId(id) {
    const cur = getSelectedDeckIds();
    const idx = cur.indexOf(id);
    if (idx >= 0) cur.splice(idx, 1);
    else if (cur.length < IN_GAME_DECK_MAX && IN_GAME_DECK_CATALOG.some((d) => d.deckId === id)) cur.push(id);
    saveProfileCfg({ selectedDeckIds: cur });
    scheduleRender();
  }

  // --------------------------------------------------- Save Reader & Storage Audit
  function isAuthOrSecretKey(k) { return /(^sb-.*-auth-token|auth-token|refresh_token|access_token|session_token|password|apikey)/i.test(String(k || '')); }
  function maskUuid(u) { const s = String(u || ''); return s.length > 8 ? `${s.slice(0, 4)}...${s.slice(-4)}` : '****'; }

  function findActiveSaveKey() {
    try {
      // Prefer game's own active owner pointer (not an auth token) when present and valid.
      const owner = String(lsRawGet('idle-ragnarok-owner') || '').trim();
      if (owner && owner.toLowerCase() !== 'guest') {
        const ownerKey = `${SAVE_PREFIX}${owner}`;
        const ownerRaw = lsRawGet(ownerKey);
        if (ownerRaw && ownerRaw.length > 10) return ownerKey;
      }
      let bestKey = '';
      let bestSeq = -1;
      let bestTick = -1;
      let bestLen = -1;
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k || !k.startsWith(SAVE_PREFIX) || k.endsWith('::guest')) continue;
        const raw = lsRawGet(k);
        if (!raw) continue;
        const seqM = raw.match(/"saveSeq"\s*:\s*(\d+)/);
        const tickM = raw.match(/"lastTick"\s*:\s*(\d+)/);
        const seq = seqM ? Number(seqM[1]) : 0;
        const tick = tickM ? Number(tickM[1]) : 0;
        const len = raw.length;
        if (
          !bestKey ||
          seq > bestSeq ||
          (seq === bestSeq && tick > bestTick) ||
          (seq === bestSeq && tick === bestTick && len > bestLen)
        ) {
          bestKey = k;
          bestSeq = seq;
          bestTick = tick;
          bestLen = len;
        }
      }
      return bestKey;
    } catch (_) { return ''; }
  }

  function readLiveEsmStoreSnapshot() {
    const store = resolveNativeGameStore(STATE.gameModuleCache);
    if (!store || typeof store.getState !== 'function') return null;
    try {
      const st = store.getState();
      if (!st || !Array.isArray(st.heroes) || st.heroes.length === 0 || !Array.isArray(st.inventory)) return null;
      return {
        heroes: st.heroes,
        inventory: st.inventory,
        party: st.party,
        matFav: st.matFav,
        saveSeq: st.saveSeq,
        worldEpoch: st.worldEpoch,
        lastTick: st.lastTick,
        currentMap: st.currentMap,
        ascension: st.ascension,
        ascensionCrystals: st.ascensionCrystals,
        vocationCrystals: st.vocationCrystals,
        bazarListings: st.bazarListings,
      };
    } catch (_) { return null; }
  }

  function buildEquipUidSig(save) {
    const heroes = save && Array.isArray(save.heroes) ? save.heroes : [];
    const parts = [];
    for (let h = 0; h < heroes.length; h++) {
      const eq = heroes[h] && isPlainObject(heroes[h].equip) ? heroes[h].equip : {};
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const sk = CANONICAL_EQUIP_SLOTS[s];
        const v = eq[sk];
        if (!v) continue;
        parts.push(`${h}:${sk}:${typeof v === 'object' ? getItemUid(v) : String(v)}:${typeof v === 'object' ? getItemRefine(v) : 0}:${typeof v === 'object' ? getItemAwakening(v) : 0}`);
      }
    }
    return fastHash(parts.join('|'));
  }

  function extractSaveMeta(save) {
    if (!save || typeof save !== 'object') return { saveSeq: null, worldEpoch: null, currentMap: '' };
    return {
      saveSeq: save.saveSeq !== undefined ? num(save.saveSeq, null) : null,
      worldEpoch: save.worldEpoch !== undefined && save.worldEpoch !== null ? String(save.worldEpoch) : null,
      currentMap: String(save.currentMap || ''),
    };
  }

  function auditGameStorageKeys(activeKey) {
    const localGameKeys = [];
    const sessionGameKeys = [];
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k || isAuthOrSecretKey(k) || k.startsWith('rio.')) continue;
        if (k === activeKey || /ragnarok|ragnaidle|idle-ragnarok|save/i.test(k)) localGameKeys.push(k);
      }
    } catch (_) { /* ignore */ }
    try {
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (!k || isAuthOrSecretKey(k) || k.startsWith('rio.')) continue;
        if (/ragnarok|ragnaidle|save/i.test(k)) sessionGameKeys.push(k);
      }
    } catch (_) { /* ignore */ }
    const audit = {
      localKeys: localGameKeys.slice(),
      localGameKeys,
      localKeysCount: localGameKeys.length,
      sessionKeys: sessionGameKeys.slice(),
      sessionGameKeys,
      indexedDbNames: [],
      authExcluded: true,
    };
    STATE.lastStorageAudit = audit;
    return audit;
  }

  function readSaveReadOnly(force) {
    const key = findActiveSaveKey();
    const raw = key ? lsRawGet(key) : null;
    let parsed = null;
    let hash = '';
    let rawLen = 0;
    if (raw && raw.length <= 15 * 1024 * 1024) {
      hash = fastHash(raw);
      rawLen = raw.length;
      try {
        const obj = JSON.parse(raw);
        if (isPlainObject(obj)) parsed = obj;
      } catch (_) { parsed = null; }
    }

    const live = readLiveEsmStoreSnapshot();
    let useLive = false;
    if (live) {
      if (!parsed) {
        useLive = true;
      } else {
        const localSeq = num(parsed.saveSeq, 0);
        const liveSeq = num(live.saveSeq, 0);
        const localTick = num(parsed.lastTick, 0);
        const liveTick = num(live.lastTick, 0);
        const localInvLen = Array.isArray(parsed.inventory) ? parsed.inventory.length : 0;
        if (liveSeq >= localSeq || liveTick > localTick || live.inventory.length !== localInvLen) {
          useLive = true;
        }
      }
    }

    const effective = useLive ? Object.assign({}, parsed || {}, live) : parsed;
    if (!effective) {
      STATE.saveKey = '';
      STATE.save = null;
      STATE.saveSource = 'localStorage';
      return { found: false, dirty: false, save: null };
    }

    const eqSig = buildEquipUidSig(effective);
    const invLen = Array.isArray(effective.inventory) ? effective.inventory.length : 0;
    const effSeq = effective.saveSeq !== undefined ? num(effective.saveSeq, null) : null;
    const effSource = useLive ? 'live_esm_store' : 'localStorage';
    const effHash = useLive ? fastHash(`${hash}|${String(effSeq)}|${invLen}|${eqSig}`) : hash;

    if (
      !force &&
      key === STATE.saveKey &&
      effHash === STATE.rawHash &&
      eqSig === STATE.lastEquipUidSig &&
      effSource === STATE.saveSource &&
      STATE.save
    ) {
      return { found: true, dirty: false, save: STATE.save };
    }

    const meta = extractSaveMeta(effective);
    STATE.saveKey = key;
    STATE.saveUuidMasked = key ? maskUuid(key.slice(SAVE_PREFIX.length)) : 'esm';
    STATE.saveSeq = meta.saveSeq;
    STATE.worldEpoch = meta.worldEpoch;
    STATE.saveSource = effSource;
    STATE.lastSaveRefreshAt = Date.now();
    STATE.lastEquipUidSig = eqSig;
    STATE.rawHash = effHash;
    STATE.rawLength = rawLen;
    STATE.save = effective;
    auditGameStorageKeys(key);
    return { found: true, dirty: true, save: effective };
  }

  // ------------------------------------------------ Catalog Sync & Schema Check
  function buildCatalogIndex(entries) {
    const byId = Object.create(null);
    if (!Array.isArray(entries)) return byId;
    for (let i = 0; i < entries.length; i++) {
      const r = entries[i];
      if (!r || typeof r !== 'object') continue;
      [r.id, r.aegis, r.name].forEach((k) => {
        if (!k) return;
        const low = String(k).trim().toLowerCase();
        if (low && !byId[low]) byId[low] = r;
      });
    }
    return byId;
  }

  function normalizeLocalCatalogBundle(rawInput) {
    if (rawInput === null || rawInput === undefined) return { ok: false, reason: 'null_or_missing_payload' };
    let obj = rawInput;
    if (typeof rawInput === 'string') {
      try { obj = JSON.parse(rawInput); } catch (_) { return { ok: false, reason: 'invalid_json_string' }; }
    }
    if (!isPlainObject(obj) || !isPlainObject(obj.domains)) return { ok: false, reason: 'empty_or_invalid_payload' };
    const rep = isPlainObject(obj.report) ? obj.report : {};
    const trunc = Array.isArray(rep.truncatedFiles) ? rep.truncatedFiles : [];
    const d = obj.domains;
    const normDom = (name) => {
      const rawDom = d[name];
      if (Array.isArray(rawDom)) {
        return { validCount: rawDom.length, entries: rawDom, byId: buildCatalogIndex(rawDom) };
      }
      const dom = isPlainObject(rawDom) ? rawDom : { validCount: 0, entries: [] };
      const entries = Array.isArray(dom.entries) ? dom.entries : [];
      const validCount = num(dom.validCount, entries.length);
      return { validCount, entries, byId: isPlainObject(dom.byId) ? dom.byId : buildCatalogIndex(entries) };
    };
    const normalized = {
      schemaVersion: String(obj.schemaVersion || '1.0.0'),
      report: Object.assign({}, rep, { truncatedFiles: trunc }),
      monsters: normDom('monsters'),
      items: normDom('items'),
      cards: normDom('cards'),
      skills: normDom('skills'),
      gemRanges: normDom('gemRanges'),
      ascensionNodes: Array.isArray(obj.ascensionNodes) ? obj.ascensionNodes : [],
      combatRules: isPlainObject(obj.combatRules) ? obj.combatRules : { pets: {} },
    };
    const total = normalized.monsters.validCount + normalized.items.validCount + normalized.cards.validCount;
    if (trunc.length > 0) return { ok: false, reason: 'truncated_payload', catalog: normalized, truncatedFiles: trunc };
    if (total <= 0) return { ok: false, reason: 'empty_or_invalid_payload' };
    return { ok: true, catalog: normalized, truncatedFiles: [] };
  }

  function evaluateLocalCatalogStatus(save, esmMod) {
    const cat = STATE.normalizedCatalog;
    const hasMon = !!(cat && cat.monsters && cat.monsters.validCount > 0);
    const hasItems = !!(cat && cat.items && cat.items.validCount > 0);
    const hasCards = !!(cat && cat.cards && cat.cards.validCount > 0);
    const hasEsm = !!(esmMod || STATE.gameModuleCache);
    const trunc = (cat && cat.report && Array.isArray(cat.report.truncatedFiles)) ? cat.report.truncatedFiles : [];
    const missing = [];
    if (!hasMon) missing.push('monsters');
    if (!hasItems) missing.push('items');
    if (!hasCards) missing.push('cards');
    const partialSimulation = !(hasMon && hasItems && hasCards) || trunc.length > 0;
    const status = {
      partialSimulation,
      hasMonsters: hasMon,
      hasItems,
      hasCards,
      hasSkills: !!(cat && cat.skills && cat.skills.validCount > 0),
      hasGemRanges: !!(cat && cat.gemRanges && cat.gemRanges.validCount > 0),
      esmStoreLoaded: hasEsm,
      missingDomains: missing,
      truncatedFiles: trunc,
      counts: {
        monsters: hasMon ? cat.monsters.validCount : 0,
        items: hasItems ? cat.items.validCount : 0,
        cards: hasCards ? cat.cards.validCount : 0,
        skills: cat && cat.skills ? cat.skills.validCount : 0,
        gemRanges: cat && cat.gemRanges ? cat.gemRanges.validCount : 0,
      },
      saveHeroes: save && Array.isArray(save.heroes) ? save.heroes.length : 0,
    };
    STATE.catalogStatus = status;
    return status;
  }

  function setNormalizedLocalCatalog(rawInput, opts) {
    const fromHost = !!(opts && opts.fromHostSync);
    const res = normalizeLocalCatalogBundle(rawInput);
    if (!res.ok) {
      STATE.lastCatalogSyncRejection = {
        reason: res.reason,
        fromHostSync: fromHost,
        at: new Date().toISOString(),
      };
      if (!fromHost && res.catalog) {
        STATE.normalizedCatalog = res.catalog;
        return evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
      }
      return STATE.catalogStatus || evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
    }
    STATE.normalizedCatalog = res.catalog;
    STATE.lastCatalogSyncRejection = null;
    const st = evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
    if (STATE.save) {
      STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(STATE.save, { force: true }), null);
    }
    scheduleRender();
    return st;
  }

  function getNormalizedLocalCatalog() { return STATE.normalizedCatalog; }

  function resolveCatalogTargetProfile(mode, targetOpt) {
    const cat = STATE.normalizedCatalog;
    const floorNum = Math.round(num(targetOpt, 1));
    if (cat && cat.monsters && Array.isArray(cat.monsters.entries) && cat.monsters.entries.length > 0) {
      const mList = cat.monsters.entries;
      if (mode === 'torre' && floorNum > 0) {
        const onFloor = mList.filter((m) => m.floor === floorNum);
        const bossTarget = onFloor.find((m) => m.isBoss) || mList.find((m) => m.isBoss) || mList[0];
        const areaTarget = onFloor.find((m) => !m.isBoss) || mList.find((m) => !m.isBoss) || bossTarget;
        if (bossTarget) {
          return {
            source: 'catalog', id: bossTarget.id, name: bossTarget.name, hp: bossTarget.hp,
            def: bossTarget.def, mdef: bossTarget.mdef, element: bossTarget.element,
            race: bossTarget.race, size: bossTarget.size, floor: bossTarget.floor,
            areaTarget, bossTarget,
          };
        }
      }
      const fallback = mList.find((m) => m.isBoss) || mList[0];
      if (fallback) {
        return {
          source: 'catalog', id: fallback.id, name: fallback.name, hp: fallback.hp,
          def: fallback.def, mdef: fallback.mdef, element: fallback.element,
          race: fallback.race, size: fallback.size, areaTarget: fallback, bossTarget: fallback,
        };
      }
    }
    return null;
  }

  function computeSchemaFingerprint(save) {
    const out = {};
    if (isPlainObject(save)) {
      Object.keys(save).sort().forEach((k) => { out[k] = Array.isArray(save[k]) ? 'array' : typeof save[k]; });
    }
    return out;
  }

  function detectSchemaDrift(save) {
    if (!save) return { ok: true, added: [], removed: [], typeChanged: [] };
    const cur = computeSchemaFingerprint(save);
    const prev = isPlainObject(PROFILE_CFG.schemaFingerprint) ? PROFILE_CFG.schemaFingerprint : null;
    if (!prev) {
      saveProfileCfg({ schemaFingerprint: cur });
      STATE.lastDriftReport = { ok: true, added: [], removed: [], typeChanged: [] };
      return STATE.lastDriftReport;
    }
    const added = Object.keys(cur).filter((k) => !(k in prev));
    const removed = Object.keys(prev).filter((k) => !(k in cur));
    const typeChanged = Object.keys(cur).filter((k) => (k in prev) && prev[k] !== cur[k]);
    const ok = added.length === 0 && removed.length === 0 && typeChanged.length === 0;
    STATE.lastDriftReport = { ok, added, removed, typeChanged };
    return STATE.lastDriftReport;
  }

  function acceptCurrentFingerprint() {
    if (!STATE.save) return;
    saveProfileCfg({ schemaFingerprint: computeSchemaFingerprint(STATE.save) });
    STATE.lastDriftReport = { ok: true, added: [], removed: [], typeChanged: [] };
    showToast(L('Formato do save atualizado.', 'Save format updated.'), 'ok');
    scheduleRender();
  }

  function inspectSampleGemShape(save) {
    if (!save || typeof save !== 'object') return null;
    const summarize = (g, src) => {
      if (g === null || g === undefined) return null;
      if (typeof g !== 'object') return { src, type: typeof g };
      if (Array.isArray(g)) {
        return { src, type: 'array', length: g.length, el0Type: g.length > 0 ? typeof g[0] : 'none' };
      }
      const keys = Object.keys(g).slice(0, 20);
      const arrayKeys = {};
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (Array.isArray(g[k])) {
          const el = g[k][0];
          arrayKeys[k] = {
            len: g[k].length,
            elType: el === undefined ? 'none' : (Array.isArray(el) ? 'array' : typeof el),
            elKeys: isPlainObject(el) ? Object.keys(el).slice(0, 10) : [],
          };
        }
      }
      return { src, type: 'object', keys, arrayKeys };
    };
    const heroes = Array.isArray(save.heroes) ? save.heroes : [];
    for (let h = 0; h < heroes.length; h++) {
      const eq = heroes[h] && isPlainObject(heroes[h].equip) ? heroes[h].equip : {};
      const eqKeys = Object.keys(eq);
      for (let i = 0; i < eqKeys.length; i++) {
        const it = eq[eqKeys[i]];
        if (!it || typeof it !== 'object') continue;
        const gs = Array.isArray(it.gemas) ? it.gemas : (Array.isArray(it.gems) ? it.gems : []);
        if (gs.length > 0) return summarize(gs[0], 'equipped');
      }
    }
    const inv = Array.isArray(save.inventory) ? save.inventory : [];
    for (let i = 0; i < inv.length; i++) {
      const it = inv[i];
      if (!it || typeof it !== 'object') continue;
      if (inferItemSlotAndKind(it).category === 'gem') return summarize(it, 'inventory');
    }
    return null;
  }

  function buildDriftDiagnosticJson() {
    const audit = STATE.lastStorageAudit || auditGameStorageKeys(STATE.saveKey);
    const catSt = STATE.catalogStatus || evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
    return JSON.stringify({
      scriptVersion: VERSION,
      legacyAuto: LEGACY_AUTO,
      profileId: getProfileId(),
      timestamp: new Date().toISOString(),
      saveMeta: {
        hasSave: !!STATE.save,
        uuidMasked: STATE.saveUuidMasked || '-',
        saveSeq: STATE.saveSeq,
        worldEpoch: STATE.worldEpoch,
        rawHash: STATE.rawHash || '-',
      },
      license: STATE.licenseInfo ? {
        isValid: !!STATE.licenseInfo.isValid,
        expiresAt: STATE.licenseInfo.expiresAt || '',
        remaining: getLang() === 'en' ? STATE.licenseInfo.labelEn : STATE.licenseInfo.labelPt,
      } : null,
      catalogStatus: catSt,
      partialSimulation: Boolean(catSt.partialSimulation),
      esmStoreLoaded: Boolean(STATE.gameModuleCache),
      bazarProtectedCount: STATE.activeBazarUidSet ? STATE.activeBazarUidSet.size : 0,
      sampleGemShape: inspectSampleGemShape(STATE.save),
      lastCatalogSyncRejection: STATE.lastCatalogSyncRejection,
      lastAccountSnapshotAudit: STATE.lastAccountSnapshotAudit,
      storageAudit: audit,
      drift: STATE.lastDriftReport || { ok: true, added: [], removed: [], typeChanged: [] },
      lastExecutionLog: STATE.lastExecutionLog,
      updateDiagnostics: STATE.updateDiagnostics,
    }, null, 2);
  }

  function copyDriftDiagnostic() {
    const text = buildDriftDiagnosticJson();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
      }
    } catch (_) { /* ignore */ }
    showToast(L('Diagnostico copiado.', 'Diagnostics copied.'), 'ok');
  }

  // --------------------------------------------------- Safety, Bazar & Class Compatibility
  function normalizeSlotKey(raw) {
    const k = String(raw || '').trim().toLowerCase().replace(/\s+/g, '_');
    return SLOT_ALIASES[k] || (CANONICAL_EQUIP_SLOTS.indexOf(String(raw || '')) >= 0 ? String(raw) : '');
  }

  const MARCO_NAME_MAP = {
    baluarte: 'Baluarte', vigor: 'Vigor', regencia: 'Regencia', espinhos: 'Espinhos',
    barreira: 'Barreira', furia: 'Furia', letalidade: 'Letalidade', harmonia: 'Harmonia',
    sentinela: 'Sentinela', alcateia: 'Alcateia', encadear: 'Encadear',
  };
  function normalizeMarcoName(raw) {
    if (!raw) return '';
    if (typeof raw === 'object') {
      raw = raw.trait || raw.name || raw.id || raw.key || '';
    }
    const s = String(raw || '').trim();
    if (!s) return '';
    const low = s.toLowerCase();
    return MARCO_NAME_MAP[low] || (s.charAt(0).toUpperCase() + s.slice(1));
  }
  function getItemRefine(it) { return Math.max(0, Math.round(num(it && (it.refine !== undefined ? it.refine : it.ref), 0))); }
  function getItemAwakening(it) {
    if (!it || typeof it !== 'object') return 0;
    const cands = [it.awaken, it.awakening, it.stars, it.star, it.despertar, it.awk];
    for (let i = 0; i < cands.length; i++) {
      const v = cands[i];
      if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) {
        return Math.max(0, Math.min(10, Math.round(Number(v))));
      }
    }
    return 0;
  }
  function getItemMarcos(it) {
    if (!it || typeof it !== 'object') return [];
    const src = it.awakenTraits !== undefined ? it.awakenTraits : (it.marcos !== undefined ? it.marcos : it.milestones);
    if (!src) return [];
    if (Array.isArray(src)) {
      return src.map((x) => normalizeMarcoName(x));
    }
    if (isPlainObject(src)) {
      return [3, 6, 9].map((tier) => normalizeMarcoName(src[tier] !== undefined ? src[tier] : src[String(tier)]));
    }
    return [];
  }
  function getItemUid(it) { return it && typeof it === 'object' ? String(it.uid || it.id || '') : (it !== null && it !== undefined ? String(it) : ''); }
  function getItemDefId(it) { return it && typeof it === 'object' ? String(it.aegis || it.defId || it.itemId || it.name || '').trim() : String(it || '').trim(); }
  function lookupCatalogItem(it) {
    const cat = STATE.normalizedCatalog;
    const byId = cat && cat.items && cat.items.byId ? cat.items.byId : null;
    if (!byId || !it || typeof it !== 'object') return null;
    const keys = [it.aegis, it.defId, it.id];
    for (let i = 0; i < keys.length; i++) {
      if (!keys[i]) continue;
      const hit = byId[String(keys[i]).trim().toLowerCase()];
      if (hit && typeof hit === 'object') return hit;
    }
    return null;
  }
  const EXACT_ITEM_PT_MAP = {
    'boxer glove': 'Luva de Boxeador',
    'guard': 'Broquel',
    'buckler': 'Broquel',
    'ribbon': 'Laço',
    'beach sandals': 'Sandálias de Praia',
    'ultralight magic shield': 'Escudo Mágico Ultraleve',
    'green surgical gown': 'Bata Cirúrgica Verde',
    'knife': 'Faca',
    'ring': 'Anel',
    'gloves': 'Luvas',
    'glove': 'Luva',
    'shoes': 'Sapatos',
    'boots': 'Botas',
    'sandals': 'Sandálias',
    'hood': 'Capuz',
    'muffler': 'Cachecol',
    'mantle': 'Manto',
    'silk robe': 'Manto de Seda',
    'coat': 'Casaco',
    'vellum claymore': 'Montante Vellum',
    'vellum glaive': 'Glaive Vellum',
    'forbidden grimoire': 'Grimório Proibido',
    'forbidden grimoire ii': 'Grimório Proibido II',
    'iron shield': 'Escudo de Ferro',
    'steel shield': 'Escudo de Aço',
    'valkyrie shield': 'Escudo das Valquírias',
    'orleans server': 'Travessa de Orleans',
    'stone buckler': 'Broquel de Pedra',
    'thorny buckler': 'Broquel Espinhoso',
    'cross shield': 'Escudo Cruzado',
    'clip': 'Presilha',
    'rosary': 'Rosário',
    'brooch': 'Broche',
    'earring': 'Brinco',
    'necklace': 'Colar',
    'belt': 'Cinto',
    'cap': 'Gorro',
    'helm': 'Elmo',
    'crown': 'Coroa',
    'tiara': 'Tiara',
  };

  const RO_WORD_PT_MAP = {
    shield: 'Escudo', sword: 'Espada', spear: 'Lança', bow: 'Arco', staff: 'Cajado',
    rod: 'Bastão', axe: 'Machado', mace: 'Maça', dagger: 'Adaga', helmet: 'Elmo',
    helm: 'Elmo', hat: 'Chapéu', crown: 'Coroa', armor: 'Armadura', robe: 'Manto',
    cloak: 'Capa', cape: 'Capa', glove: 'Luva', gloves: 'Luvas', ring: 'Anel',
    boots: 'Botas', shoes: 'Sapatos', sandals: 'Sandálias', book: 'Livro',
    mask: 'Máscara', earring: 'Brinco', brooch: 'Broche', belt: 'Cinto',
    pendant: 'Pingente', necklace: 'Colar', bracelet: 'Bracelete', magic: 'Mágico',
    dark: 'Sombrio', holy: 'Sagrado', shadow: 'Sombra', fire: 'Fogo', water: 'Água',
    wind: 'Vento', earth: 'Terra', golden: 'Dourado', silver: 'Prata', steel: 'Aço',
    iron: 'Ferro', ancient: 'Ancestral', imperial: 'Imperial', royal: 'Real',
    cursed: 'Amaldiçoado', blessed: 'Abençoado', forbidden: 'Proibido',
    grimoire: 'Grimório', scorpion: 'Escorpião',
  };

  function looksPortugueseName(nm) {
    const s = String(nm || '');
    if (/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(s)) return true;
    return /\b(Cota|Escudo|Espada|Lança|Anel|Botas|Capa|Chapéu|Tiara|Coroa|Carta|Égide|Broquel|Bíblia|Escrituras|Grimório|Cajado|Arco|Machado|Luva|Manto|Armadura|Máscara|Ídolo|Alabarda|Montante|Terror|Punho|Lira|Açoite|Bolsa|Sandálias|Adaga|Maça|Bastão|Sapatos|Capuz|Cachecol|Casaco|Presilha|Rosário|Broche|Brinco|Colar|Cinto|Elmo|Gorro)\b/i.test(s);
  }

  function localizeItemName(rawName, aegis, catHit) {
    const baseName = String(rawName || (catHit && catHit.name) || aegis || '').trim();
    if (!baseName) return '?';
    if (getLang() === 'en') {
      return String((catHit && catHit.nameEn) || baseName).trim();
    }
    if (looksPortugueseName(baseName)) return baseName;
    const low = baseName.toLowerCase();
    if (EXACT_ITEM_PT_MAP[low]) return EXACT_ITEM_PT_MAP[low];
    const cardMatch = baseName.match(/^(.+?)\s+Card$/i);
    if (cardMatch) {
      const inner = cardMatch[1].trim();
      const innerPt = RO_WORD_PT_MAP[inner.toLowerCase()] || inner;
      return `Carta ${innerPt}`;
    }
    return baseName.split(/\s+/).map((tok) => {
      const tr = RO_WORD_PT_MAP[tok.toLowerCase()];
      return tr || tok;
    }).join(' ');
  }

  function formatItemLabel(it, opts) {
    if (!it) return L('(vazio)', '(empty)');
    const rf = getItemRefine(it);
    const catHit = lookupCatalogItem(it);
    const rawNm = String((catHit && catHit.name) || it.name || it.aegis || it.defId || it.uid || '?');
    const nm = localizeItemName(rawNm, getItemDefId(it), catHit);
    const star = (opts && opts.showStars) ? getItemAwakening(it) : 0;
    const base = rf > 0 ? `+${rf} ${nm}` : nm;
    return star > 0 ? `${base} ★${star}` : base;
  }

  function extractActiveBazarUidSet(save, esmMod) {
    const out = new Set();
    const scanList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const entry = arr[i];
        if (!entry) continue;
        if (typeof entry === 'string' || typeof entry === 'number') { out.add(String(entry)); continue; }
        const st = String(entry.status || entry.state || 'active').toLowerCase();
        if (st === 'sold' || st === 'cancelled' || st === 'canceled' || st === 'expired') continue;
        const uid = String(entry.itemUid || entry.uid || (entry.item && entry.item.uid) || '');
        if (uid) out.add(uid);
      }
    };
    if (isPlainObject(save)) {
      scanList(save.bazarListings);
      scanList(save.marketListings);
      scanList(save.bazar && save.bazar.listings);
      scanList(save.account && save.account.bazarListings);
    }
    if (esmMod && isPlainObject(esmMod)) {
      scanList(esmMod.bazarListings);
      if (typeof esmMod.getBazarListings === 'function') { try { scanList(esmMod.getBazarListings()); } catch (_) { /* ignore */ } }
    }
    return out;
  }

  function isItemListedInBazar(item, bazarSet) {
    if (!item || typeof item !== 'object') return false;
    if (item.bazarListed === true || item.listed === true || item.onMarket === true) return true;
    const uid = getItemUid(item);
    return !!(uid && bazarSet && bazarSet.has(uid));
  }

  function getSaveMatFavSet(save) {
    const set = new Set();
    const list = save && Array.isArray(save.matFav) ? save.matFav : [];
    for (let i = 0; i < list.length; i++) { if (list[i]) set.add(String(list[i]).toLowerCase()); }
    return set;
  }

  function classifyItemSafety(item, minRefineOpt, bazarSetOpt) {
    if (!item || typeof item !== 'object') return { eligible: false, vetoReason: 'invalid' };
    const bazar = bazarSetOpt || STATE.activeBazarUidSet;
    if (isItemListedInBazar(item, bazar)) return { eligible: false, vetoReason: 'bazarListed' };
    const matFavSet = getSaveMatFavSet(STATE.save);
    const aegisLow = getItemDefId(item).toLowerCase();
    if (item.matFav === true || item.favorite === true || (aegisLow && matFavSet.has(aegisLow))) {
      return { eligible: false, vetoReason: 'matFav' };
    }
    if (item.identified === false) return { eligible: false, vetoReason: 'unidentified' };
    const minRef = minRefineOpt === Infinity
      ? Infinity
      : (minRefineOpt !== undefined ? num(minRefineOpt, getMinRefineProtect()) : getMinRefineProtect());
    if (Number.isFinite(minRef) && getItemRefine(item) >= minRef) return { eligible: false, vetoReason: 'minRefineProtect' };
    return { eligible: true, vetoReason: '' };
  }

  function classifyEquipSwapSafety(item, bazarSetOpt) {
    return classifyItemSafety(item, Infinity, bazarSetOpt);
  }

  function inferItemSlotAndKind(item) {
    if (!item || typeof item !== 'object') return { category: 'material', slot: '' };
    const rawKind = String(item.kind || item.type || '').toLowerCase();
    const defId = getItemDefId(item);
    if (rawKind === 'gema' || rawKind === 'gem' || /^gem_|_gem$/i.test(defId)) return { category: 'gem', slot: '' };
    if (rawKind === 'card' || rawKind === 'carta' || /_Card$|^Card_|_Card_/i.test(defId)) return { category: 'card', slot: normalizeSlotKey(item.slot || item.loc || '') };
    if (/(etc|usable|healing|consum|ammo|cash|petarmor|material)/.test(rawKind)) return { category: 'material', slot: '' };
    const direct = normalizeSlotKey(item.slot || item.equipSlot || item.loc || rawKind);
    if (direct) return { category: 'equip', slot: direct };
    const cat = STATE.normalizedCatalog;
    const hit = cat && cat.items && cat.items.byId ? cat.items.byId[defId.toLowerCase()] : null;
    if (hit && hit.slot) return { category: hit.kind || 'equip', slot: hit.slot, fromCatalog: true };
    if (/shield|buckler|guard|aegis/i.test(defId)) return { category: 'equip', slot: 'leftHand' };
    if (/sword|spear|bow|staff|rod|mace|axe|dagger|katar|huuma|humma|caneleira|book|rifle|revolver|shotgun|gatling|knuckle|whip|guitar|lute/i.test(defId)) return { category: 'equip', slot: 'rightHand' };
    if (/robe|armor|mail|coat|plate|suit|jacket/i.test(defId)) return { category: 'equip', slot: 'armor' };
    if (/cloak|cape|mantle|manteau|muffler|wings|scarf/i.test(defId)) return { category: 'equip', slot: 'garment' };
    if (/boot|shoe|sandal|greave/i.test(defId)) return { category: 'equip', slot: 'shoes' };
    if (/helm|hat|cap|crown|tiara|beret|circlet/i.test(defId)) return { category: 'equip', slot: 'headTop' };
    if (/ring|clip|earring|brooch|glove|rosary|belt|pendant|necklace|bracelet/i.test(defId)) return { category: 'equip', slot: 'acc1' };
    return { category: 'equip', slot: '' };
  }

  function resolveCardCanonicalSlot(cardObj) {
    if (!cardObj || typeof cardObj !== 'object') return '';
    const mapRaw = (raw) => {
      const s = String(raw || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (!s) return '';
      if (s === 'arma' || s === 'weapon' || s === 'righthand' || s === 'right_hand' || s === 'both_hand') return 'rightHand';
      if (s === 'escudo' || s === 'shield' || s === 'lefthand' || s === 'left_hand') return 'leftHand';
      if (s === 'armadura' || s === 'armor') return 'armor';
      if (s === 'capa' || s === 'garment' || s === 'manteau') return 'garment';
      if (s === 'calcado' || s === 'shoes' || s === 'boots') return 'shoes';
      if (s === 'chapeu' || s === 'head' || s === 'headtop' || s === 'head_top' || s === 'headmid' || s === 'head_mid' || s === 'headlow' || s === 'head_low') return 'headTop';
      if (s === 'acess' || s === 'acessorio' || s === 'acc' || s === 'acc1' || s === 'acc2' || s === 'both_accessory' || s === 'accessory') return 'acc';
      return normalizeSlotKey(raw) || '';
    };
    const direct = mapRaw(cardObj.slot || cardObj.loc || cardObj.fromSlotKey || '');
    if (direct) return direct;
    const aegis = getItemDefId(cardObj);
    const idLow = aegis.toLowerCase();
    if (aegis && typeof STATE.gamedataItemDefFn === 'function') {
      try {
        const def = STATE.gamedataItemDefFn(aegis);
        if (isPlainObject(def)) {
          const fromDef = mapRaw(def.slot || def.loc || '');
          if (fromDef) return fromDef;
        }
      } catch (_) { /* ignore */ }
    }
    const cat = STATE.normalizedCatalog;
    const hit = cat && cat.cards && cat.cards.byId ? cat.cards.byId[idLow] : null;
    if (hit) {
      const fromCat = mapRaw(hit.slotGroup || hit.slot || hit.loc || '');
      if (fromCat) return fromCat;
    }
    if (aegis) {
      const baseAegis = aegis.replace(/_Selada$/i, '');
      if (FALLBACK_CARD_SLOTS[baseAegis]) return FALLBACK_CARD_SLOTS[baseAegis];
      const fbKey = Object.keys(FALLBACK_CARD_SLOTS).find((k) => k.toLowerCase() === baseAegis.toLowerCase());
      if (fbKey) return FALLBACK_CARD_SLOTS[fbKey];
    }
    return '';
  }

  function isCardCompatibleWithSlot(cardObj, slotKey) {
    if (!cardObj || !slotKey) return false;
    const slot = normalizeSlotKey(slotKey);
    if (!slot) return false;
    const cardSlot = resolveCardCanonicalSlot(cardObj);
    if (!cardSlot) return false; // fail closed: never slot unknown-slot card into wrong gear
    if (cardSlot === 'acc' || cardSlot === 'acc1' || cardSlot === 'acc2') return slot === 'acc1' || slot === 'acc2';
    if (cardSlot === 'headTop' || cardSlot === 'headMid' || cardSlot === 'headLow') return slot === 'headTop' || slot === 'headMid' || slot === 'headLow';
    return cardSlot === slot;
  }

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
    if (!item || typeof item !== 'object') return { aegis: '', subType: '', loc: '', locLow: '', reqLv: 0, onlyClass: '', onlyLine: '', effects: null, refineFx: null, rarity: '', catalogStats: null, catalogName: '', jobs: null };
    const aegisRaw = String(item.aegis || item.defId || '').trim();
    let subType = String(item.subType || item.sub || item.weaponType || '').trim().toLowerCase();
    let loc = String(item.loc || '').trim();
    let reqLv = Math.max(0, Math.round(num(item.reqLv, 0)));
    let onlyClass = String(item.onlyClass || '').trim();
    let onlyLine = String(item.onlyLine || '').trim();
    let effects = isPlainObject(item.effects) ? item.effects : null;
    let refineFx = isPlainObject(item.refineFx) ? item.refineFx : null;
    let rarity = String(item.rarity || '').trim().toLowerCase();
    let catalogStats = null;
    let catalogName = '';
    const rawJobs = item.jobs || item.allowedJobs || item.classReq;
    const jobs = Array.isArray(rawJobs) ? rawJobs.map((j) => String(j || '').trim().toLowerCase()).filter(Boolean) : null;
    const cat = STATE.normalizedCatalog;
    const byId = cat && cat.items && cat.items.byId ? cat.items.byId : null;
    if (byId) {
      const keys = [item.aegis, item.defId, item.id, item.name];
      for (let i = 0; i < keys.length; i++) {
        if (!keys[i]) continue;
        const hit = byId[String(keys[i]).trim().toLowerCase()];
        if (hit && typeof hit === 'object') {
          if (!subType && hit.subType) subType = String(hit.subType).trim().toLowerCase();
          if (!loc && hit.loc) loc = String(hit.loc).trim();
          if (reqLv === 0 && num(hit.reqLv, 0) > 0) reqLv = Math.round(num(hit.reqLv, 0));
          if (!onlyClass && hit.onlyClass) onlyClass = String(hit.onlyClass).trim();
          if (!onlyLine && hit.onlyLine) onlyLine = String(hit.onlyLine).trim();
          if (!effects && isPlainObject(hit.effects)) effects = hit.effects;
          if (!refineFx && isPlainObject(hit.refineFx)) refineFx = hit.refineFx;
          if (!rarity && hit.rarity) rarity = String(hit.rarity).trim().toLowerCase();
          if (!catalogStats && isPlainObject(hit.stats)) catalogStats = hit.stats;
          if (!catalogName && hit.name) catalogName = String(hit.name).trim();
          break;
        }
      }
    }
    if (!effects && aegisRaw) {
      if (typeof STATE.gamedataCardFn === 'function') {
        try {
          const liveFx = flattenCardEffectObj(STATE.gamedataCardFn(aegisRaw));
          if (liveFx) effects = liveFx;
        } catch (_) { /* ignore */ }
      }
      if (!effects) {
        const fbDirect = FALLBACK_NONCURATED_ITEM_FX[aegisRaw];
        if (fbDirect) effects = fbDirect;
        else {
          const fbKey = Object.keys(FALLBACK_NONCURATED_ITEM_FX).find((k) => k.toLowerCase() === aegisRaw.toLowerCase());
          if (fbKey) effects = FALLBACK_NONCURATED_ITEM_FX[fbKey];
        }
      }
    }
    if (!subType) {
      const inf = inferWeaponSubTypeFromText(`${item.aegis || ''} ${item.defId || ''} ${item.name || ''}`);
      if (inf.subType) subType = inf.subType;
      if (!loc && inf.loc) loc = inf.loc;
    }
    return { aegis: aegisRaw, subType, loc, locLow: loc.toLowerCase(), reqLv, onlyClass, onlyLine, effects, refineFx, rarity, catalogStats, catalogName, jobs };
  }

  function resolveItemRefineFx(meta, refine) {
    const rfx = meta && isPlainObject(meta.refineFx) ? meta.refineFx : null;
    const rf = num(refine, 0);
    if (!rfx) {
      if (meta && meta.aegis && rf > 0 && typeof STATE.gamedataRefineFn === 'function') {
        try {
          const liveRfx = flattenCardEffectObj(STATE.gamedataRefineFn(meta.aegis, rf));
          if (liveRfx) return liveRfx;
        } catch (_) { /* ignore */ }
      }
      return null;
    }
    if (rf >= 20 && isPlainObject(rfx[20])) return rfx[20];
    if (rf >= 15 && isPlainObject(rfx[15])) return rfx[15];
    if (rf >= 10 && isPlainObject(rfx[10])) return rfx[10];
    if (rf >= 5 && isPlainObject(rfx[5])) return rfx[5];
    return null;
  }

  function getHeroBaseLine(hero) {
    if (!hero || typeof hero !== 'object') return '';
    if (hero.line) return String(hero.line).trim();
    const ck = String(hero.classKey || hero.c || '').trim();
    if (ck.indexOf('|') > 0) return ck.split('|')[0].trim();
    const clsId = matchHeroClassId(hero);
    const cls = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
    return cls ? cls.builderKey.split('|')[0] : '';
  }

  function matchesOnlyClass(onlyClassStr, hero) {
    const req = String(onlyClassStr || '').trim().toLowerCase();
    if (!req) return true;
    const clsId = matchHeroClassId(hero);
    const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
    const tokens = [
      clsId,
      String((hero && hero.job) || ''),
      String((hero && hero.class) || ''),
      clsObj ? clsObj.name : '',
      clsObj ? clsObj.pt : '',
      clsObj ? clsObj.en : '',
    ].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
    if (tokens.some((t) => t === req)) return true;
    if (req === 'minstrel' || req === 'wanderer') return clsId === 'minstrel_wanderer';
    if (req === 'genetic' || req === 'geneticist') return clsId === 'geneticist';
    if (req === 'kagerou/oboro' || req === 'kagerou' || req === 'oboro') return clsId === 'kagerou_oboro';
    return clsObj ? clsObj.aliases.some((a) => a === req) : false;
  }

  function matchHeroClassId(hero) {
    if (!hero || typeof hero !== 'object') return '';
    const ck = String(hero.classKey || hero.c || '').trim().toLowerCase();
    if (ck) {
      const byKey = RAGNAIDLE_CLASSES.find((c) => c.builderKey.toLowerCase() === ck);
      if (byKey) return byKey.id;
      const parts = ck.split('|');
      if (parts.length >= 2) {
        const prefix = `${parts[0]}|${parts[1]}|`;
        const byPrefix = RAGNAIDLE_CLASSES.find((c) => c.builderKey.toLowerCase().startsWith(prefix));
        if (byPrefix) return byPrefix.id;
      }
    }
    const raw = String(hero.job || hero.class || hero.className || '').trim().toLowerCase();
    if (raw) {
      const exact = RAGNAIDLE_CLASSES.find((c) => c.id === raw || c.aliases.some((a) => raw.indexOf(a) >= 0));
      if (exact) return exact.id;
    }
    return '';
  }

  function getHeroId(h, idx) { return String((h && (h.id || h.heroId || h.uid)) || `hero_${idx}`); }
  function getHeroName(h, idx) { return String((h && (h.name || h.job || h.class)) || `Hero #${idx + 1}`); }
  function getHeroRole(hero) {
    const raw = String((hero && hero.role) || '').trim().toLowerCase();
    if (VALID_ROLES.indexOf(raw) >= 0) return raw;
    const cid = matchHeroClassId(hero);
    const cls = cid ? RAGNAIDLE_CLASSES.find((c) => c.id === cid) : null;
    return cls ? cls.defaultRole : 'dps';
  }
  function getHeroDistributedStats(hero) {
    const s = hero && Array.isArray(hero.s) && hero.s.length >= 6 ? hero.s : null;
    const st = hero && isPlainObject(hero.stats) ? hero.stats : {};
    return {
      str: Math.max(1, Math.round(num(s ? s[0] : st.str, 1))),
      agi: Math.max(1, Math.round(num(s ? s[1] : st.agi, 1))),
      vit: Math.max(1, Math.round(num(s ? s[2] : st.vit, 1))),
      int: Math.max(1, Math.round(num(s ? s[3] : st.int, 1))),
      dex: Math.max(1, Math.round(num(s ? s[4] : st.dex, 1))),
      luk: Math.max(1, Math.round(num(s ? s[5] : st.luk, 1))),
    };
  }
  function isHeroMagicOriented(hero) {
    const cid = matchHeroClassId(hero);
    if (cid === 'warlock' || cid === 'sorcerer' || cid === 'arch_bishop' || cid === 'soul_reaper') return true;
    const d = getHeroDistributedStats(hero);
    return d.int > d.str + 25 && d.int > d.dex + 25;
  }

  function flushInventoryIndexSync(save) {
    const map = new Map();
    const inv = save && Array.isArray(save.inventory) ? save.inventory : [];
    for (let i = 0; i < inv.length; i++) {
      const it = inv[i];
      if (!it || typeof it !== 'object') continue;
      const uid = getItemUid(it);
      if (!uid) continue;
      const inf = inferItemSlotAndKind(it);
      map.set(uid, { uid, item: it, refine: getItemRefine(it), identified: it.identified !== false, slot: inf.slot, category: inf.category });
    }
    STATE.invIndexMap = map;
    return map;
  }

  function resolveEquipEntry(hero, canonicalSlot, invMap) {
    const eq = hero && isPlainObject(hero.equip) ? hero.equip : {};
    const keys = Object.keys(eq);
    let nativeKey = canonicalSlot;
    let raw = eq[canonicalSlot];
    if (raw === undefined) {
      for (let i = 0; i < keys.length; i++) {
        if (normalizeSlotKey(keys[i]) === canonicalSlot) { nativeKey = keys[i]; raw = eq[keys[i]]; break; }
      }
    }
    if (!raw) return { nativeKey, uid: '', item: null };
    if (typeof raw === 'object') return { nativeKey, uid: getItemUid(raw), item: raw };
    const uid = String(raw);
    const meta = invMap && invMap.get(uid);
    return { nativeKey, uid, item: meta ? meta.item : null };
  }

  function canHeroEquipItem(hero, item, canonicalSlot, invMap) {
    if (!hero || !item || typeof item !== 'object') return { ok: false, reason: 'missing_hero_or_item' };
    const slot = normalizeSlotKey(canonicalSlot) || String(canonicalSlot || '');
    const meta = resolveItemWeaponMeta(item);
    // Official M6 order across ALL 10 slots: onlyClass -> onlyLine -> reqLv -> jobs -> weapon subType / 2H shield check
    if (meta.onlyClass && !matchesOnlyClass(meta.onlyClass, hero)) {
      return { ok: false, reason: 'only_class_mismatch' };
    }
    if (meta.onlyLine) {
      const heroLine = getHeroBaseLine(hero);
      if (heroLine && heroLine.toLowerCase() !== meta.onlyLine.toLowerCase()) {
        return { ok: false, reason: 'only_line_mismatch' };
      }
    }
    const heroLv = Math.round(num(hero.baseLevel || hero.level || hero.lv, 0));
    if (meta.reqLv > 0 && heroLv > 0 && heroLv < meta.reqLv) return { ok: false, reason: 'req_level_too_high' };
    const clsId = matchHeroClassId(hero);
    if (meta.jobs && meta.jobs.length > 0) {
      const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
      const heroTokens = [clsId, String(hero.job || ''), String(hero.class || ''), clsObj ? clsObj.pt : '', clsObj ? clsObj.en : '']
        .map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      if (!meta.jobs.some((req) => heroTokens.some((tok) => tok === req || tok.indexOf(req) >= 0 || req.indexOf(tok) >= 0))) {
        return { ok: false, reason: 'job_restricted' };
      }
    }
    if (slot === 'rightHand') {
      if (meta.subType && NON_EQUIP_WEAPON_SUBTYPES.has(meta.subType)) return { ok: false, reason: 'ammo_not_weapon' };
      if (clsId && CLASS_ALLOWED_WEAPON_SUBTYPES[clsId] && meta.subType) {
        if (CLASS_ALLOWED_WEAPON_SUBTYPES[clsId].indexOf(meta.subType) < 0) {
          return { ok: false, reason: 'class_weapon_incompatible' };
        }
      }
      const isTwoHand = meta.locLow === 'both_hand' || TWO_HANDED_WEAPON_SUBTYPES.has(meta.subType);
      if (isTwoHand) {
        const curOff = invMap ? resolveEquipEntry(hero, 'leftHand', invMap).item : null;
        if (curOff || clsId === 'royal_guard') return { ok: false, reason: 'two_hand_conflicts_shield' };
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

  // ------------------------------------------------ Native ESM Store & Anti-Loss Snapshot
  function discoverGameEsmUrl() {
    const re = /\/assets\/jogo-[^/?#\s"']+\.js/i;
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.getEntriesByType === 'function') {
        const entries = performance.getEntriesByType('resource') || [];
        for (let i = 0; i < entries.length; i++) {
          const n = entries[i] && entries[i].name ? String(entries[i].name) : '';
          if (re.test(n)) return new URL(n, GAME_ORIGIN).href;
        }
      }
    } catch (_) { /* ignore */ }
    try {
      const scripts = document.scripts || [];
      for (let i = 0; i < scripts.length; i++) {
        const s = scripts[i] && scripts[i].src ? String(scripts[i].src) : '';
        if (re.test(s)) return new URL(s, GAME_ORIGIN).href;
      }
    } catch (_) { /* ignore */ }
    try {
      const els = document.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href]');
      for (let i = 0; i < els.length; i++) {
        const raw = els[i].getAttribute('src') || els[i].getAttribute('href') || '';
        if (re.test(raw)) return new URL(raw, GAME_ORIGIN).href;
      }
    } catch (_) { /* ignore */ }
    return '';
  }

  async function loadGamedataCardResolverAsync(loaderFn) {
    if (typeof STATE.gamedataCardFn === 'function' && typeof STATE.gamedataRefineFn === 'function') return true;
    const urls = [];
    const pushUrl = (raw) => {
      if (!raw) return;
      try {
        if (/\/assets\/gamedata-[^/?#\s"']+\.js/i.test(raw)) {
          const full = new URL(raw, GAME_ORIGIN).href;
          if (urls.indexOf(full) < 0) urls.push(full);
        }
      } catch (_) { /* ignore */ }
    };
    try {
      if (typeof performance !== 'undefined' && performance && typeof performance.getEntriesByType === 'function') {
        const entries = performance.getEntriesByType('resource') || [];
        for (let i = 0; i < entries.length; i++) {
          pushUrl(entries[i] && entries[i].name ? String(entries[i].name) : '');
        }
      }
    } catch (_) { /* ignore */ }
    try {
      if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('script[src], link[rel="modulepreload"][href]').forEach((el) => {
          pushUrl(el.getAttribute('src') || el.getAttribute('href') || '');
        });
      }
    } catch (_) { /* ignore */ }
    const combatKeys = new Set([
      'atk', 'matk', 'atkpct', 'matkpct', 'def', 'mdef', 'hp', 'hppct', 'crit', 'critdmg',
      'bossdmg', 'dmgred', 'buffpotency', 'race', 'size', 'elem', 'vsele', 'str', 'agi', 'vit', 'int',
      'dex', 'luk', 'aspd', 'aspdpct', 'cdr', 'defpierce', 'mdefpierce', 'shortatk', 'longatk',
      'dotdmg', 'summondmg', 'combodmg', 'flee', 'hit', 'maxsp', 'maxsppct', 'reflect', 'magicdmg',
    ]);
    const isRealCardFx = (r) => {
      if (!isPlainObject(r)) return false;
      // Reject potion-shop object ({ hp: { condensed... }, sp: { strawberry... }, lupa: 200 })
      if (r.lupa !== undefined && isPlainObject(r.hp) && isPlainObject(r.sp)) return false;
      const ks = Object.keys(r);
      return ks.some((k) => combatKeys.has(k.toLowerCase()));
    };
    for (let u = 0; u < urls.length; u++) {
      try {
        const mod = typeof loaderFn === 'function' ? await loaderFn(urls[u]) : await import(urls[u]);
        if (!mod || typeof mod !== 'object') continue;
        const vals = Object.values(mod);
        if (typeof STATE.gamedataCardFn !== 'function') {
          for (let i = 0; i < vals.length; i++) {
            const fn = vals[i];
            if (typeof fn !== 'function') continue;
            try {
              const r1 = fn('Hydra_Card');
              const r2 = fn('Poring_Card');
              if (isRealCardFx(r1) && isRealCardFx(r2) && JSON.stringify(r1) !== JSON.stringify(r2)) {
                STATE.gamedataCardFn = fn;
                break;
              }
            } catch (_) { /* ignore */ }
          }
        }
        if (typeof STATE.gamedataRefineFn !== 'function') {
          for (let i = 0; i < vals.length; i++) {
            const fn = vals[i];
            if (typeof fn !== 'function' || fn === STATE.gamedataCardFn) continue;
            try {
              const rr = fn('Coronet_Virtude', 20);
              if (isRealCardFx(rr) && (rr.buffPotency !== undefined || rr.buffpotency !== undefined)) {
                STATE.gamedataRefineFn = fn;
                break;
              }
            } catch (_) { /* ignore */ }
          }
        }
        if (typeof STATE.gamedataItemDefFn !== 'function') {
          for (let i = 0; i < vals.length; i++) {
            const fn = vals[i];
            if (typeof fn !== 'function' || fn === STATE.gamedataCardFn || fn === STATE.gamedataRefineFn) continue;
            try {
              const d1 = fn('Poring_Card');
              const d2 = fn('Hydra_Card');
              if (isPlainObject(d1) && isPlainObject(d2) && (d1.loc || d1.slot) && (d2.loc || d2.slot) && (d1.loc || d1.slot) !== (d2.loc || d2.slot)) {
                STATE.gamedataItemDefFn = fn;
                break;
              }
            } catch (_) { /* ignore */ }
          }
        }
        if (typeof STATE.gamedataCardFn === 'function') return true;
      } catch (_) { /* ignore */ }
    }
    return typeof STATE.gamedataCardFn === 'function';
  }

  async function loadGameEsmModuleAsync(loaderFn) {
    if (STATE.gameModuleCache) {
      if (!STATE.gamedataCardFn) { try { await loadGamedataCardResolverAsync(loaderFn); } catch (_) { /* ignore */ } }
      return { ok: true, url: STATE.gameModuleCache._url || '', module: STATE.gameModuleCache };
    }
    const url = discoverGameEsmUrl();
    if (!url && typeof loaderFn !== 'function') return { ok: false, reason: 'esm_url_not_found' };
    try {
      const mod = typeof loaderFn === 'function' ? await loaderFn(url) : await import(url);
      if (!mod || typeof mod !== 'object') return { ok: false, reason: 'esm_import_failed' };
      STATE.gameModuleCache = Object.assign({ _url: url }, mod);
      try { await loadGamedataCardResolverAsync(loaderFn); } catch (_) { /* ignore */ }
      evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
      return { ok: true, url, module: STATE.gameModuleCache };
    } catch (_) {
      return { ok: false, reason: 'esm_import_failed' };
    }
  }

  function detectActiveCombatOrInstanceLock(save) {
    const s = save || STATE.save || {};
    if (s.towerRunning === true || (s.tower && s.tower.running === true) || (s.torre && s.torre.active === true)) return { locked: true, reasonCode: 'tower_active' };
    if (s.covilRunning === true || (s.covil && s.covil.running === true) || (s.lair && s.lair.active === true)) return { locked: true, reasonCode: 'covil_active' };
    if (s.wbRunning === true || s.wbActive === true || (s.worldBoss && s.worldBoss.running === true) || (s.wb && s.wb.active === true)) return { locked: true, reasonCode: 'wb_active' };
    return { locked: false, reasonCode: '' };
  }

  function resolveNativeGameStore(esmMod) {
    const mod = esmMod || STATE.gameModuleCache;
    if (!mod || typeof mod !== 'object') return null;
    const keys = Object.keys(mod);
    let fallbackStore = null;
    for (let i = 0; i < keys.length; i++) {
      const v = mod[keys[i]];
      if (!v || (typeof v !== 'function' && typeof v !== 'object') || typeof v.getState !== 'function') continue;
      if (!fallbackStore) fallbackStore = v;
      try {
        const st = v.getState();
        if (st && typeof st.equipItem === 'function') return v;
      } catch (_) { /* ignore */ }
    }
    return fallbackStore;
  }

  function resolveExactGameRpc(esmMod, rpcName) {
    const mod = esmMod || STATE.gameModuleCache;
    if (!mod || typeof mod !== 'object' || !PERMITIDAS_SET.has(rpcName)) return null;
    if (typeof mod[rpcName] === 'function') return mod[rpcName];
    if (mod.actions && typeof mod.actions[rpcName] === 'function') return mod.actions[rpcName];
    const store = resolveNativeGameStore(mod);
    if (store && typeof store.getState === 'function') {
      try {
        const st = store.getState();
        if (st && typeof st[rpcName] === 'function') return st[rpcName].bind(st);
      } catch (_) { /* ignore */ }
    }
    // Safe minified rpcExato lookup: function source < 220 chars calling EXACTLY one snake_case RPC string.
    const vals = Object.values(mod);
    const expectedQuoted = `"${rpcName}"`;
    for (let i = 0; i < vals.length; i++) {
      const fn = vals[i];
      if (typeof fn !== 'function') continue;
      try {
        const src = String(fn);
        if (src.length >= 220) continue;
        const calls = src.match(/"[a-z][a-z0-9_]*_[a-z0-9_]+"/g) || [];
        if (calls.length === 1 && calls[0] === expectedQuoted) return fn;
      } catch (_) { /* ignore */ }
    }
    return null;
  }

  function callGameAllowedAction(actionName, payload) {
    if (!PERMITIDAS_SET.has(actionName)) return { executed: false, reason: 'action_not_allowed' };
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) return { executed: false, reason: 'combat_locked', lockReason: lock.reasonCode };
    const fn = resolveExactGameRpc(STATE.gameModuleCache, actionName);
    if (typeof fn !== 'function') return { executed: false, reason: 'esm_action_unavailable' };
    try {
      const result = fn(payload);
      return { ok: true, executed: true, reason: 'ok', result };
    } catch (_) {
      return { ok: false, executed: false, reason: 'esm_action_threw' };
    }
  }

  function captureAccountInventorySnapshot(account) {
    const items = new Set();
    const cards = Object.create(null);
    let gems = 0;
    const seen = new Set();
    const visit = (x) => {
      if (!x || typeof x !== 'object') return;
      const uid = getItemUid(x);
      if (uid && seen.has(uid)) return;
      if (uid) seen.add(uid);
      gems += Array.isArray(x.gems) ? x.gems.length : (Array.isArray(x.gemas) ? x.gemas.length : 0);
      const inf = inferItemSlotAndKind(x);
      if (inf.category === 'gem') { gems++; return; }
      if (inf.category === 'card') {
        const ck = getItemDefId(x);
        if (ck) cards[ck] = (cards[ck] || 0) + 1;
        return;
      }
      if (uid) items.add(uid);
      const sockCards = Array.isArray(x.cards) ? x.cards : [];
      for (let ci = 0; ci < sockCards.length; ci++) {
        const cd = sockCards[ci];
        if (!cd) continue;
        const ck = typeof cd === 'string' ? cd : getItemDefId(cd);
        if (ck) cards[ck] = (cards[ck] || 0) + 1;
      }
    };
    const inv = account && Array.isArray(account.inventory) ? account.inventory : [];
    for (let i = 0; i < inv.length; i++) visit(inv[i]);
    const heroes = account && Array.isArray(account.heroes) ? account.heroes : [];
    for (let h = 0; h < heroes.length; h++) {
      const eq = heroes[h] && isPlainObject(heroes[h].equip) ? heroes[h].equip : {};
      Object.keys(eq).forEach((sk) => visit(eq[sk]));
    }
    return { items, cards, gems };
  }

  function verifyAccountInventorySnapshot(beforeSnap, afterSnap) {
    if (!beforeSnap || !afterSnap) return { ok: true, missingItems: [], missingItemUids: [], cardDiffs: [], gemDelta: 0, gemTotalBefore: 0, gemTotalAfter: 0 };
    const missingItems = [];
    beforeSnap.items.forEach((uid) => { if (!afterSnap.items.has(uid)) missingItems.push(uid); });
    const allCardKeys = new Set(Object.keys(beforeSnap.cards).concat(Object.keys(afterSnap.cards)));
    const cardDiffs = [];
    allCardKeys.forEach((k) => {
      const b = beforeSnap.cards[k] || 0;
      const a = afterSnap.cards[k] || 0;
      if (b !== a) cardDiffs.push({ card: k, before: b, after: a });
    });
    const gemDelta = afterSnap.gems - beforeSnap.gems;
    const ok = missingItems.length === 0 && cardDiffs.length === 0 && gemDelta === 0;
    const audit = { ok, missingItems, missingItemUids: missingItems.slice(), cardDiffs, gemDelta, gemTotalBefore: beforeSnap.gems, gemTotalAfter: afterSnap.gems };
    STATE.lastAccountSnapshotAudit = audit;
    return audit;
  }

  function verifyCommittedSaveReadback(saveKeyOrPayload, expectedChecksArg) {
    const saveKey = isPlainObject(saveKeyOrPayload) ? String(saveKeyOrPayload.saveKey || '') : String(saveKeyOrPayload || '');
    const expectedChecks = isPlainObject(saveKeyOrPayload) ? (saveKeyOrPayload.expectedChecks || {}) : (expectedChecksArg || {});
    if (!saveKey) return { ok: false, reason: 'no_committed_payload', failedDomains: ['save'], stepProofs: Object.create(null), equipConfirmation: { totalEquipSlots: 0, confirmedCount: 0, revertedCount: 0, entries: [] } };
    const raw = lsRawGet(saveKey);
    const failedDomains = [];
    const stepProofs = Object.create(null);
    const entries = [];
    let confirmedCount = 0;
    let revertedCount = 0;
    if (!raw) return { ok: false, reason: 'save_missing', failedDomains: ['save'], stepProofs, equipConfirmation: { totalEquipSlots: 0, confirmedCount: 0, revertedCount: 0, entries } };
    let after;
    try { after = JSON.parse(raw); } catch (_) { return { ok: false, failedDomains: ['parse'], stepProofs, equipConfirmation: { totalEquipSlots: 0, confirmedCount: 0, revertedCount: 0, entries } }; }
    const invMap = flushInventoryIndexSync(after);
    const heroes = Array.isArray(after.heroes) ? after.heroes : [];
    const ec = expectedChecks || {};
    const eqChecks = Array.isArray(ec.equip) ? ec.equip : [];
    for (let i = 0; i < eqChecks.length; i++) {
      const chk = eqChecks[i];
      const h = heroes[chk.heroIndex];
      const cur = h ? resolveEquipEntry(h, chk.slotKey, invMap) : { uid: '' };
      const actualUid = cur.uid || '';
      const sameAsExpected = actualUid === String(chk.expectedUid || '');
      const statusCode = sameAsExpected ? (actualUid === String(chk.prevUid || '') ? 'NO_OP' : 'CONFIRMADO_NO_SAVE') : 'REVERTIDO_PELO_HOST';
      if (statusCode === 'CONFIRMADO_NO_SAVE' || statusCode === 'NO_OP') confirmedCount++;
      else { revertedCount++; if (failedDomains.indexOf('equip') < 0) failedDomains.push('equip'); }
      stepProofs[chk.stepId] = { statusCode, prevUid: chk.prevUid || '', expectedUid: chk.expectedUid || '', actualUid };
      entries.push({ heroName: chk.heroName, slotKey: chk.slotKey, prevUid: chk.prevUid || '(vazio)', actualUid: actualUid || '(vazio)', statusCode });
    }
    if (Array.isArray(ec.skills) && ec.skills.length > 0) {
      for (let i = 0; i < ec.skills.length; i++) {
        const sk = ec.skills[i];
        const h = heroes[sk.heroIndex];
        const okBr = !sk.expectedBranch || (h && h.loadout && String(h.loadout.branch || '') === sk.expectedBranch);
        if (!okBr) { if (failedDomains.indexOf('skills') < 0) failedDomains.push('skills'); stepProofs[sk.stepId] = { statusCode: 'REVERTIDO_PELO_HOST' }; }
        else stepProofs[sk.stepId] = { statusCode: 'CONFIRMADO_NO_SAVE' };
      }
    }
    return {
      ok: failedDomains.length === 0,
      failedDomains,
      stepProofs,
      equipConfirmation: { totalEquipSlots: eqChecks.length, confirmedCount, revertedCount, entries },
    };
  }

  // --------------------------------------------------- Scoring, Archetypes & Planners
  function evaluateHeroArchetype(hero, invMap) {
    const d = getHeroDistributedStats(hero);
    const hasLeft = !!(invMap && resolveEquipEntry(hero, 'leftHand', invMap).item);
    const skillKeys = hero && isPlainObject(hero.skills) ? Object.keys(hero.skills) : [];
    const loadoutSups = hero && isPlainObject(hero.loadout)
      ? (Array.isArray(hero.loadout.supports) ? hero.loadout.supports : (Array.isArray(hero.loadout.support) ? hero.loadout.support : []))
      : [];
    const hasPartyBuff = skillKeys.concat(loadoutSups).some((k) => PARTY_BUFF_SKILLS.has(String(k).toUpperCase()));
    const cid = matchHeroClassId(hero);
    const cls = cid ? RAGNAIDLE_CLASSES.find((c) => c.id === cid) : null;
    const archKeyMap = {
      INVOCADOR: 'alcateia', LETALIDADE: 'letalidade', COMBO: 'encadear',
      ELEMENTAL: 'harmonia', GUARDIAO: 'sentinela', REGENCIA: 'regencia',
    };
    const explicitArch = hero && isPlainObject(hero.loadout) && hero.loadout.arquetipo
      ? archKeyMap[String(hero.loadout.arquetipo).trim().toUpperCase()]
      : '';
    const archId = explicitArch || (cls ? cls.nativeArchetype : 'letalidade');
    const statMap = { alcateia: 'int', harmonia: 'int', regencia: 'int', letalidade: 'agi', sentinela: 'vit', encadear: 'str' };
    const reqStat = statMap[archId] || 'str';
    const val = num(d[reqStat], 1);
    const floorMet = val >= 40;
    const active = floorMet && (archId !== 'sentinela' || hasLeft) && (archId !== 'regencia' || hasPartyBuff || getHeroRole(hero) === 'support');
    const names = {
      alcateia: 'Alcateia', harmonia: 'Harmonia', regencia: 'Regencia',
      letalidade: 'Letalidade', sentinela: 'Sentinela', encadear: 'Encadear',
    };
    const petBuffs = resolveHeroPetBuffs(hero);
    const petArchPct = num(petBuffs.archetype, 0) * 100;
    const basePct = active ? Math.min(100, Math.round(((Math.min(130, val) - 40) / 90) * 100)) : 0;
    const channelPct = active ? Math.min(120, Math.round(basePct + petArchPct)) : 0;
    return { id: archId, namePt: names[archId] || archId, nameEn: names[archId] || archId, reqStat, floorMet, active, channelPct, petArchBonus: num(petBuffs.archetype, 0) };
  }

  const RARITY_SCORE_BONUS = { mythic: 140, legendary: 90, epic: 45, rare: 15 };

  function scoreEffectMapForHero(fx, w, role, isMag) {
    if (!isPlainObject(fx)) return 0;
    return (
      num(fx.str, 0) * w.str +
      num(fx.agi, 0) * w.agi +
      num(fx.vit, 0) * w.vit +
      num(fx.int, 0) * w.int +
      num(fx.dex, 0) * w.dex +
      num(fx.luk, 0) * w.luk +
      num(fx.crit, 0) * w.crit +
      num(fx.critdmg !== undefined ? fx.critdmg : fx.critDmg, 0) * w.critDmg +
      num(fx.aspd, 0) * w.aspd +
      num(fx.atk, 0) * w.atk +
      num(fx.matk, 0) * w.matk +
      num(fx.def, 0) * w.def +
      num(fx.mdef, 0) * w.mdef +
      num(fx.hp, 0) * w.hp +
      num(fx.atkpct !== undefined ? fx.atkpct : fx.atk_pct, 0) * (role === 'dps' && !isMag ? 32 : (role === 'dps' ? 14 : 6)) +
      num(fx.matkpct !== undefined ? fx.matkpct : fx.matk_pct, 0) * (isMag ? 32 : 6) +
      num(fx.bossdmg !== undefined ? fx.bossdmg : (fx.boss_dmg !== undefined ? fx.boss_dmg : fx.chefe), 0) * (role === 'dps' ? 28 : 8) +
      num(fx.raca_demon, 0) * (role === 'dps' ? 14 : 4) +
      num(fx.raca_angel, 0) * (role === 'dps' ? 14 : 4) +
      num(fx.raca_demihuman, 0) * (role === 'dps' ? 14 : 4) +
      num(fx.tam_large, 0) * (role === 'dps' ? 16 : 4) +
      num(fx.tam_medium, 0) * (role === 'dps' ? 14 : 4) +
      num(fx.tam_small, 0) * (role === 'dps' ? 12 : 4) +
      num(fx.defpierce !== undefined ? fx.defpierce : fx.def_pierce, 0) * (role === 'dps' && !isMag ? 26 : 6) +
      num(fx.mdefpierce !== undefined ? fx.mdefpierce : fx.mdef_pierce, 0) * (isMag ? 26 : 6) +
      num(fx.elemmastery !== undefined ? fx.elemmastery : fx.ele_mastery, 0) * (isMag ? 24 : 8) +
      num(fx.dot_mastery !== undefined ? fx.dot_mastery : fx.dotmastery, 0) * (role === 'dps' ? 22 : 6) +
      num(fx.shortatk !== undefined ? fx.shortatk : fx.dano_perto, 0) * (role === 'dps' && !isMag ? 22 : 6) +
      num(fx.longatk !== undefined ? fx.longatk : fx.dano_longe, 0) * (role === 'dps' && !isMag ? 22 : 6) +
      num(fx.skillatkpct, 0) * (role === 'dps' ? 3.2 : 1.0) +
      num(fx.hpdmg, 0) * (role === 'tank' ? 18 : 10) +
      num(fx.hppct !== undefined ? fx.hppct : fx.hp_pct, 0) * (role === 'tank' ? 26 : 8) +
      num(fx.buffpotency !== undefined ? fx.buffpotency : (fx.buffPotency !== undefined ? fx.buffPotency : (fx.buffpot !== undefined ? fx.buffpot : fx.buff_pot)), 0) * (role === 'support' ? 68 : 8) +
      num(fx.summondmg !== undefined ? fx.summondmg : fx.summon_dmg, 0) * (role === 'dps' ? 24 : 8) +
      num(fx.dotdmg !== undefined ? fx.dotdmg : fx.dot_dmg, 0) * (role === 'dps' ? 20 : 6) +
      num(fx.magicdmg !== undefined ? fx.magicdmg : fx.dano_magico, 0) * (isMag ? 28 : 4) +
      num(fx.combomastery !== undefined ? fx.combomastery : fx.combo_mastery, 0) * (role === 'dps' ? 22 : 6) +
      num(fx.aspdpct !== undefined ? fx.aspdpct : fx.aspd_pct, 0) * (role === 'dps' ? 18 : 6) +
      num(fx.reflect !== undefined ? fx.reflect : fx.refletir, 0) * (role === 'tank' ? 16 : 2) +
      num(fx.guardmastery !== undefined ? fx.guardmastery : fx.guard_mastery, 0) * (role === 'tank' ? 40 : 8) +
      num(fx.dmgred !== undefined ? fx.dmgred : fx.dmg_red, 0) * (role === 'tank' ? 28 : 10) +
      num(fx.redgeral !== undefined ? fx.redgeral : fx.red_geral, 0) * (role === 'tank' ? 26 : 10) +
      num(fx.cdr, 0) * (role === 'support' ? 22 : 14)
    );
  }

  function extractNestedEffectBonus(item, w, role, isMag) {
    let total = 0;
    const nests = [item.affixes, item.effects, item.rolls];
    for (let ni = 0; ni < nests.length; ni++) {
      const n = nests[ni];
      if (!n) continue;
      if (isPlainObject(n)) total += scoreEffectMapForHero(n, w, role, isMag);
      else if (Array.isArray(n)) {
        for (let ai = 0; ai < n.length; ai++) {
          const entry = n[ai];
          if (!isPlainObject(entry)) continue;
          if (entry.stat && Number.isFinite(Number(entry.val !== undefined ? entry.val : entry.value))) {
            const tmp = {};
            tmp[String(entry.stat).toLowerCase()] = Number(entry.val !== undefined ? entry.val : entry.value);
            total += scoreEffectMapForHero(tmp, w, role, isMag);
          } else {
            total += scoreEffectMapForHero(entry, w, role, isMag);
          }
        }
      }
    }
    return total;
  }

  function scoreItemForHero(hero, item, slotKey, invMapOpt, opts) {
    if (!hero || !item || typeof item !== 'object') return 0;
    const o = opts || {};
    const role = getHeroRole(hero);
    const isMag = isHeroMagicOriented(hero);
    const w = ROLE_WEIGHTS[role] || ROLE_WEIGHTS.dps;
    const meta = resolveItemWeaponMeta(item);
    const catSt = meta.catalogStats || {};
    const st = isPlainObject(item.stats) ? item.stats : item;
    const refine = getItemRefine(item);
    const rfx = resolveItemRefineFx(meta, refine);
    const awkMul = getAwakenMultiplier(item, meta.rarity);
    const rarityBonus = RARITY_SCORE_BONUS[meta.rarity] || 0;
    const refBaseScale = refine * (slotKey === 'rightHand' ? 14 : 6);

    const pickStat = (a, b) => (num(a, 0) !== 0 ? num(a, 0) : num(b, 0));
    const statBase =
      pickStat(st.atk, catSt.atk) * w.atk +
      pickStat(st.matk, catSt.matk) * w.matk +
      pickStat(st.def, catSt.def) * w.def +
      pickStat(st.mdef, catSt.mdef) * w.mdef +
      pickStat(st.hp, catSt.hp) * w.hp +
      pickStat(st.str, catSt.str) * w.str +
      pickStat(st.agi, catSt.agi) * w.agi +
      pickStat(st.vit, catSt.vit) * w.vit +
      pickStat(st.int, catSt.int) * w.int +
      pickStat(st.dex, catSt.dex) * w.dex +
      pickStat(st.luk, catSt.luk) * w.luk +
      pickStat(st.crit, catSt.crit) * w.crit +
      pickStat(st.critDmg !== undefined ? st.critDmg : st.critdmg, catSt.critdmg) * w.critDmg +
      pickStat(st.aspd, catSt.aspd) * w.aspd +
      num(st.atk_pct, 0) * (role === 'dps' && !isMag ? 32 : 6) +
      num(st.matk_pct, 0) * (isMag ? 32 : 6) +
      num(st.buff_pot, 0) * (role === 'support' ? 40 : 8) +
      num(st.guard_mastery, 0) * (role === 'tank' ? 40 : 8);

    const fxScore = scoreEffectMapForHero(meta.effects, w, role, isMag) + scoreEffectMapForHero(rfx, w, role, isMag) + extractNestedEffectBonus(item, w, role, isMag);

    let cardScore = 0;
    if (o.ignoreCards === true) {
      const catHit = lookupCatalogItem(item);
      const curCardsLen = Array.isArray(item.cards) ? item.cards.filter(Boolean).length : 0;
      const maxCards = Math.max(curCardsLen, Math.round(num(item.slots !== undefined ? item.slots : (catHit ? catHit.maxCards : 0), 0)));
      cardScore = maxCards * w.card * 0.5;
    } else if (Array.isArray(item.cards)) {
      for (let ci = 0; ci < item.cards.length; ci++) {
        const cd = item.cards[ci];
        if (!cd) continue;
        cardScore += w.card;
        const cStats = resolveCardStats(typeof cd === 'string' ? cd : getItemDefId(cd));
        if (cStats) cardScore += scoreEffectMapForHero(cStats, w, role, isMag);
      }
    }

    let gemScore = 0;
    const invLookup = invMapOpt || STATE.invIndexMap;
    const gemList = Array.isArray(item.gemas) ? item.gemas : (Array.isArray(item.gems) ? item.gems : []);
    for (let gi = 0; gi < gemList.length; gi++) {
      const gm = gemList[gi];
      if (!gm) continue;
      gemScore += w.gem;
      const parsedGem = extractGemLines(gm, invLookup);
      if (parsedGem.lines.length > 0) {
        const gemMap = {};
        for (let li = 0; li < parsedGem.lines.length; li++) {
          const lk = parsedGem.lines[li][0];
          gemMap[lk] = (gemMap[lk] || 0) + parsedGem.lines[li][1];
        }
        gemScore += scoreEffectMapForHero(gemMap, w, role, isMag);
      } else if (isPlainObject(gm)) {
        gemScore += scoreEffectMapForHero(isPlainObject(gm.stats) ? gm.stats : gm, w, role, isMag);
      }
    }

    const base = statBase + refBaseScale + refine * w.refine + rarityBonus + fxScore + cardScore + gemScore;
    const slotBonus = slotKey === 'rightHand' ? 1.25 : (slotKey === 'armor' || slotKey === 'leftHand' ? 1.08 : 1.0);
    return Math.max(0, base * awkMul * slotBonus);
  }

  const GEM_SLOT_TO_TIPO = {
    rightHand: 'arma', leftHand: 'escudo', armor: 'armadura', garment: 'capa',
    shoes: 'calcado', headTop: 'topo', headMid: 'meio', headLow: 'base',
    acc1: 'acessorio', acc2: 'acessorio',
  };

  const MARCO_COMBAT_BONUSES = {
    // PT-BR display names
    vigor: { atkpct: 6, matkpct: 6 },
    furia: { critdmg: 12 },
    regencia: { buffpot: 8 },
    baluarte: { hppct: 10, dmgred: 4 },
    barreira: { dmgred: 6, redgeral: 4 },
    espinhos: { hpdmg: 8 },
    letalidade: { crit: 5, critdmg: 8 },
    harmonia: { elemmastery: 8 },
    // Save v3 canonical awakenTraits keys
    dot_mastery: { dot_mastery: 8 },
    crit: { crit: 5 },
    crit_dmg: { critdmg: 10 },
    dmg_red: { dmgred: 5 },
    hp_pct: { hppct: 8 },
    cdr: { cdr: 4 },
    buff_pot: { buffpot: 8 },
    guard_mastery: { guardmastery: 8 },
    ele_mastery: { elemmastery: 8 },
    combo_mastery: { skillatkpct: 8 },
    atk_pct: { atkpct: 6 },
    matk_pct: { matkpct: 6 },
    boss_dmg: { bossdmg: 6 },
    summon_dmg: { summon_dmg: 8 },
    flee: { flee: 12 },
    sp_pct: { sp_pct: 6 },
    def_pierce: { defpierce: 6 },
    mdef_pierce: { mdefpierce: 6 },
  };

  const FALLBACK_PET_BUFFS = {
    Deviling_Pet: { archetype: 0.1, moveSpeed: 0.1 },
    Deviruchi_Pet: { crit: 5, critDmg: 0.1 },
    Alice_Pet: { critDmg: 0.1 },
    Natal_Iwin_Pet: { xp: 0.2, critDmg: 0.15, bpXp: 0.25 },
    Xmas_Smokey_Pet: { buffPotency: 0.05, aspdPct: 0.05, luk: 5 },
    Garm_Baby_Pet: { drop: 0.1, mvpSpawn: 0.05, crit: 5 },
    Natal_Anjo_Helheim_Pet: { drop: 0.2, mvpSpawn: 0.1, dmgRed: 0.1, maxHpPct: 0.1, vigorS: 1800 },
  };

  const ELEMENT_VS_MULT = {
    holy: { shadow: 1.75, dark: 1.75, undead: 1.75, holy: 0.25 },
    shadow: { holy: 1.5, shadow: 0.25, undead: 0.0, ghost: 1.0 },
    dark: { holy: 1.5, dark: 0.25, shadow: 0.25, undead: 0.0 },
    fire: { earth: 1.75, undead: 1.5, water: 0.5, fire: 0.25 },
    water: { fire: 1.75, wind: 0.5, water: 0.25 },
    wind: { water: 1.75, earth: 0.5, wind: 0.25 },
    earth: { wind: 1.75, fire: 0.5, earth: 0.25 },
    ghost: { ghost: 1.75, neutral: 1.0 },
    neutral: { ghost: 0.5 },
  };

  function resolveHeroPetBuffs(hero) {
    const aegis = hero && hero.pet && hero.pet.aegis ? String(hero.pet.aegis).trim() : '';
    if (!aegis) return {};
    const catPets = STATE.normalizedCatalog && STATE.normalizedCatalog.combatRules && isPlainObject(STATE.normalizedCatalog.combatRules.pets)
      ? STATE.normalizedCatalog.combatRules.pets
      : null;
    if (catPets && catPets[aegis] && isPlainObject(catPets[aegis].buffs)) return catPets[aegis].buffs;
    return FALLBACK_PET_BUFFS[aegis] || {};
  }

  const AWAKEN_RATE_BY_RARITY = { common: 0.03, uncommon: 0.04, rare: 0.05, epic: 0.08, legendary: 0.12, mythic: 0.18 };

  function getAwakenMultiplier(item, rarity) {
    const awk = Math.max(0, Math.min(10, getItemAwakening(item)));
    if (awk <= 0) return 1;
    const rate = AWAKEN_RATE_BY_RARITY[String(rarity || '').toLowerCase()] || 0.08;
    return 1 + awk * rate;
  }

  // Exact official RagnaIdle X0 card effects (reworked vs. classic RO)
  const FALLBACK_CARD_STATS = {
    DespairGodMorocc_Card: { atkpct: 40, bossdmg: 50, critdmg: 30, tam_small: 6, tam_medium: 6, tam_large: 6, hppct: -35 },
    Mummy_Card: { dex: 5, raca_angel: 15 },
    Skel_Worker_Card: { tam_medium: 15, atk: 5 },
    Orc_Load_Card: { hppct: 30, def: 30, reflect: 20 },
    AngerMoonlight_Card: { hppct: 25, dmgred: 8 },
    Big_Eggring_Card: { hppct: 15, dmgred: 5, mdef: 20 },
    Wander_Man_Card: { flee: 25, atkpct: 10 },
    Eddga_Card: { hppct: 20, aspdpct: 15, atkpct: 12 },
    Dark_Lord_Card: { vs_shadow: 20, atkpct: 10 },
    Mechaspider_Card: { summondmg: 20, tam_large: 12 },
    Mantis_Card: { str: 3, critdmg: 6 },
    Kobold_Card: { crit: 4, str: 1, critdmg: 8 },
    Zerom_Card: { dex: 3, longatk: 3 },
    Vavayaga_Card: { buffpotency: 8 },
    Chepet_Card: { cdr: 5 },
    Natal_Hatii_Card: { bossdmg: 10 },
    Hell_Poodle_Card: { reflect: 12, critdmg: 8 },
    Lost_Dragon_Card: { guardmastery: 40, hpdmg: 10, raca_dragon: 15 },
    Deviruchi_Card: { int: 8, mdef: 6 },
    Pharaoh_Card: { matkpct: 15, magicdmg: 8 },
    Sohee_Card: { hppct: 6, cdr: 2 },
    B_Ygnizem_Card: { combomastery: 20, combodmg: 10, raca_demihuman: 12 },
    Poring_Card: { luk: 2, flee: 1, hppct: 5 },
    Petit_Card: { raca_dragon: 20 },
    Strouf_Card: { raca_demon: 20 },
    Mavka_Card: { flee: 12, vs_earth: 10 },
    Stem_Worm_Card: { flee: 12, agi: 2, dmgred: 2 },
    Hunter_Fly_Card: { str: 8, shortatk: 4 },
    Kingporing_Card: { luk: 10, critdmg: 15 },
    Orc_Hero_Card: { buffpotency: 15, tam_medium: 10 },
    Hydra_Card: { raca_demihuman: 20 },
    Abysmal_Knight_Card: { bossdmg: 25 },
    Dokebi_Card: { def: 5 },
    Turtle_General_Card: { atkpct: 20 },
    Drake_Card: { tam_large: 15, tam_medium: 15, tam_small: 15 },
    Phreeoni_Card: { crit: 10, hit: 50 },
    Archangeling_Card: { buffpotency: 12, bossdmg: 10 },
    Pyuriel_Card: { critdmg: 25, atkpct: 15, shortatk: 10, dmgred: -8 },
    Daehyon_Card: { bossdmg: 35, atkpct: 20, hppct: 25 },
    Kades_Card: { dmgred: 15, hppct: 50, reflect: 20, atkpct: 10, matkpct: 10 },
    Gioia_Card: { matkpct: 25, cdr: 10, dmgred: -12 },
    Natal_Ktullanux_Card: { bossdmg: 30, atkpct: 15, matkpct: 15, dmgred: 10 },
  };

  // Canonical slot mapping for official RagnaIdle cards (used when live n0/catalog slot metadata is unavailable)
  const FALLBACK_CARD_SLOTS = {
    // Weapon (rightHand)
    DespairGodMorocc_Card: 'rightHand', Mummy_Card: 'rightHand', Skel_Worker_Card: 'rightHand',
    Hydra_Card: 'rightHand', Abysmal_Knight_Card: 'rightHand', Petit_Card: 'rightHand',
    Strouf_Card: 'rightHand', Turtle_General_Card: 'rightHand', Drake_Card: 'rightHand',
    Phreeoni_Card: 'rightHand', Pyuriel_Card: 'rightHand', Daehyon_Card: 'rightHand',
    Natal_Ktullanux_Card: 'rightHand',
    // Shield (leftHand)
    Hell_Poodle_Card: 'leftHand', Lost_Dragon_Card: 'leftHand', Les_Card: 'leftHand',
    Thara_Frog_Card: 'leftHand', Horn_Card: 'leftHand', Munak_Card: 'leftHand',
    Bigfoot_Card: 'leftHand', Kades_Card: 'leftHand',
    // Armor
    Orc_Load_Card: 'armor', AngerMoonlight_Card: 'armor', Natal_Hatii_Card: 'armor',
    Poring_Card: 'armor', Dokebi_Card: 'armor', Steel_Chonchon_Card: 'armor',
    Marc_Card: 'armor', Peco_Peco_Card: 'armor', Roda_Frog_Card: 'armor',
    // Garment
    Big_Eggring_Card: 'garment', Wander_Man_Card: 'garment', Mavka_Card: 'garment',
    Stem_Worm_Card: 'garment', Kraken_Card: 'garment', Gioia_Card: 'garment',
    // Shoes
    Eddga_Card: 'shoes', Dark_Lord_Card: 'shoes', Sohee_Card: 'shoes',
    B_Ygnizem_Card: 'shoes', Matyr_Card: 'shoes',
    // Headgear (headTop/headMid/headLow)
    Vavayaga_Card: 'headTop', Chepet_Card: 'headTop', Orc_Hero_Card: 'headTop',
    Deviruchi_Card: 'headTop', Pharaoh_Card: 'headTop', Archangeling_Card: 'headTop',
    // Accessory (acc1/acc2)
    Mechaspider_Card: 'acc', Mantis_Card: 'acc', Kobold_Card: 'acc',
    Zerom_Card: 'acc', Hunter_Fly_Card: 'acc', Kingporing_Card: 'acc',
  };

  // Non-curated items whose effects come from gamedata Q5/rAthena table rather than ref/catalog.json
  const FALLBACK_NONCURATED_ITEM_FX = {
    Ultra_Light_MShield: { defpierce: 10, aspdpct: 7, dmgred: 2 },
    Ring_: { str: 3, agi: 3, vit: 3, int: 3, dex: 3, luk: 3 },
    aegis_490399: { str: 3, agi: 3, maxsp: 75, mdef: 15 },
  };

  // Official gamedata::Qr unique-effect caps (duplicate occurrences strip these keys)
  const UNIQUE_EFFECT_CAPS = {
    Glove_Of_Shura_Cobica: ['combodmg'],
    Scarf_Of_Rebellion_Cobica: ['combodmg'],
    Hero_Token_SKE_Cobica: ['combodmg'],
    Pharaoh_Card: ['magicdmg'],
    Kraken_Card: ['magicdmg'],
    Wind_Ghost_Card: ['magicdmg'],
    Dark_Priest_Card: ['magicdmg'],
    Archangeling_Card: ['raca_dmg', 'bossdmg', 'buffpotency'],
  };

  function flattenCardEffectObj(raw) {
    if (!isPlainObject(raw)) return null;
    if (raw.lupa !== undefined && isPlainObject(raw.hp) && isPlainObject(raw.sp)) return null;
    const out = {};
    const ks = Object.keys(raw);
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i];
      const kl = k.toLowerCase();
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v) && v !== 0 && kl !== 'identified') {
        out[kl] = v;
      } else if (isPlainObject(v) && (kl === 'race' || kl === 'size' || kl === 'elem' || kl === 'element' || kl === 'vsele')) {
        const prefix = kl === 'race' ? 'raca_' : (kl === 'size' ? 'tam_' : (kl === 'vsele' ? 'vs_' : 'ele_'));
        const subKs = Object.keys(v);
        for (let si = 0; si < subKs.length; si++) {
          const sv = Number(v[subKs[si]]);
          if (Number.isFinite(sv) && sv !== 0) out[`${prefix}${subKs[si].toLowerCase()}`] = sv;
        }
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function resolveCardStats(cardAegis) {
    const key = String(cardAegis || '').trim();
    if (!key) return null;
    if (typeof STATE.gamedataCardFn === 'function') {
      try {
        const live = flattenCardEffectObj(STATE.gamedataCardFn(key));
        if (live) return live;
      } catch (_) { /* ignore */ }
    }
    const cat = STATE.normalizedCatalog;
    const cardById = cat && cat.cards && cat.cards.byId ? cat.cards.byId : null;
    if (cardById) {
      const hit = cardById[key.toLowerCase()];
      if (hit && isPlainObject(hit.stats)) {
        const flat = flattenCardEffectObj(hit.stats);
        if (flat) return flat;
      }
    }
    const fb = FALLBACK_CARD_STATS[key];
    if (fb) return fb;
    const fbKey = Object.keys(FALLBACK_CARD_STATS).find((k) => k.toLowerCase() === key.toLowerCase());
    return fbKey ? FALLBACK_CARD_STATS[fbKey] : null;
  }

  function resolveHeroHomunLevel(hero, speciesOverride) {
    const homun = hero && isPlainObject(hero.loadout) && isPlainObject(hero.loadout.companion) && isPlainObject(hero.loadout.companion.homun)
      ? hero.loadout.companion.homun
      : null;
    const species = String(speciesOverride || (homun && homun.species) || '').trim();
    if (!homun || !species) return 0;
    const directLv = homun.lv !== undefined ? num(homun.lv, 0) : num(homun.level, 0);
    if (!speciesOverride && directLv >= 100) return Math.min(230, Math.round(directLv));
    const lvMap = hero.loadout && isPlainObject(hero.loadout.levels) ? hero.loadout.levels : {};
    const callLv = Math.max(0, Math.round(num(lvMap.GN_CALLHOMUN, 0)));
    const cap = callLv >= 5 ? 230 : Math.min(230, 100 + callLv * 26);
    let totalDishes = 0;
    if (isPlainObject(homun.pratos) && isPlainObject(homun.pratos[species])) {
      const spPratos = homun.pratos[species];
      const ks = Object.keys(spPratos);
      for (let i = 0; i < ks.length; i++) {
        const v = Number(spPratos[ks[i]]);
        if (Number.isFinite(v) && v > 0) totalDishes += v;
      }
    } else if (isPlainObject(homun.pratos)) {
      // Fall back to highest-fed species dish count when evaluating species switch
      const spKeys = Object.keys(homun.pratos);
      for (let s = 0; s < spKeys.length; s++) {
        const spObj = homun.pratos[spKeys[s]];
        if (!isPlainObject(spObj)) continue;
        let sum = 0;
        Object.keys(spObj).forEach((k) => { const v = Number(spObj[k]); if (Number.isFinite(v) && v > 0) sum += v; });
        if (sum > totalDishes) totalDishes = sum;
      }
    } else if (num(homun.fed, 0) > 0) {
      totalDishes = num(homun.fed, 0);
    }
    if (totalDishes <= 0) return callLv >= 5 ? 230 : 100;
    return Math.max(100, Math.min(cap, 100 + Math.round(totalDishes * 2)));
  }

  function normalizeBuilderRarity(raw) {
    const low = String(raw || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (low === 'mythic' || low === 'mitico' || low === 'm') return 'mythic';
    if (low === 'legendary' || low === 'lendario' || low === 'l') return 'legendary';
    if (low === 'epic' || low === 'epico' || low === 'e') return 'epic';
    if (low === 'rare' || low === 'raro' || low === 'r') return 'rare';
    return 'rare';
  }

  function extractPairsFromArray(arr) {
    const out = [];
    if (!Array.isArray(arr)) return out;
    for (let i = 0; i < arr.length; i++) {
      const r = arr[i];
      if (Array.isArray(r) && r.length >= 2 && typeof r[0] === 'string' && Number.isFinite(Number(r[1]))) {
        const k = r[0].trim().toLowerCase();
        if (k) out.push([k, Number(r[1])]);
      } else if (isPlainObject(r)) {
        const k = r.stat || r.s || r.key || r.k || r.id || r.attr || r.tipo || r.nome;
        const v = r.val !== undefined ? r.val : (r.value !== undefined ? r.value : (r.v !== undefined ? r.v : (r.n !== undefined ? r.n : (r.amount !== undefined ? r.amount : r.num))));
        if (k && typeof k === 'string' && Number.isFinite(Number(v)) && Number(v) !== 0) {
          out.push([k.trim().toLowerCase(), Number(v)]);
        }
      }
    }
    return out;
  }

  const GEM_ARRAY_KEYS = [
    'l', 'lines', 'linhas', 'rolls', 'affixes', 'afixos', 'stats', 'atributos', 'attrs',
    'subs', 'substats', 'mods', 'modifiers', 'efeitos', 'effects', 'bonuses',
    'bonus', 'props', 'opts', 'options', 'a',
  ];
  const GEM_OBJ_STAT_KEYS = [
    'stats', 'bonuses', 'affixes', 'afixos', 'atributos', 'attrs',
    'efeitos', 'effects', 'subs', 'mods',
  ];
  const GEM_SKIP_KEYS = new Set([
    'uid', 'id', 'aegis', 'name', 'nome', 'kind', 'type', 'tipo', 'rarity', 'raridade',
    'rar', 'grade', 'qualidade', 'tier', 'r', 'refine', 'ref', 'awaken', 'identified',
    'matfav', 'favorite', 'bazarlisted', 'listed', 'onmarket', 'slot', 'loc', 'target', 'slottype',
    'level', 'lv', 'createdat', 'updatedat', 'locked', 'seed', 'idx', 'index',
    'b', 'n', 'p', 't', 'f', 'l',
  ]);

  function extractGemLines(gem, invMap) {
    if (!gem) return { rarity: 'rare', lines: [], tipo: '' };
    if (typeof gem === 'string' && invMap && typeof invMap.has === 'function' && invMap.has(gem)) {
      const meta = invMap.get(gem);
      if (meta && meta.item) gem = meta.item;
    }
    if (Array.isArray(gem) && gem.length >= 2) {
      const rar = normalizeBuilderRarity(gem[0]);
      const lines = extractPairsFromArray(gem[1]);
      return { rarity: rar, lines, tipo: '' };
    }
    if (isPlainObject(gem)) {
      let outerRar = gem.rarity || gem.raridade || gem.rar || gem.grade || gem.qualidade || gem.tier || gem.r || '';
      let outerTipo = gem.t || gem.tipo || gem.slotType || gem.target || gem.slot || '';
      if (isPlainObject(gem.gema) || isPlainObject(gem.gem)) {
        gem = isPlainObject(gem.gema) ? gem.gema : gem.gem;
        if (!outerRar) outerRar = gem.rarity || gem.raridade || gem.rar || gem.grade || gem.qualidade || gem.tier || gem.r || '';
        if (!outerTipo) outerTipo = gem.t || gem.tipo || gem.slotType || gem.target || gem.slot || '';
      }
      const rar = normalizeBuilderRarity(outerRar || gem.rarity || gem.raridade || gem.rar || gem.grade || gem.qualidade || gem.tier || gem.r || 'rare');
      const tipo = String(outerTipo || gem.t || gem.tipo || gem.slotType || gem.target || gem.slot || '').trim().toLowerCase();
      let lines = [];

      // 1) Known array property keys
      for (let ki = 0; ki < GEM_ARRAY_KEYS.length; ki++) {
        const val = gem[GEM_ARRAY_KEYS[ki]];
        if (!Array.isArray(val) || val.length === 0) continue;
        const found = extractPairsFromArray(val);
        if (found.length > 0) { lines = found; break; }
      }

      // 2) Dynamic scan of any array property on the gem object
      if (lines.length === 0) {
        const allKeys = Object.keys(gem);
        for (let ki = 0; ki < allKeys.length; ki++) {
          const k = allKeys[ki];
          if (!Array.isArray(gem[k]) || gem[k].length === 0) continue;
          const found = extractPairsFromArray(gem[k]);
          if (found.length > 0) { lines = found; break; }
        }
      }

      // 3) Plain-object nested stats or top-level numeric stat keys
      if (lines.length === 0) {
        let srcObj = null;
        for (let oi = 0; oi < GEM_OBJ_STAT_KEYS.length; oi++) {
          const cand = gem[GEM_OBJ_STAT_KEYS[oi]];
          if (isPlainObject(cand) && Object.keys(cand).length > 0) { srcObj = cand; break; }
        }
        const targetObj = srcObj || gem;
        const ks = Object.keys(targetObj);
        for (let i = 0; i < ks.length; i++) {
          const low = ks[i].trim().toLowerCase();
          if (GEM_SKIP_KEYS.has(low)) continue;
          const v = Number(targetObj[ks[i]]);
          if (Number.isFinite(v) && v !== 0) lines.push([low, v]);
        }
      }
      return { rarity: rar, lines, tipo };
    }
    return { rarity: 'rare', lines: [], tipo: '' };
  }

  function addStatBucket(bucket, keyRaw, val) {
    const k = String(keyRaw || '').trim().toLowerCase();
    const v = Number(val);
    if (!k || !Number.isFinite(v) || v === 0) return;
    bucket[k] = (bucket[k] || 0) + v;
  }

  function collectHeroEquipmentStats(hero, invMap, overrideEquipBySlot, overrideGemsBySlot, targetProfile, save, overrideCardsBySlot, opts) {
    const o = opts || {};
    const ignoreCards = o.ignoreCards === true;
    const b = Object.create(null);
    const tp = targetProfile || {};
    const tRace = String(tp.race || '').toLowerCase();
    const tSize = String(tp.size || '').toLowerCase();
    const tElem = String(tp.element || '').toLowerCase();
    const seenUniqueCap = new Set();
    let cardCount = 0;
    let cardSlotsTotal = 0;
    let gemCount = 0;
    let weaponAtk = 0;
    let weaponMatk = 0;
    let equipAtk = 0;
    let equipMatk = 0;
    let equipDef = 0;
    let equipMdef = 0;

    const applyMap = (obj, mul, sourceAegis) => {
      if (!isPlainObject(obj)) return;
      const capId = sourceAegis ? String(sourceAegis).replace(/_Selada$/i, '') : '';
      const cappedKeys = (capId && UNIQUE_EFFECT_CAPS[capId]) ? UNIQUE_EFFECT_CAPS[capId] : null;
      const isDup = !!(cappedKeys && seenUniqueCap.has(capId));
      if (cappedKeys) seenUniqueCap.add(capId);
      const ks = Object.keys(obj);
      for (let i = 0; i < ks.length; i++) {
        const kLow = ks[i].toLowerCase();
        if (isDup && cappedKeys.indexOf(kLow) >= 0) continue;
        const v = Number(obj[ks[i]]);
        if (Number.isFinite(v) && v !== 0) addStatBucket(b, ks[i], v * mul);
      }
    };

    for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
      const sk = CANONICAL_EQUIP_SLOTS[s];
      const ov = overrideEquipBySlot && overrideEquipBySlot[sk] !== undefined ? overrideEquipBySlot[sk] : undefined;
      const it = ov !== undefined ? ov : resolveEquipEntry(hero, sk, invMap).item;
      if (!it || typeof it !== 'object') continue;
      const meta = resolveItemWeaponMeta(it);
      const catSt = meta.catalogStats || {};
      const st = isPlainObject(it.stats) ? it.stats : it;
      const refine = getItemRefine(it);
      const awkMul = getAwakenMultiplier(it, meta.rarity);
      const isWeap = (sk === 'rightHand' || sk === 'leftHand') && (num(st.atk || catSt.atk, 0) + num(st.matk || catSt.matk, 0) > 0);
      const refScale = refine * (sk === 'rightHand' ? 18 : 8);

      const atkVal = num(st.atk, 0) || num(catSt.atk, 0);
      const matkVal = num(st.matk, 0) || num(catSt.matk, 0);
      const defVal = num(st.def, 0) || num(catSt.def, 0);
      const mdefVal = num(st.mdef, 0) || num(catSt.mdef, 0);
      if (isWeap) {
        weaponAtk += (atkVal + refScale) * awkMul;
        weaponMatk += (matkVal + refScale) * awkMul;
      } else {
        equipAtk += atkVal * awkMul;
        equipMatk += matkVal * awkMul;
        equipDef += (defVal + refine * 3) * awkMul;
        equipMdef += (mdefVal + refine * 2) * awkMul;
      }

      ['str', 'agi', 'vit', 'int', 'dex', 'luk', 'crit', 'critdmg', 'aspd', 'hp'].forEach((k) => {
        const val = num(st[k], 0) || num(catSt[k], 0);
        if (val !== 0) addStatBucket(b, k, val * awkMul);
      });
      if (meta.effects) applyMap(meta.effects, awkMul, meta.aegis);
      const rfx = resolveItemRefineFx(meta, refine);
      if (rfx) applyMap(rfx, awkMul, meta.aegis);

      // Nested save v3 affixes / effects / rolls
      [it.affixes, it.effects, it.rolls].forEach((n) => {
        if (isPlainObject(n)) applyMap(n, 1, '');
        else if (Array.isArray(n)) {
          n.forEach((e) => {
            if (!isPlainObject(e)) return;
            if (e.stat && Number.isFinite(Number(e.val !== undefined ? e.val : e.value))) addStatBucket(b, e.stat, Number(e.val !== undefined ? e.val : e.value));
            else applyMap(e, 1, '');
          });
        }
      });

      // Awakening milestone traits (awakenTraits / marcos)
      const marcos = getItemMarcos(it);
      for (let mi = 0; mi < marcos.length; mi++) {
        const mb = MARCO_COMBAT_BONUSES[String(marcos[mi] || '').toLowerCase()];
        if (mb) applyMap(mb, 1, '');
      }

      // Socketed cards (with optional planned overrideCardsBySlot & card-stripped mode)
      const ovCards = overrideCardsBySlot && Array.isArray(overrideCardsBySlot[sk]) ? overrideCardsBySlot[sk] : null;
      const cards = ovCards || (Array.isArray(it.cards) ? it.cards : []);
      const catHit = lookupCatalogItem(it);
      cardSlotsTotal += Math.max(cards.filter(Boolean).length, Math.round(num(it.slots !== undefined ? it.slots : (catHit ? catHit.maxCards : 0), 0)));
      if (!ignoreCards) {
        for (let ci = 0; ci < cards.length; ci++) {
          const cd = cards[ci];
          if (!cd) continue;
          cardCount++;
          const cAegis = typeof cd === 'string' ? cd : getItemDefId(cd);
          const cStats = resolveCardStats(cAegis);
          if (cStats) applyMap(cStats, 1, cAegis);
        }
      }

      // Socketed gems + virtual planned gems (also track T1 gem cap raises)
      const curGems = Array.isArray(it.gemas) ? it.gemas : (Array.isArray(it.gems) ? it.gems : []);
      const extraGems = (overrideGemsBySlot && Array.isArray(overrideGemsBySlot[sk])) ? overrideGemsBySlot[sk] : [];
      const allGems = curGems.concat(extraGems);
      for (let gi = 0; gi < allGems.length; gi++) {
        const gm = allGems[gi];
        if (!gm) continue;
        gemCount++;
        const parsed = extractGemLines(gm, invMap);
        for (let li = 0; li < parsed.lines.length; li++) {
          const gKey = parsed.lines[li][0];
          const gVal = parsed.lines[li][1];
          addStatBucket(b, gKey, gVal);
          if (gKey === 'cdr' && gVal > 0) addStatBucket(b, 'gem_cdr', gVal);
          else if (gKey === 'def_pierce' && gVal > 0) addStatBucket(b, 'gem_def_pierce', gVal);
          else if (gKey === 'mdef_pierce' && gVal > 0) addStatBucket(b, 'gem_mdef_pierce', gVal);
          else if (gKey === 'crit' && gVal > 0) addStatBucket(b, 'gem_crit', gVal);
        }
      }
    }

    // Pet combat bonuses (official gamedata::kP)
    const petBuffs = resolveHeroPetBuffs(hero);
    if (num(petBuffs.luk, 0)) addStatBucket(b, 'luk', num(petBuffs.luk, 0));
    if (num(petBuffs.crit, 0)) addStatBucket(b, 'crit', num(petBuffs.crit, 0));
    if (num(petBuffs.critdmg !== undefined ? petBuffs.critdmg : petBuffs.critDmg, 0)) {
      addStatBucket(b, 'critdmg', num(petBuffs.critdmg !== undefined ? petBuffs.critdmg : petBuffs.critDmg, 0) * 100);
    }
    if (num(petBuffs.aspdpct !== undefined ? petBuffs.aspdpct : petBuffs.aspdPct, 0)) {
      addStatBucket(b, 'aspdpct', num(petBuffs.aspdpct !== undefined ? petBuffs.aspdpct : petBuffs.aspdPct, 0) * 100);
    }
    if (num(petBuffs.dmgred !== undefined ? petBuffs.dmgred : petBuffs.dmgRed, 0)) {
      addStatBucket(b, 'dmgred', num(petBuffs.dmgred !== undefined ? petBuffs.dmgred : petBuffs.dmgRed, 0) * 100);
    }
    if (num(petBuffs.maxhppct !== undefined ? petBuffs.maxhppct : petBuffs.maxHpPct, 0)) {
      addStatBucket(b, 'hppct', num(petBuffs.maxhppct !== undefined ? petBuffs.maxhppct : petBuffs.maxHpPct, 0) * 100);
    }
    if (num(petBuffs.buffpotency !== undefined ? petBuffs.buffpotency : petBuffs.buffPotency, 0)) {
      addStatBucket(b, 'buffpot', num(petBuffs.buffpotency !== undefined ? petBuffs.buffpotency : petBuffs.buffPotency, 0) * 100);
    }
    if (num(petBuffs.archetype, 0)) addStatBucket(b, 'pet_archetype', num(petBuffs.archetype, 0) * 100);

    // Account Ascension nodes from save.ascension × catalog ascensionNodes
    const asc = save && isPlainObject(save.ascension) ? save.ascension : null;
    const ascDefs = (STATE.normalizedCatalog && Array.isArray(STATE.normalizedCatalog.ascensionNodes)) ? STATE.normalizedCatalog.ascensionNodes : [];
    if (asc && ascDefs.length > 0) {
      for (let i = 0; i < ascDefs.length; i++) {
        const nd = ascDefs[i];
        const lv = Math.max(0, Math.round(num(asc[nd.id], 0)));
        if (lv <= 0 || !nd.ch) continue;
        const val = lv * num(nd.per, 0);
        if (nd.ch.startsWith('rc_') || nd.id.startsWith('rc_')) {
          const rc = (nd.id.startsWith('rc_') ? nd.id.slice(3) : nd.ch.slice(3)).toLowerCase();
          if (!tRace || rc === tRace || (tRace === 'demihuman' && rc === 'demihuman')) addStatBucket(b, 'raca_dmg', val);
        } else if (nd.ch.startsWith('sz_') || nd.id.startsWith('sz_')) {
          const sz = (nd.id.startsWith('sz_') ? nd.id.slice(3) : nd.ch.slice(3)).toLowerCase();
          if (!tSize || sz === tSize) addStatBucket(b, 'tam_dmg', val);
        } else {
          addStatBucket(b, nd.ch, val);
        }
      }
    }

    const raceDmg = num(b.raca_dmg, 0) + (tRace ? num(b[`raca_${tRace}`], 0) : (num(b.raca_demon, 0) + num(b.raca_angel, 0) + num(b.raca_demihuman, 0)) * 0.35);
    const sizeDmg = num(b.tam_dmg, 0) + (tSize ? num(b[`tam_${tSize}`], 0) : (num(b.tam_large, 0) + num(b.tam_medium, 0) + num(b.tam_small, 0)) * 0.35);
    const vsElemDmg = tElem ? (num(b[`vs_${tElem}`], 0) + num(b[`ele_${tElem}`], 0)) : 0;

    return {
      weaponAtk, weaponMatk, equipAtk, equipMatk, equipDef, equipMdef,
      str: num(b.str, 0), agi: num(b.agi, 0), vit: num(b.vit, 0), int: num(b.int, 0), dex: num(b.dex, 0), luk: num(b.luk, 0),
      atkPct: num(b.atkpct, 0) + num(b.atk_pct, 0),
      matkPct: num(b.matkpct, 0) + num(b.matk_pct, 0),
      bossDmg: num(b.bossdmg, 0) + num(b.boss_dmg, 0) + num(b.chefe, 0),
      raceDmg, sizeDmg, vsElemDmg,
      shortAtk: num(b.shortatk, 0) + num(b.dano_perto, 0),
      longAtk: num(b.longatk, 0) + num(b.dano_longe, 0),
      skillAtkPct: num(b.skillatkpct, 0),
      dotMastery: num(b.dot_mastery, 0) + num(b.dotmastery, 0),
      elemMastery: num(b.elemmastery, 0) + num(b.ele_mastery, 0),
      buffPot: num(b.buffpotency, 0) + num(b.buffpot, 0) + num(b.buff_pot, 0),
      dotDmg: num(b.dotdmg, 0) + num(b.dot_dmg, 0),
      magicDmg: num(b.magicdmg, 0) + num(b.dano_magico, 0),
      comboMastery: num(b.combomastery, 0) + num(b.combo_mastery, 0),
      comboDmg: num(b.combodmg, 0) + num(b.combo_dmg, 0),
      guardMastery: num(b.guardmastery, 0) + num(b.guard_mastery, 0),
      defPierce: num(b.defpierce, 0) + num(b.def_pierce, 0),
      mdefPierce: num(b.mdefpierce, 0) + num(b.mdef_pierce, 0),
      crit: num(b.crit, 0),
      critDmg: num(b.critdmg, 0) + num(b.crit_dmg, 0),
      aspdPct: num(b.aspdpct, 0) + num(b.aspd_pct, 0),
      cdr: num(b.cdr, 0) + num(b.cast, 0) * 0.5,
      hpFlat: num(b.hp, 0),
      hpPct: num(b.hppct, 0) + num(b.hp_pct, 0),
      dmgRed: num(b.dmgred, 0) + num(b.dmg_red, 0),
      redGeral: num(b.redgeral, 0) + num(b.red_geral, 0),
      summonDmg: num(b.summon_dmg, 0) + num(b.summondmg, 0),
      gemCdrCap: num(b.gem_cdr, 0),
      gemDefPierceCap: num(b.gem_def_pierce, 0),
      gemMdefPierceCap: num(b.gem_mdef_pierce, 0),
      gemCritCap: num(b.gem_crit, 0),
      petArchetype: num(b.pet_archetype, 0) / 100,
      cardCount, cardSlotsTotal, gemCount,
    };
  }

  function estimateHeroDps(hero, heroIdx, invMap, mode, opts) {
    const o = opts || {};
    const role = getHeroRole(hero);
    const isMag = isHeroMagicOriented(hero);
    const d = getHeroDistributedStats(hero);
    const st = hero && isPlainObject(hero.stats) ? hero.stats : {};
    const lv = Math.max(1, num(hero.baseLevel || hero.level, 100));
    const save = o.save || STATE.save;
    const tp = o.targetProfile || BOSS_PROFILES[mode] || BOSS_PROFILES.wb_morroc;
    const pb = isPlainObject(o.partyBuffs) ? o.partyBuffs : null;
    const isBossMode = mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss' || mode === 'covil';
    const eq = collectHeroEquipmentStats(hero, invMap, o.overrideEquipBySlot, o.overrideGemsBySlot, tp, save, o.overrideCardsBySlot, { ignoreCards: o.ignoreCards === true });

    const effStr = d.str + eq.str + (pb ? num(pb.str, 0) : 0);
    const effInt = d.int + eq.int + (pb ? num(pb.int, 0) : 0);
    const effDex = d.dex + eq.dex + (pb ? num(pb.dex, 0) : 0);
    const effLuk = d.luk + eq.luk + (pb ? num(pb.luk, 0) : 0);
    const effVit = d.vit + eq.vit + (pb ? num(pb.vit, 0) : 0);
    const baseStatAtk = isMag ? (effInt * 3.8 + effDex * 1.2 + lv * 2.2) : (effStr * 3.4 + effDex * 1.4 + lv * 2.2);
    const flatOff = isMag
      ? Math.max(num(st.matk, 0), baseStatAtk) + eq.weaponMatk + eq.equipMatk
      : Math.max(num(st.atk, 0), baseStatAtk) + eq.weaponAtk + eq.equipAtk;
    const offPct = (isMag ? eq.matkPct : eq.atkPct) + (pb ? num(isMag ? pb.matkPct : pb.atkPct, 0) : 0);
    const effectiveAtk = Math.max(120, flatOff * (1 + offPct / 100));

    // Core skill rotation DPS factor from ref/skills.json (supports overrideLoadout)
    let rotDpsFactor = 4.2;
    let elemVsMul = 1.0;
    let passiveBossDmgPct = pb ? num(pb.bossDmg, 0) : 0;
    let passiveSummonDmgPct = 0;
    let selfEngineSummonDmgPct = 0;
    let selfAllElemDmgPct = pb ? num(pb.allElemDmg, 0) : 0;
    let selfNeutralDmgPct = 0;
    let selfCritPct = pb ? num(pb.crit, 0) : 0;
    let selfCritDmgPct = pb ? num(pb.critDmg, 0) : 0;
    let selfOffPct = 0;
    const skById = STATE.normalizedCatalog && STATE.normalizedCatalog.skills && STATE.normalizedCatalog.skills.byId ? STATE.normalizedCatalog.skills.byId : null;
    const loadoutObj = isPlainObject(o.overrideLoadout) ? o.overrideLoadout : (hero && isPlainObject(hero.loadout) ? hero.loadout : {});
    const core = Array.isArray(loadoutObj.cores) ? loadoutObj.cores : (Array.isArray(loadoutObj.core) ? loadoutObj.core : []);
    const supports = Array.isArray(loadoutObj.supports) ? loadoutObj.supports : (Array.isArray(loadoutObj.support) ? loadoutObj.support : []);
    const passives = Array.isArray(loadoutObj.passives) ? loadoutObj.passives : (Array.isArray(loadoutObj.passive) ? loadoutObj.passive : []);
    const skLevels = isPlainObject(loadoutObj.levels) ? loadoutObj.levels : {};
    const targetElem = String(tp.element || '').trim().toLowerCase();
    const effCdr = eq.cdr + Math.min(30, effInt * 0.2) + (pb ? num(pb.cdr, 0) : 0);
    const cdrCapPct = Math.min(80, 60 + Math.min(20, eq.gemCdrCap));
    if (skById && core.length > 0) {
      let sum = 0;
      let valid = 0;
      let elemSum = 0;
      let elemCnt = 0;
      const cdrFrac = Math.min(cdrCapPct / 100, Math.max(0, effCdr / 100));
      for (let i = 0; i < core.length; i++) {
        const skId = String(core[i] || '').trim();
        const sk = skById[skId.toLowerCase()];
        if (!sk) continue;
        const maxLv = Math.max(1, num(sk.maxLevel, 5));
        const curLv = num(skLevels[skId], 0) > 0 ? Math.min(maxLv, num(skLevels[skId], maxLv)) : maxLv;
        const lvScale = 0.5 + 0.5 * (curLv / maxLv);
        const cd = Math.max(0.85, num(sk.cooldown, 2.5) * (1 - cdrFrac));
        sum += (Math.max(1, num(sk.multiplier, 2.2)) * lvScale * Math.max(1, num(sk.hits, 1))) / cd;
        valid++;
        const skEl = String(sk.element || '').trim().toLowerCase();
        if (skEl && targetElem && ELEMENT_VS_MULT[skEl] && ELEMENT_VS_MULT[skEl][targetElem] !== undefined) {
          elemSum += Math.max(0.25, ELEMENT_VS_MULT[skEl][targetElem]);
          elemCnt++;
        }
      }
      if (valid > 0) rotDpsFactor = Math.max(1.5, (sum / valid) * 1.45);
      if (elemCnt > 0) elemVsMul = Math.max(0.5, Math.min(2.0, elemSum / elemCnt));
    }
    const applySkillEffects = (skillList, isSelfEngine) => {
      if (!skById || !skillList.length) return;
      for (let pi = 0; pi < skillList.length; pi++) {
        const pid = String(skillList[pi] || '').trim();
        const psk = skById[pid.toLowerCase()];
        if (!psk || !Array.isArray(psk.effects)) continue;
        if (isSelfEngine && (psk.isPartyBuff || psk.scope === 'party') && pb) continue; // already applied via partyBuffs
        const plv = num(skLevels[pid], 0) > 0 ? num(skLevels[pid], 1) : num(psk.maxLevel, 5);
        for (let ei = 0; ei < psk.effects.length; ei++) {
          const ef = psk.effects[ei];
          const amt = ef.perLv * plv * 100;
          if (isBossMode && ef.stat === 'boss_dmg') passiveBossDmgPct += amt;
          else if (isBossMode && ef.stat === 'boss_dmg_por_membro') passiveBossDmgPct += amt * PARTY_SIZE;
          else if (ef.stat === 'summon_dmg') {
            if (isSelfEngine) selfEngineSummonDmgPct += amt;
            else passiveSummonDmgPct += amt;
          } else if (ef.stat === 'all_elem_dmg' || ef.stat === 'reproduce_flag') selfAllElemDmgPct += amt;
          else if (ef.stat === 'neutral_dmg') selfNeutralDmgPct += amt * 0.4;
          else if (ef.stat === 'crit') selfCritPct += ef.perLv * plv;
          else if (ef.stat === 'crit_dmg') selfCritDmgPct += amt;
          else if ((ef.stat === 'atk_pct' && !isMag) || (ef.stat === 'matk_pct' && isMag)) selfOffPct += amt;
        }
      }
    };
    applySkillEffects(passives, false);
    applySkillEffects(supports, true);

    const posAtk = Math.max(eq.shortAtk, eq.longAtk);
    const masteryPct = isMag ? eq.elemMastery + eq.magicDmg * 0.5 : eq.dotMastery * 0.6 + eq.dotDmg * 0.3 + eq.comboMastery * 0.35;
    // Real card & gem stats are already summed in eq; keep only a tiny slot tie-breaker when card-stripped
    const cardBonusMul = o.ignoreCards === true ? (1 + Math.min(20, eq.cardSlotsTotal) * 0.005) : 1.0;
    const gemBonusMul = 1.0;
    const aspdMul = 1 + Math.min(0.6, Math.max(-0.5, eq.aspdPct / 100)) * 0.45;
    const elemBonusMul = (1 + Math.max(0, eq.vsElemDmg) / 100) * (1 + Math.max(0, selfAllElemDmgPct + selfNeutralDmgPct) / 100);
    const critRateCap = Math.min(1.0, 0.80 + Math.min(0.20, eq.gemCritCap / 100));
    const critChance = Math.min(critRateCap, Math.max(0.05, (10 + effLuk * 0.34 + eq.crit + selfCritPct) / 100));
    // Official gamedata::De squared crit factor (E * E)
    const critE = 1 + critChance * (0.4 + Math.max(0, eq.critDmg + selfCritDmgPct) / 100);
    const critMul = critE * critE;
    const arch = evaluateHeroArchetype(hero, invMap);
    const archChanBonus = arch.id === 'alcateia' ? (eq.summonDmg / 6.3)
      : (arch.id === 'regencia' ? (eq.buffPot / 5.2)
      : (arch.id === 'letalidade' ? (eq.critDmg / 9.3)
      : (arch.id === 'harmonia' ? ((eq.elemMastery + eq.vsElemDmg) / 5.8)
      : (arch.id === 'encadear' ? ((eq.comboMastery + eq.comboDmg) / 5.0)
      : ((eq.guardMastery + eq.hpPct * 0.5) / 9.6)))));
    const archBaseW = (arch.active ? Math.min(5.51, (Math.min(100, arch.channelPct) / 100) * 0.35 + Math.max(0, archChanBonus) * 0.025) : 0) + num(eq.petArchetype, 0);
    const archMul = archBaseW > 0 ? (1 + archBaseW) * (1 + archBaseW) : 1.0;

    // Official Di()/kn(maxHp) summon survival uptime & squared summonDmg (W * W)
    const pbMaxHpPct = pb ? num(pb.maxHpPct, 0) : 0;
    const baseHeroHp = lv >= 100
      ? (1500 + lv * 105) * (1 + effVit * 0.01) * (hero.reborn !== false ? 1.25 : 1)
      : (40 + lv * 12 + effVit * 12) * (hero.reborn ? 1.25 : 1);
    const heroMaxHp = Math.max(5000, baseHeroHp * (1 + Math.max(-0.7, (eq.hpPct + pbMaxHpPct) / 100)) + eq.hpFlat);
    const homunSpecies = o.overrideHomunSpecies || (hero && isPlainObject(hero.loadout) && isPlainObject(hero.loadout.companion) && isPlainObject(hero.loadout.companion.homun) ? String(hero.loadout.companion.homun.species || '') : '');
    const homunLv = homunSpecies ? resolveHeroHomunLevel(hero, homunSpecies) : 0;
    const hasSummonSkill = passives.indexOf('GN_CALLHOMUN') >= 0 || core.indexOf('GN_SUMMONPLANT') >= 0;
    let summonMul = 1.0;
    if (homunLv >= 100 || hasSummonSkill) {
      const speciesBossBonus = isBossMode && homunSpecies === 'eleanor' ? 1.32 : ((mode === 'abismo' || mode === 'torre') && homunSpecies === 'bayeri' ? 1.18 : 1.0);
      const plantBoost = core.indexOf('GN_SUMMONPLANT') >= 0 ? 0.14 : 0;
      const baseSummon = (homunLv >= 100 ? 0.14 + ((homunLv - 100) / 130) * 0.20 : 0.10) * speciesBossBonus + plantBoost;
      let knUptime = 1.0;
      if (isBossMode) {
        const petMaxHp = heroMaxHp * 0.55;
        const bossHitRate = 8000 * (1 - Math.min(0.6, (eq.dmgRed + eq.redGeral) / 100)) * 0.45;
        const petRatio = petMaxHp / Math.max(1, bossHitRate);
        knUptime = Math.max(0.15, Math.min(1.0, petRatio / (petRatio + 6.0)));
      }
      const sumW = 1 + Math.max(0, eq.summonDmg + passiveSummonDmgPct + selfEngineSummonDmgPct) / 100;
      summonMul = 1 + baseSummon * knUptime * sumW * sumW;
    }

    const targetDef = Math.max(0, num(isMag ? tp.mdef : tp.def, 180));
    const pbPierce = pb ? num(isMag ? (pb.defPierce + pb.mdefPierce) : pb.defPierce, 0) : 0;
    const pierceCap = Math.min(100, 85 + Math.min(15, isMag ? eq.gemDefPierceCap + eq.gemMdefPierceCap : eq.gemDefPierceCap));
    const pierce = Math.min(pierceCap, Math.max(0, (isMag ? eq.mdefPierce : eq.defPierce) + pbPierce));
    const defMit = 1 / (1 + (targetDef * (1 - pierce / 100)) / 300);

    const roleMul = role === 'dps' ? 2.4 : (role === 'support' ? 0.52 : 0.42);
    const wbMul = (mode === 'wb_morroc' || mode === 'wb_freya') ? 1.35 : 1.0;
    const rawDps = effectiveAtk * (1 + selfOffPct / 100) * rotDpsFactor * elemVsMul * elemBonusMul * aspdMul * (1 + eq.skillAtkPct / 100) * (1 + (eq.bossDmg + passiveBossDmgPct) / 100) * (1 + eq.raceDmg / 100) * (1 + eq.sizeDmg / 100) * (1 + posAtk / 100) * (1 + masteryPct / 100) * cardBonusMul * gemBonusMul * critMul * archMul * summonMul * defMit * roleMul * wbMul;
    return Math.max(1, Math.round(rawDps * (1 + Math.min(0, heroIdx))));
  }

  function evaluateTeamDps(save, members, invMap, mode, opts) {
    const o = opts || {};
    const tp = o.targetProfile || BOSS_PROFILES[mode] || BOSS_PROFILES.wb_morroc;
    const ovEqMap = o.overrideEquipByHeroId || null;
    const ovGmMap = o.overrideGemsByHeroId || null;
    const ovCardMap = o.overrideCardsByHeroId || null;
    const ovLoadMap = o.overrideLoadoutByHeroId || null;
    const ovHomunMap = o.overrideHomunByHeroId || null;
    const ignoreCards = o.ignoreCards === true;
    const skById = STATE.normalizedCatalog && STATE.normalizedCatalog.skills && STATE.normalizedCatalog.skills.byId ? STATE.normalizedCatalog.skills.byId : null;

    // Aggregate official zn(support)-scaled partyBuffs from party-scoped ENGINE skills
    const partyBuffs = {
      atkPct: 0, matkPct: 0, str: 0, int: 0, dex: 0, vit: 0, agi: 0, luk: 0,
      crit: 0, critDmg: 0, allElemDmg: 0, maxHpPct: 0, defPierce: 0, mdefPierce: 0, cdr: 0, bossDmg: 0,
    };
    let totalSupportAmp = 0;
    for (let mi = 0; mi < members.length; mi++) {
      const m = members[mi];
      if (m.role !== 'support') continue;
      const ovEq = ovEqMap && ovEqMap[m.heroId] ? ovEqMap[m.heroId] : null;
      const ovGm = ovGmMap && ovGmMap[m.heroId] ? ovGmMap[m.heroId] : null;
      const ovCd = ovCardMap && ovCardMap[m.heroId] ? ovCardMap[m.heroId] : null;
      const ovLd = ovLoadMap && ovLoadMap[m.heroId] ? ovLoadMap[m.heroId] : null;
      const eq = collectHeroEquipmentStats(m.hero, invMap, ovEq, ovGm, tp, save, ovCd, { ignoreCards });
      const ld = ovLd || (m.hero && isPlainObject(m.hero.loadout) ? m.hero.loadout : {});
      const sups = Array.isArray(ld.supports) ? ld.supports : (Array.isArray(ld.support) ? ld.support : []);
      const pas = Array.isArray(ld.passives) ? ld.passives : (Array.isArray(ld.passive) ? ld.passive : []);
      const lvs = isPlainObject(ld.levels) ? ld.levels : {};
      let passiveBuffPot = 0;
      if (skById) {
        for (let pi = 0; pi < pas.length; pi++) {
          const psk = skById[String(pas[pi] || '').trim().toLowerCase()];
          if (!psk || !Array.isArray(psk.effects)) continue;
          const plv = num(lvs[pas[pi]], 0) > 0 ? num(lvs[pas[pi]], 5) : num(psk.maxLevel, 5);
          for (let ei = 0; ei < psk.effects.length; ei++) {
            if (psk.effects[ei].stat === 'buff_potency') passiveBuffPot += psk.effects[ei].perLv * plv;
          }
        }
      }
      const znCaster = 1 + Math.max(0, passiveBuffPot) + Math.max(0, eq.buffPot / 100);
      let contrib = 0;
      if (skById) {
        for (let si = 0; si < sups.length; si++) {
          const sk = skById[String(sups[si] || '').trim().toLowerCase()];
          if (!sk || (!sk.isPartyBuff && sk.scope !== 'party')) continue;
          const lv = num(lvs[sups[si]], 0) > 0 ? num(lvs[sups[si]], 5) : num(sk.maxLevel, 5);
          if (Array.isArray(sk.effects) && sk.effects.length > 0) {
            for (let ei = 0; ei < sk.effects.length; ei++) {
              const ef = sk.effects[ei];
              const v = ef.perLv * lv * znCaster;
              if (ef.stat === 'atk_pct') { partyBuffs.atkPct += v * 100; contrib += v; }
              else if (ef.stat === 'matk_pct') { partyBuffs.matkPct += v * 100; contrib += v; }
              else if (ef.stat === 'str') { partyBuffs.str += v; contrib += v / 120; }
              else if (ef.stat === 'int') { partyBuffs.int += v; contrib += v / 120; }
              else if (ef.stat === 'dex') { partyBuffs.dex += v; contrib += v / 120; }
              else if (ef.stat === 'vit') { partyBuffs.vit += v; }
              else if (ef.stat === 'agi') { partyBuffs.agi += v; }
              else if (ef.stat === 'luk') { partyBuffs.luk += v; }
              else if (ef.stat === 'crit') { partyBuffs.crit += v; contrib += v * 0.012; }
              else if (ef.stat === 'crit_dmg') { partyBuffs.critDmg += v * 100; contrib += v * 1.1; }
              else if (ef.stat === 'all_elem_dmg' || ef.stat === 'reproduce_flag') { partyBuffs.allElemDmg += v * 100; contrib += v; }
              else if (ef.stat === 'max_hp_pct') { partyBuffs.maxHpPct += v * 100; contrib += v * 0.25; }
              else if (ef.stat === 'def_pierce_buff') { partyBuffs.defPierce += v * 100; contrib += v * 0.5; }
              else if (ef.stat === 'mdef_pierce_buff') { partyBuffs.mdefPierce += v * 100; contrib += v * 0.5; }
              else if (ef.stat === 'cdr_pct') { partyBuffs.cdr += v * 100; contrib += v * 0.5; }
              else if (ef.stat === 'boss_dmg') { partyBuffs.bossDmg += v * 100; contrib += v; }
            }
          } else {
            contrib += 0.14 * znCaster;
          }
        }
      }
      totalSupportAmp += (mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss') ? contrib : contrib * 0.72;
    }

    let modeDps = 0;
    const byHeroId = Object.create(null);
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      const ovEq = ovEqMap && ovEqMap[m.heroId] ? ovEqMap[m.heroId] : null;
      const ovGm = ovGmMap && ovGmMap[m.heroId] ? ovGmMap[m.heroId] : null;
      const ovCd = ovCardMap && ovCardMap[m.heroId] ? ovCardMap[m.heroId] : null;
      const ovLd = ovLoadMap && ovLoadMap[m.heroId] ? ovLoadMap[m.heroId] : null;
      const ovHm = ovHomunMap && ovHomunMap[m.heroId] ? ovHomunMap[m.heroId] : '';
      const eff = estimateHeroDps(m.hero, m.heroIndex, invMap, mode, {
        overrideEquipBySlot: ovEq, overrideGemsBySlot: ovGm, overrideCardsBySlot: ovCd,
        overrideLoadout: ovLd, overrideHomunSpecies: ovHm, targetProfile: tp, save,
        partyBuffs, ignoreCards,
      });
      byHeroId[m.heroId] = eff;
      modeDps += eff;
    }
    const partyMul = 1 + Math.max(0, totalSupportAmp);
    return { modeDps: Math.max(1, modeDps), byHeroId, partyMul, partyBuffs };
  }

  function analyzeEquipOptimizations(save, opts) {
    const o = opts || {};
    const invMap = flushInventoryIndexSync(save);
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const targetSet = Array.isArray(o.heroIndices) && o.heroIndices.length ? new Set(o.heroIndices) : null;
    const mode = VALID_MODES.indexOf(o.mode) >= 0 ? o.mode : getMode();
    const tp = o.targetProfile || BOSS_PROFILES[mode] || BOSS_PROFILES.wb_morroc;
    const ovLoadByHero = o.overrideLoadoutByHeroId || null;
    const ovHomunByHero = o.overrideHomunByHeroId || null;
    const reservedUids = new Set();

    const equippedUids = new Set();
    for (let h = 0; h < heroes.length; h++) {
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const eq = resolveEquipEntry(heroes[h], CANONICAL_EQUIP_SLOTS[s], invMap);
        if (eq.uid) equippedUids.add(eq.uid);
      }
    }

    const freeBySlot = Object.create(null);
    CANONICAL_EQUIP_SLOTS.forEach((sk) => { freeBySlot[sk] = []; });
    const seen = new Set();

    invMap.forEach((meta, uid) => {
      if (equippedUids.has(uid) || seen.has(uid)) return;
      if (meta.category !== 'equip' || !meta.slot || !classifyEquipSwapSafety(meta.item).eligible) return;
      seen.add(uid);
      if (meta.slot === 'acc1' || meta.slot === 'acc2') {
        freeBySlot.acc1.push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '', fromHeroIndex: -1 });
        freeBySlot.acc2.push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '', fromHeroIndex: -1 });
      } else if (freeBySlot[meta.slot]) {
        freeBySlot[meta.slot].push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '', fromHeroIndex: -1 });
      }
    });

    if (targetSet) {
      for (let bh = 0; bh < heroes.length; bh++) {
        if (targetSet.has(bh)) continue;
        const bHero = heroes[bh];
        if (!bHero || !isPlainObject(bHero.equip)) continue;
        const bName = getHeroName(bHero, bh);
        for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
          const sk = CANONICAL_EQUIP_SLOTS[s];
          const bCur = resolveEquipEntry(bHero, sk, invMap);
          if (!bCur.item || !bCur.uid || seen.has(bCur.uid)) continue;
          if (!classifyEquipSwapSafety(bCur.item).eligible) continue;
          seen.add(bCur.uid);
          if (sk === 'acc1' || sk === 'acc2') {
            freeBySlot.acc1.push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName, fromHeroIndex: bh });
            freeBySlot.acc2.push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName, fromHeroIndex: bh });
          } else {
            freeBySlot[sk].push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName, fromHeroIndex: bh });
          }
        }
      }
    }

    const quickRank = (x) => {
      const m = resolveItemWeaponMeta(x.item);
      const rar = RARITY_SCORE_BONUS[m.rarity] || 0;
      const fxCount = (m.effects ? Object.keys(m.effects).length : 0) + (m.refineFx ? Object.keys(m.refineFx).length * 2 : 0);
      const catSt = m.catalogStats || {};
      const baseAtk = num((x.item.stats && (x.item.stats.atk || x.item.stats.matk || x.item.stats.def)) || x.item.atk || x.item.matk || x.item.def || catSt.atk || catSt.matk || catSt.def, 0);
      return getItemRefine(x.item) * 18 + getItemAwakening(x.item) * 30 + rar + fxCount * 22 + baseAtk;
    };
    Object.keys(freeBySlot).forEach((sk) => {
      freeBySlot[sk].sort((a, b) => quickRank(b) - quickRank(a));
      if (freeBySlot[sk].length > 256) freeBySlot[sk] = freeBySlot[sk].slice(0, 256);
    });

    const activeMembers = Array.isArray(o.members) && o.members.length > 0
      ? o.members
      : heroes.map((hero, idx) => ({ heroIndex: idx, heroId: getHeroId(hero, idx), name: getHeroName(hero, idx), role: getHeroRole(hero), hero }))
          .filter((m) => !targetSet || targetSet.has(m.heroIndex));

    const roleOrder = { dps: 0, support: 1, tank: 2 };
    const orderedMembers = activeMembers.slice().sort((a, b) => (roleOrder[a.role] ?? 1) - (roleOrder[b.role] ?? 1));
    const rollingEquipByHeroId = Object.create(null);
    const candidates = [];

    for (let mi = 0; mi < orderedMembers.length; mi++) {
      const mem = orderedMembers[mi];
      const h = mem.heroIndex;
      const hero = mem.hero;
      if (!hero || typeof hero !== 'object') continue;
      const heroId = mem.heroId;
      const heroName = mem.name;
      const heroOwnUids = new Set();
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const eqOwn = resolveEquipEntry(hero, CANONICAL_EQUIP_SLOTS[s], invMap);
        if (eqOwn.uid) heroOwnUids.add(eqOwn.uid);
      }
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const cur = resolveEquipEntry(hero, slot, invMap);
        if (cur.item && !classifyEquipSwapSafety(cur.item).eligible) continue;
        const pool = freeBySlot[slot] || [];
        const shortlist = [];
        let checked = 0;
        for (let i = 0; i < pool.length && checked < 64; i++) {
          const cand = pool[i];
          if (reservedUids.has(cand.uid) || heroOwnUids.has(cand.uid) || cand.fromHeroIndex === h) continue;
          if (!canHeroEquipItem(hero, cand.item, slot, invMap).ok) continue;
          checked++;
          shortlist.push({ cand, preScore: scoreItemForHero(hero, cand.item, slot, invMap, { ignoreCards: true }) });
        }
        if (shortlist.length === 0) continue;
        shortlist.sort((a, b) => b.preScore - a.preScore);
        const topCands = shortlist.slice(0, 16);

        // Rank shortlisted candidates by ACTUAL evaluateTeamDps CARD-STRIPPED so old cards never bias base gear choice
        const baseDps = evaluateTeamDps(save, activeMembers, invMap, mode, {
          targetProfile: tp, overrideEquipByHeroId: rollingEquipByHeroId,
          overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero, ignoreCards: true,
        }).modeDps;
        const minAcceptDps = cur.item ? baseDps * 1.003 : baseDps;
        let best = null;
        for (let ti = 0; ti < topCands.length; ti++) {
          const cand = topCands[ti].cand;
          const prevHeroOv = rollingEquipByHeroId[heroId];
          const nextHeroOv = Object.assign({}, prevHeroOv || {});
          nextHeroOv[slot] = cand.item;
          rollingEquipByHeroId[heroId] = nextHeroOv;
          const trialDps = evaluateTeamDps(save, activeMembers, invMap, mode, {
            targetProfile: tp, overrideEquipByHeroId: rollingEquipByHeroId,
            overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero, ignoreCards: true,
          }).modeDps;
          if (prevHeroOv) rollingEquipByHeroId[heroId] = prevHeroOv;
          else delete rollingEquipByHeroId[heroId];
          if (trialDps > minAcceptDps && (!best || trialDps > best.trialDps)) {
            best = { cand, trialDps };
          }
        }
        if (!best) continue;
        if (!rollingEquipByHeroId[heroId]) rollingEquipByHeroId[heroId] = Object.create(null);
        rollingEquipByHeroId[heroId][slot] = best.cand.item;
        reservedUids.add(best.cand.uid);
        heroOwnUids.add(best.cand.uid);
        // Return displaced piece to freeBySlot so later party members can reuse it if it boosts team DPS
        if (cur.item && cur.uid && classifyEquipSwapSafety(cur.item).eligible) {
          const retEntry = { uid: cur.uid, item: cur.item, slot, fromHeroName: heroName, fromHeroIndex: h };
          if (slot === 'acc1' || slot === 'acc2') {
            freeBySlot.acc1.push(retEntry);
            freeBySlot.acc2.push(retEntry);
          } else {
            freeBySlot[slot].push(retEntry);
          }
        }
        const dpsDelta = Math.max(100, Math.round(best.trialDps - baseDps));
        candidates.push({
          id: `${h}:${slot}:${cur.uid || 'empty'}:${best.cand.uid}`,
          category: 'equip',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: slot,
          fromUid: cur.uid || null,
          fromLabel: formatItemLabel(cur.item, { showStars: true }),
          toUid: best.cand.uid,
          toItemId: getItemDefId(best.cand.item),
          fromHeroName: best.cand.fromHeroName || '',
          toLabel: `${formatItemLabel(best.cand.item, { showStars: true })}${best.cand.fromHeroName ? ` (${best.cand.fromHeroName})` : ''}`,
          estimatedDpsDelta: dpsDelta,
          originPt: best.cand.fromHeroName ? `tirar de ${best.cand.fromHeroName}` : 'da bolsa',
          originEn: best.cand.fromHeroName ? `take from ${best.cand.fromHeroName}` : 'from bag',
          costZeny: 0,
        });
      }
    }

    // Pass 2: cross-party pairwise swaps (e.g. moving buffPotency gear onto best buffer or crit boots onto DPS)
    const getEffPiece = (mem, slotKey) => {
      const ov = rollingEquipByHeroId[mem.heroId];
      if (ov && ov[slotKey] !== undefined) return ov[slotKey];
      return resolveEquipEntry(mem.hero, slotKey, invMap).item;
    };
    const uidOriginHero = new Map();
    for (let h = 0; h < heroes.length; h++) {
      const hn = getHeroName(heroes[h], h);
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const eq = resolveEquipEntry(heroes[h], CANONICAL_EQUIP_SLOTS[s], invMap);
        if (eq.uid) uidOriginHero.set(eq.uid, hn);
      }
    }
    const deltaByKey = new Map();
    candidates.forEach((c) => deltaByKey.set(`${c.heroId}:${c.slotKey}:${c.toUid}`, c.estimatedDpsDelta));

    for (let iter = 0; iter < 2; iter++) {
      let swappedThisIter = false;
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        for (let i = 0; i < orderedMembers.length; i++) {
          for (let j = i + 1; j < orderedMembers.length; j++) {
            const mA = orderedMembers[i];
            const mB = orderedMembers[j];
            const itemA = getEffPiece(mA, slot);
            const itemB = getEffPiece(mB, slot);
            const uidA = itemA ? getItemUid(itemA) : '';
            const uidB = itemB ? getItemUid(itemB) : '';
            if (uidA === uidB || (!itemA && !itemB)) continue;
            if (itemA && (!classifyEquipSwapSafety(itemA).eligible || !canHeroEquipItem(mB.hero, itemA, slot, invMap).ok)) continue;
            if (itemB && (!classifyEquipSwapSafety(itemB).eligible || !canHeroEquipItem(mA.hero, itemB, slot, invMap).ok)) continue;
            const baseDps = evaluateTeamDps(save, activeMembers, invMap, mode, {
              targetProfile: tp, overrideEquipByHeroId: rollingEquipByHeroId,
              overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero, ignoreCards: true,
            }).modeDps;
            const prevA = rollingEquipByHeroId[mA.heroId];
            const prevB = rollingEquipByHeroId[mB.heroId];
            const nextA = Object.assign({}, prevA || {});
            const nextB = Object.assign({}, prevB || {});
            nextA[slot] = itemB || null;
            nextB[slot] = itemA || null;
            rollingEquipByHeroId[mA.heroId] = nextA;
            rollingEquipByHeroId[mB.heroId] = nextB;
            const trialDps = evaluateTeamDps(save, activeMembers, invMap, mode, {
              targetProfile: tp, overrideEquipByHeroId: rollingEquipByHeroId,
              overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero, ignoreCards: true,
            }).modeDps;
            if (trialDps > baseDps * 1.003) {
              swappedThisIter = true;
              const dlt = Math.max(100, Math.round(trialDps - baseDps));
              if (uidB) deltaByKey.set(`${mA.heroId}:${slot}:${uidB}`, dlt);
              if (uidA) deltaByKey.set(`${mB.heroId}:${slot}:${uidA}`, dlt);
            } else {
              if (prevA) rollingEquipByHeroId[mA.heroId] = prevA;
              else delete rollingEquipByHeroId[mA.heroId];
              if (prevB) rollingEquipByHeroId[mB.heroId] = prevB;
              else delete rollingEquipByHeroId[mB.heroId];
            }
          }
        }
      }
      if (!swappedThisIter) break;
    }

    // Derive final deduplicated candidates directly from rollingEquipByHeroId vs initial equip (zero stale/duplicate UIDs)
    const finalCandidates = [];
    const emittedUids = new Set();
    for (let mi = 0; mi < orderedMembers.length; mi++) {
      const mem = orderedMembers[mi];
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const orig = resolveEquipEntry(mem.hero, slot, invMap);
        const finItem = getEffPiece(mem, slot);
        if (!finItem) continue;
        const finUid = getItemUid(finItem);
        if (!finUid || finUid === (orig.uid || '') || emittedUids.has(finUid)) continue;
        emittedUids.add(finUid);
        const fromHeroName = uidOriginHero.get(finUid) || '';
        const estDelta = deltaByKey.get(`${mem.heroId}:${slot}:${finUid}`) || 100;
        finalCandidates.push({
          id: `${mem.heroIndex}:${slot}:${orig.uid || 'empty'}:${finUid}`,
          category: 'equip',
          heroIndex: mem.heroIndex,
          heroId: mem.heroId,
          heroName: mem.name,
          slotKey: slot,
          fromUid: orig.uid || null,
          fromLabel: formatItemLabel(orig.item, { showStars: true }),
          toUid: finUid,
          toItemId: getItemDefId(finItem),
          fromHeroName,
          toLabel: `${formatItemLabel(finItem, { showStars: true })}${fromHeroName ? ` (${fromHeroName})` : ''}`,
          estimatedDpsDelta: estDelta,
          originPt: fromHeroName ? `tirar de ${fromHeroName}` : 'da bolsa',
          originEn: fromHeroName ? `take from ${fromHeroName}` : 'from bag',
          costZeny: 0,
        });
      }
    }
    return { candidates: finalCandidates };
  }

  function planCardSwapsForTeam(save, members, equipSwaps, mode, targetProfile, opts) {
    const o = opts || {};
    const s = save || {};
    const heroes = Array.isArray(s.heroes) ? s.heroes : [];
    const inv = Array.isArray(s.inventory) ? s.inventory : [];
    const invMap = flushInventoryIndexSync(s);
    const bazarSet = extractActiveBazarUidSet(s, STATE.gameModuleCache);
    const swaps = Array.isArray(equipSwaps) ? equipSwaps : [];
    const tp = targetProfile || BOSS_PROFILES[mode] || BOSS_PROFILES.wb_morroc;
    const tElem = String(tp.element || '').toLowerCase();
    const isBossMode = mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss' || mode === 'covil';
    const ovLoadByHero = o.overrideLoadoutByHeroId || null;
    const ovHomunByHero = o.overrideHomunByHeroId || null;
    const skById = STATE.normalizedCatalog && STATE.normalizedCatalog.skills && STATE.normalizedCatalog.skills.byId ? STATE.normalizedCatalog.skills.byId : null;

    const equippedUids = new Set();
    for (let h = 0; h < heroes.length; h++) {
      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const eq = resolveEquipEntry(heroes[h], CANONICAL_EQUIP_SLOTS[si], invMap);
        if (eq.uid) equippedUids.add(eq.uid);
      }
    }

    // Build deduplicated pool from ALL 4 safe sources:
    // 1) Loose cards in inventory
    // 2) Cards socketed inside unequipped gear sitting in inventory
    // 3) Cards socketed on benched heroes' gear
    // 4) Cards socketed on active party members' gear (including swapped-off pieces)
    const pool = [];
    const seenInst = new Set();
    const pushCardInst = (instKey, uid, aegis, fromHeroName, fromPieceUid, fromSlotKey, cardSlot) => {
      if (!aegis || seenInst.has(instKey)) return;
      const stats = resolveCardStats(aegis);
      if (!stats) return;
      seenInst.add(instKey);
      pool.push({ instKey, uid, aegis, stats, fromHeroName, fromPieceUid, fromSlotKey, cardSlot: cardSlot || '', used: false });
    };

    for (let i = 0; i < inv.length; i++) {
      const it = inv[i];
      if (!it || typeof it !== 'object') continue;
      if (!classifyEquipSwapSafety(it, bazarSet).eligible) continue;
      const inf = inferItemSlotAndKind(it);
      if (inf.category === 'card') {
        const uid = getItemUid(it);
        pushCardInst(`loose:${uid || i}`, uid, getItemDefId(it), '', '', '', String(it.slot || it.loc || ''));
      } else if (inf.category === 'equip' && Array.isArray(it.cards) && it.cards.length > 0) {
        const pUid = getItemUid(it);
        if (!pUid || equippedUids.has(pUid)) continue;
        for (let ci = 0; ci < it.cards.length; ci++) {
          const cd = it.cards[ci];
          const aegis = typeof cd === 'string' ? cd : getItemDefId(cd);
          pushCardInst(`sock:${pUid}:${ci}`, getItemUid(cd), aegis, 'bolsa', pUid, inf.slot || '', '');
        }
      }
    }

    for (let h = 0; h < heroes.length; h++) {
      const bh = heroes[h];
      const eq = bh && isPlainObject(bh.equip) ? bh.equip : {};
      const bName = getHeroName(bh, h);
      Object.keys(eq).forEach((sk) => {
        const piece = eq[sk];
        if (!piece || typeof piece !== 'object' || !Array.isArray(piece.cards) || !piece.cards.length) return;
        if (!classifyEquipSwapSafety(piece, bazarSet).eligible) return;
        const pUid = getItemUid(piece);
        if (!pUid) return;
        const normSk = normalizeSlotKey(sk) || sk;
        for (let ci = 0; ci < piece.cards.length; ci++) {
          const cd = piece.cards[ci];
          const aegis = typeof cd === 'string' ? cd : getItemDefId(cd);
          pushCardInst(`sock:${pUid}:${ci}`, getItemUid(cd), aegis, bName, pUid, normSk, '');
        }
      });
    }

    const isHeroSummoner = (mem) => {
      const ld = (ovLoadByHero && ovLoadByHero[mem.heroId]) || (mem.hero && isPlainObject(mem.hero.loadout) ? mem.hero.loadout : {});
      const cores = Array.isArray(ld.cores) ? ld.cores : [];
      const pas = Array.isArray(ld.passives) ? ld.passives : [];
      const hasHomun = !!(mem.hero && isPlainObject(mem.hero.loadout) && isPlainObject(mem.hero.loadout.companion) && isPlainObject(mem.hero.loadout.companion.homun) && mem.hero.loadout.companion.homun.species);
      return hasHomun || cores.indexOf('GN_SUMMONPLANT') >= 0 || pas.indexOf('GN_CALLHOMUN') >= 0;
    };

    const scoreCard = (cardStats, hero, role, isMag, summonerFlag) => {
      if (!cardStats) return 0;
      const w = ROLE_WEIGHTS[role] || ROLE_WEIGHTS.dps;
      let sc = scoreEffectMapForHero(cardStats, w, role, isMag);
      if (isBossMode && tp.race && cardStats[`raca_${String(tp.race).toLowerCase()}`]) sc += cardStats[`raca_${String(tp.race).toLowerCase()}`] * (role === 'dps' ? 32 : 4);
      if (isBossMode && tp.size && cardStats[`tam_${String(tp.size).toLowerCase()}`]) sc += cardStats[`tam_${String(tp.size).toLowerCase()}`] * (role === 'dps' ? 28 : 4);
      if (tElem && (cardStats[`vs_${tElem}`] || cardStats[`ele_${tElem}`])) sc += num(cardStats[`vs_${tElem}`] || cardStats[`ele_${tElem}`], 0) * (role === 'dps' ? 28 : 4);
      if (role === 'dps') {
        sc += num(cardStats.critdmg, 0) * 18 + num(cardStats.crit, 0) * 14 + num(cardStats.bossdmg, 0) * 20;
        if (summonerFlag) sc += num(cardStats.summondmg, 0) * 42 + num(cardStats.hppct, 0) * 14;
      }
      if (role === 'support') sc += num(cardStats.buffpotency, 0) * 65 + num(cardStats.cdr, 0) * 20;
      return sc;
    };

    const supportBuffScore = (mem) => {
      const ld = (ovLoadByHero && ovLoadByHero[mem.heroId]) || (mem.hero && isPlainObject(mem.hero.loadout) ? mem.hero.loadout : {});
      const sups = Array.isArray(ld.supports) ? ld.supports : [];
      let pts = sups.length;
      if (skById) {
        for (let si = 0; si < sups.length; si++) {
          const sk = skById[String(sups[si] || '').trim().toLowerCase()];
          if (sk && (sk.isPartyBuff || sk.scope === 'party')) pts += 10;
        }
      }
      return pts;
    };

    const ovEqByHero = Object.create(null);
    for (let si = 0; si < swaps.length; si++) {
      const sw = swaps[si];
      const meta = invMap.get(String(sw.toUid));
      if (!meta) continue;
      if (!ovEqByHero[sw.heroId]) ovEqByHero[sw.heroId] = Object.create(null);
      ovEqByHero[sw.heroId][sw.slotKey] = meta.item;
    }

    const roleOrder = { dps: 0, support: 1, tank: 2 };
    const ordered = (members || []).slice().sort((a, b) => {
      const ra = roleOrder[a.role] ?? 1;
      const rb = roleOrder[b.role] ?? 1;
      if (ra !== rb) return ra - rb;
      if (a.role === 'support') return supportBuffScore(b) - supportBuffScore(a);
      return 0;
    });
    const liberar = [];
    const cardSwaps = [];
    const byHeroSlot = Object.create(null);
    const rollingCards = Object.create(null);

    for (let mi = 0; mi < ordered.length; mi++) {
      const mem = ordered[mi];
      const hero = mem.hero;
      const role = mem.role;
      const isMag = isHeroMagicOriented(hero);
      const summonerFlag = isHeroSummoner(mem);
      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const sk = CANONICAL_EQUIP_SLOTS[si];
        const eqSw = swaps.find((x) => x.heroId === mem.heroId && x.slotKey === sk);
        const piece = eqSw && invMap.has(String(eqSw.toUid)) ? invMap.get(String(eqSw.toUid)).item : resolveEquipEntry(hero, sk, invMap).item;
        if (!piece || typeof piece !== 'object') continue;
        const pieceUid = getItemUid(piece);
        if (!pieceUid || !classifyEquipSwapSafety(piece, bazarSet).eligible) continue;
        const curCards = (Array.isArray(piece.cards) ? piece.cards : []).filter(Boolean).map((c) => (typeof c === 'string' ? c : getItemDefId(c)));
        const catHit = lookupCatalogItem(piece);
        const maxCards = Math.max(curCards.length, Math.round(num(piece.slots !== undefined ? piece.slots : (catHit ? catHit.maxCards : 0), 0)));
        if (maxCards <= 0) continue;

        const aliveOnPiece = pool.filter((pc) => pc.fromPieceUid === pieceUid && !pc.used);
        const slotKept = new Array(maxCards).fill(null);
        for (let ci = 0; ci < Math.min(maxCards, curCards.length); ci++) {
          const matchIdx = aliveOnPiece.findIndex((pc) => pc.aegis === curCards[ci] && !slotKept.includes(pc));
          if (matchIdx >= 0) slotKept[ci] = aliveOnPiece[matchIdx];
        }

        const nextCards = slotKept.map((x) => (x ? x.aegis : ''));
        const toAdd = [];
        const toRemove = [];
        const origins = [];
        let changed = false;

        for (let ci = 0; ci < maxCards; ci++) {
          const kept = slotKept[ci];
          const keptPre = kept ? scoreCard(kept.stats, hero, role, isMag, summonerFlag) : 0;
          const shortlist = [];
          const seenAegis = new Set();
          for (let pi = 0; pi < pool.length; pi++) {
            const pc = pool[pi];
            if (pc.used || pc.fromPieceUid === pieceUid) continue;
            if (!isCardCompatibleWithSlot({ aegis: pc.aegis, slot: pc.cardSlot || '', fromSlotKey: pc.fromSlotKey || '' }, sk)) continue;
            if (seenAegis.has(pc.aegis)) continue;
            seenAegis.add(pc.aegis);
            shortlist.push({ pc, sc: scoreCard(pc.stats, hero, role, isMag, summonerFlag) });
          }
          shortlist.sort((a, b) => b.sc - a.sc);
          const topList = shortlist.slice(0, 10);

          let best = null;
          let bestDps = 0;
          if (topList.length > 0) {
            if (!rollingCards[mem.heroId]) rollingCards[mem.heroId] = Object.create(null);
            const trialBase = nextCards.slice();
            trialBase[ci] = kept ? kept.aegis : '';
            rollingCards[mem.heroId][sk] = trialBase.filter(Boolean);
            const keptDps = evaluateTeamDps(s, members, invMap, mode, {
              targetProfile: tp, overrideEquipByHeroId: ovEqByHero,
              overrideCardsByHeroId: rollingCards, overrideLoadoutByHeroId: ovLoadByHero,
              overrideHomunByHeroId: ovHomunByHero,
            }).modeDps;
            if (!kept) {
              // Empty slot: fill with best compatible non-negative card (tie-break by role card score so supports never stay empty)
              let bestPre = -Infinity;
              bestDps = -1;
              for (let ti = 0; ti < topList.length; ti++) {
                const cand = topList[ti].pc;
                const candSc = topList[ti].sc;
                const trialArr = nextCards.slice();
                trialArr[ci] = cand.aegis;
                rollingCards[mem.heroId][sk] = trialArr.filter(Boolean);
                const tDps = evaluateTeamDps(s, members, invMap, mode, {
                  targetProfile: tp, overrideEquipByHeroId: ovEqByHero,
                  overrideCardsByHeroId: rollingCards, overrideLoadoutByHeroId: ovLoadByHero,
                  overrideHomunByHeroId: ovHomunByHero,
                }).modeDps;
                if (tDps < keptDps * 0.999) continue;
                if (!best || tDps > bestDps + 0.5 || (Math.abs(tDps - bestDps) <= 0.5 && candSc > bestPre)) {
                  bestDps = tDps;
                  bestPre = candSc;
                  best = cand;
                }
              }
            } else {
              const thresholdDps = keptDps * 1.001;
              bestDps = thresholdDps;
              for (let ti = 0; ti < topList.length; ti++) {
                const cand = topList[ti].pc;
                const trialArr = nextCards.slice();
                trialArr[ci] = cand.aegis;
                rollingCards[mem.heroId][sk] = trialArr.filter(Boolean);
                const tDps = evaluateTeamDps(s, members, invMap, mode, {
                  targetProfile: tp, overrideEquipByHeroId: ovEqByHero,
                  overrideCardsByHeroId: rollingCards, overrideLoadoutByHeroId: ovLoadByHero,
                  overrideHomunByHeroId: ovHomunByHero,
                }).modeDps;
                if (tDps > bestDps) {
                  bestDps = tDps;
                  best = cand;
                }
              }
            }
          }

          if (best) {
            best.used = true;
            nextCards[ci] = best.aegis;
            changed = true;
            if (curCards[ci]) toRemove.push(curCards[ci]);
            toAdd.push(best.aegis);
            origins.push(best.fromHeroName || 'bolsa');
            if (best.fromPieceUid) {
              liberar.push({ uid: best.fromPieceUid, carta: best.aegis, fromHeroName: best.fromHeroName, fromSlotKey: best.fromSlotKey });
            }
          } else if (kept) {
            kept.used = true;
            nextCards[ci] = kept.aegis;
          } else if (curCards[ci]) {
            changed = true;
            toRemove.push(curCards[ci]);
          }
          if (!rollingCards[mem.heroId]) rollingCards[mem.heroId] = Object.create(null);
          rollingCards[mem.heroId][sk] = nextCards.filter(Boolean);
        }

        if (changed) {
          const finalCards = nextCards.filter(Boolean);
          if (!byHeroSlot[mem.heroId]) byHeroSlot[mem.heroId] = Object.create(null);
          byHeroSlot[mem.heroId][sk] = finalCards;
          const nonBagOrigins = origins.filter((oName) => oName && oName !== 'bolsa');
          cardSwaps.push({
            heroIndex: mem.heroIndex, heroId: mem.heroId, heroName: mem.name, slotKey: sk,
            pieceUid, pieceLabel: formatItemLabel(piece, { showStars: true }),
            fromCards: curCards, toCards: finalCards, toAdd, toRemove,
            originPt: nonBagOrigins.length ? `tirar de ${nonBagOrigins.join(', ')}` : 'da bolsa',
            originEn: nonBagOrigins.length ? `from ${nonBagOrigins.join(', ')}` : 'from bag',
          });
        }
      }
    }
    return { liberar, swaps: cardSwaps, byHeroSlot };
  }

  function optimizeHeroLoadoutForMode(hero, mode, targetProfile) {
    const skCat = STATE.normalizedCatalog && STATE.normalizedCatalog.skills && Array.isArray(STATE.normalizedCatalog.skills.entries)
      ? STATE.normalizedCatalog.skills.entries
      : [];
    const curLo = hero && isPlainObject(hero.loadout) ? hero.loadout : {};
    const curCores = Array.isArray(curLo.cores) ? curLo.cores.slice() : (Array.isArray(curLo.core) ? curLo.core.slice() : []);
    const curSups = Array.isArray(curLo.supports) ? curLo.supports.slice() : (Array.isArray(curLo.support) ? curLo.support.slice() : []);
    const curPass = Array.isArray(curLo.passives) ? curLo.passives.slice() : (Array.isArray(curLo.passive) ? curLo.passive.slice() : []);
    const curLevels = isPlainObject(curLo.levels) ? Object.assign({}, curLo.levels) : {};
    if (!hero || skCat.length === 0) {
      return { changed: false, cores: curCores, supports: curSups, passives: curPass, levels: curLevels, learn: [], summaryPt: '', summaryEn: '' };
    }

    const role = getHeroRole(hero);
    const isBossMode = mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss' || mode === 'covil';
    const baseLine = getHeroBaseLine(hero).toLowerCase();
    const ckParts = String(hero.classKey || '').split('|');
    const heroBranch = ckParts.length >= 2 ? ckParts[1].trim().toUpperCase() : '';
    const clsId = matchHeroClassId(hero);
    const class3Name = clsId ? clsId.toUpperCase().replace(/^GENETICIST$/, 'GENETIC').replace(/^MINSTREL_WANDERER$/, 'MINSTREL') : '';
    const freePts = Math.max(0, Math.round(num(hero.skillPoints !== undefined ? hero.skillPoints : hero.freeSkillPoints, 0)));
    const targetElem = String((targetProfile && targetProfile.element) || '').toLowerCase();

    const eligible = skCat.filter((sk) => {
      if (!sk || !sk.slot) return false;
      if (baseLine && String(sk.classId || '').toLowerCase() !== baseLine) return false;
      const sb = String(sk.branch || 'ALL').trim().toUpperCase();
      if (sb !== 'ALL' && heroBranch && sb !== heroBranch) return false;
      if (sk.class3 && class3Name) {
        const s3 = String(sk.class3).toUpperCase();
        if (s3 !== class3Name && !(class3Name === 'MINSTREL' && s3 === 'WANDERER')) return false;
      }
      return true;
    });

    const isLearned = (id) => num(curLevels[id], 0) > 0 || curCores.indexOf(id) >= 0 || curSups.indexOf(id) >= 0 || curPass.indexOf(id) >= 0;
    const firstLvCost = (sk) => (Array.isArray(sk.costPerLv) && sk.costPerLv.length > 0 ? Math.max(1, num(sk.costPerLv[0], 1)) : 1);
    const nextLevels = Object.assign({}, curLevels);
    curCores.concat(curSups, curPass).forEach((id) => {
      if (num(nextLevels[id], 0) <= 0 && !Object.prototype.hasOwnProperty.call(curLevels, id)) nextLevels[id] = 1;
    });
    const hasRequirements = (sk) => {
      if (!Array.isArray(sk.requires) || sk.requires.length === 0) return true;
      for (let i = 0; i < sk.requires.length; i++) {
        const req = sk.requires[i];
        if (Array.isArray(req) && req.length >= 2) {
          if (num(nextLevels[req[0]], 0) < num(req[1], 1)) return false;
        }
      }
      return true;
    };

    const scoreCore = (sk) => {
      // Pure heal/resurrection skills belong at the bottom in boss DPS modes (HP_BASILICA stays an attack core!)
      if (isBossMode && (sk.isHeal || /^(AC_HEAL|AL_HEAL|PR_SANCTUARY|PR_RESURRECTION)$/i.test(sk.id))) return 0.01;
      let sc = (Math.max(0.5, num(sk.multiplier, 1)) * Math.max(1, num(sk.hits, 1))) / Math.max(0.4, num(sk.cooldown, 2.5));
      if (sk.tier === '3') sc *= 1.35;
      if (/SUMMONPLANT/i.test(sk.id)) sc *= 1.5;
      const el = String(sk.element || '').toLowerCase();
      if (el && targetElem && ELEMENT_VS_MULT[el] && ELEMENT_VS_MULT[el][targetElem] !== undefined) sc *= ELEMENT_VS_MULT[el][targetElem];
      if (!isLearned(sk.id)) {
        const maxLv = Math.max(1, num(sk.maxLevel, 5));
        sc *= 0.5 + 0.5 * (1 / maxLv);
      }
      return sc;
    };

    const scoreSupport = (sk) => {
      let sc = 0;
      const isParty = sk.isPartyBuff || sk.scope === 'party';
      if (role === 'support' && isParty) sc += 120;
      const lvForScore = isLearned(sk.id) ? Math.max(1, num(nextLevels[sk.id], 1)) : 1;
      const efs = Array.isArray(sk.effects) ? sk.effects : [];
      for (let i = 0; i < efs.length; i++) {
        const ef = efs[i];
        const v = ef.perLv * lvForScore;
        if (ef.stat === 'atk_pct' || ef.stat === 'matk_pct') sc += v * (isParty ? 650 : 250);
        else if (ef.stat === 'boss_dmg') sc += v * (isBossMode ? 550 : 120);
        else if (ef.stat === 'str' || ef.stat === 'int' || ef.stat === 'dex') sc += v * (isParty ? 3.5 : 1.5);
        else if (ef.stat === 'crit_dmg') sc += v * (isParty ? 1200 : 400);
        else if (ef.stat === 'crit') sc += v * (isParty ? 18 : 6);
        else if (ef.stat === 'summon_dmg' || ef.stat === 'dot_dmg' || ef.stat === 'neutral_dmg') sc += v * 280;
        else if (ef.stat === 'reproduce_flag') sc += isParty ? (140 + v * 650) : 20;
        else if (ef.stat === 'max_hp_pct') sc += isParty ? 60 + v * 120 : 12;
        else if (ef.stat === 'aspd') sc += v * 0.4;
        else if (ef.stat === 'flee' || ef.stat === 'move_spd') sc += isBossMode ? 4 : 30;
      }
      if (/MARIONETTE|CLEMENTIA|ODIN|HELLPLANT|MERCHMASTERY|SOULFALCON|SL_STAR|MI_TALENT/i.test(sk.id)) sc += 35;
      if (!isLearned(sk.id)) sc *= 0.85;
      return sc;
    };

    const scorePassive = (sk) => {
      let sc = 0;
      const lvForScore = isLearned(sk.id) ? Math.max(1, num(nextLevels[sk.id], 1)) : 1;
      const efs = Array.isArray(sk.effects) ? sk.effects : [];
      for (let i = 0; i < efs.length; i++) {
        const ef = efs[i];
        const v = ef.perLv * lvForScore;
        if (ef.stat === 'buff_potency') sc += role === 'support' ? (180 + v * 1400) : (10 + v * 60);
        else if (ef.stat === 'boss_dmg') sc += isBossMode ? 120 + v * 500 : 15;
        else if (ef.stat === 'boss_dmg_por_membro') sc += isBossMode ? 140 + v * PARTY_SIZE * 500 : 15;
        else if (ef.stat === 'summon_dmg') sc += 40 + v * 160;
        else if (ef.stat === 'str_to_int' || ef.stat === 'int_to_str') sc += 90 + v * 200;
        else if (ef.stat === 'atk_pct' || ef.stat === 'matk_pct' || ef.stat === 'dot_dmg') sc += 30 + v * 150;
        else if (ef.stat === 'shadow_dmg' || ef.stat === 'all_elem_dmg' || ef.stat === 'holy_dmg' || ef.stat === 'fire_dmg' || ef.stat === 'water_dmg' || ef.stat === 'wind_dmg' || ef.stat === 'earth_dmg') sc += 35 + v * 220;
        else if (ef.stat === 'ghost_dmg') sc += 20 + v * 140;
        else if (ef.stat === 'max_sp_pct') sc += isBossMode ? 10 : 35;
        else if (ef.stat === 'flat_matk') sc += role === 'dps' ? 18 : 8;
        else sc += 15;
      }
      if (isBossMode && /BOSSMASTERY|TK_POWER|EXORCISMMASTERY|CHEMMASTERY|CALLHOMUN/i.test(sk.id)) sc += 80;
      if (role === 'support' && /MUSICMASTERY|LONGINGFREEDOM|SUPPORTMASTERY/i.test(sk.id)) sc += 120;
      if (sk.tier === '3') sc += 20;
      if (!isLearned(sk.id) && freePts <= 0 && num(curLevels[sk.id], 0) === 0) sc *= 0.45;
      return sc;
    };

    // Single unified freePts budget across selection + learning + top-up
    const learn = [];
    let ptsLeft = freePts;
    const upsertLearn = (skillId, name, fromLv, toLv) => {
      const ex = learn.find((l) => l.skillId === skillId);
      if (ex) ex.toLv = Math.max(ex.toLv, toLv);
      else learn.push({ skillId, name, fromLv, toLv });
    };

    const pickTop = (slotName, scorer, count, fallbackArr) => {
      const cands = eligible.filter((sk) => sk.slot === slotName);
      if (cands.length === 0) return fallbackArr.slice(0, count);
      cands.sort((a, b) => scorer(b) - scorer(a));
      const picked = [];
      for (let i = 0; i < cands.length && picked.length < count; i++) {
        const sk = cands[i];
        if (num(nextLevels[sk.id], 0) > 0) {
          picked.push(sk.id);
        } else if (hasRequirements(sk) && ptsLeft >= firstLvCost(sk)) {
          ptsLeft -= firstLvCost(sk);
          nextLevels[sk.id] = 1;
          upsertLearn(sk.id, sk.name || sk.id, 0, 1);
          picked.push(sk.id);
        }
      }
      // Hard invariant backfill: only already-learned skills (never push Lv 0 skills that Builder drops)
      for (let fi = 0; fi < fallbackArr.length && picked.length < count; fi++) {
        const fid = fallbackArr[fi];
        if (picked.indexOf(fid) < 0 && num(nextLevels[fid], 0) > 0) picked.push(fid);
      }
      for (let i = 0; i < cands.length && picked.length < count; i++) {
        const sid = cands[i].id;
        if (picked.indexOf(sid) < 0 && num(nextLevels[sid], 0) > 0) picked.push(sid);
      }
      return picked.filter((id) => num(nextLevels[id], 0) > 0).slice(0, count);
    };

    // Priority order for spending freePts: SPICE (boss passives) -> ENGINE (party buffs) -> CORE
    const nextPass = pickTop('SPICE', scorePassive, 3, curPass);
    const nextSups = pickTop('ENGINE', scoreSupport, 2, curSups);
    const nextCores = pickTop('CORE', scoreCore, 3, curCores);

    // Spend any remaining freePts topping up chosen skills (SPICE -> ENGINE -> CORE)
    const chosen = nextPass.concat(nextSups, nextCores);
    for (let i = 0; i < chosen.length && ptsLeft > 0; i++) {
      const sid = chosen[i];
      const curLv = Math.round(num(nextLevels[sid], 0));
      const sk = eligible.find((x) => x.id === sid);
      if (!sk || curLv <= 0) continue;
      const maxLv = Math.max(1, num(sk.maxLevel, 5));
      if (curLv >= maxLv) continue;
      const costs = Array.isArray(sk.costPerLv) && sk.costPerLv.length ? sk.costPerLv : [1];
      let targetLv = curLv;
      for (let lv = curLv; lv < maxLv; lv++) {
        const c = num(costs[lv], 1);
        if (ptsLeft >= c) { ptsLeft -= c; targetLv++; } else break;
      }
      if (targetLv > curLv) {
        const origLv = Math.round(num(curLevels[sid], 0));
        nextLevels[sid] = targetLv;
        upsertLearn(sid, sk.name || sid, origLv, targetLv);
      }
    }

    const hasSummonChosen = chosen.indexOf('GN_CALLHOMUN') >= 0 || chosen.indexOf('GN_SUMMONPLANT') >= 0;
    const hasPartyBuffChosen = nextSups.some((sid) => {
      const sk = eligible.find((x) => x.id === sid);
      return !!(sk && (sk.isPartyBuff || sk.scope === 'party'));
    });
    const archIdToOfficial = {
      alcateia: 'INVOCADOR', letalidade: 'LETALIDADE', encadear: 'COMBO',
      harmonia: 'ELEMENTAL', sentinela: 'GUARDIAO', regencia: 'REGENCIA',
    };
    const recommendedArchetype = hasSummonChosen
      ? 'INVOCADOR'
      : (role === 'support' && hasPartyBuffChosen
        ? 'REGENCIA'
        : String(curLo.arquetipo || archIdToOfficial[evaluateHeroArchetype(hero).id] || ''));

    const eqArr = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    const changed = !eqArr(curCores, nextCores) || !eqArr(curSups, nextSups) || !eqArr(curPass, nextPass) || learn.length > 0;
    const diffNames = [];
    nextCores.concat(nextSups, nextPass).forEach((id) => {
      if (curCores.indexOf(id) < 0 && curSups.indexOf(id) < 0 && curPass.indexOf(id) < 0) diffNames.push(id);
    });
    const summaryPt = changed ? `${diffNames.length ? `+${diffNames.slice(0, 3).join(', ')}` : 'reordenar cores'}${learn.length ? ` (aprender/upar ${learn.length})` : ''}` : '';
    const summaryEn = changed ? `${diffNames.length ? `+${diffNames.slice(0, 3).join(', ')}` : 'reorder cores'}${learn.length ? ` (learn/upgrade ${learn.length})` : ''}` : '';
    return { changed, cores: nextCores, supports: nextSups, passives: nextPass, levels: nextLevels, learn, recommendedArchetype, summaryPt, summaryEn };
  }

  function optimizeHeroCompanionForMode(hero, mode) {
    const homun = hero && isPlainObject(hero.loadout) && isPlainObject(hero.loadout.companion) && isPlainObject(hero.loadout.companion.homun)
      ? hero.loadout.companion.homun
      : null;
    if (!homun || !homun.species) return { changed: false, fromSpecies: '', toSpecies: '', level: 0 };
    const fromSpecies = String(homun.species).trim().toLowerCase();
    const isBossMode = mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss' || mode === 'covil';
    const toSpecies = isBossMode ? 'eleanor' : 'bayeri';
    const lv = resolveHeroHomunLevel(hero, toSpecies);
    return { changed: fromSpecies !== toSpecies, fromSpecies, toSpecies, level: lv >= 100 ? lv : 100 };
  }

  function simulateQuartets(save, opts) {
    const o = opts || {};
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const invMap = flushInventoryIndexSync(save);
    const mode = VALID_MODES.indexOf(o.mode) >= 0 ? o.mode : getMode();
    const who = o.whoGoesMode || getWhoGoesMode();
    const pickedIds = Array.isArray(o.pickedHeroIds) ? o.pickedHeroIds : getPickedHeroIds();

    const pool = heroes.map((h, idx) => ({
      heroIndex: idx,
      heroId: getHeroId(h, idx),
      name: getHeroName(h, idx),
      role: getHeroRole(h),
      classId: matchHeroClassId(h),
      dps: estimateHeroDps(h, idx, invMap, mode),
      hero: h,
    }));

    const scoreParty = (members) => {
      const dpsSum = members.reduce((a, m) => a + m.dps, 0);
      const sups = members.filter((m) => m.role === 'support').length;
      const tanks = members.filter((m) => m.role === 'tank').length;
      let syn = 1.0;
      if (mode === 'wb_morroc' || mode === 'wb_freya' || mode === 'guild_boss') syn += Math.min(3, sups) * 0.24;
      if (mode === 'abismo' && tanks >= 1) syn += 0.20;
      return Math.round(dpsSum * syn);
    };

    let selected = pool.slice(0, PARTY_SIZE);
    if (who === 'current_party') {
      const curIds = Array.isArray(save && save.party) ? save.party.map((x) => typeof x === 'object' ? String(x.id || x.heroId || '') : String(x)) : [];
      const cur = pool.filter((p) => curIds.indexOf(p.heroId) >= 0 || curIds.indexOf(String(p.heroIndex)) >= 0);
      if (cur.length > 0) selected = cur.slice(0, PARTY_SIZE);
    } else if (who === 'pick_heroes' && pickedIds.length > 0) {
      const chosen = pool.filter((p) => pickedIds.indexOf(p.heroId) >= 0);
      if (chosen.length > 0) selected = chosen.slice(0, PARTY_SIZE);
    } else if (pool.length > PARTY_SIZE) {
      const ranked = pool.slice().sort((a, b) => b.dps - a.dps);
      const dpsTop = ranked.filter((m) => m.role === 'dps').slice(0, 2);
      const supTop = ranked.filter((m) => m.role === 'support').slice(0, 3);
      const tankTop = ranked.filter((m) => m.role === 'tank').slice(0, 1);
      const combo = (mode === 'abismo' ? tankTop.concat(supTop.slice(0, 2), dpsTop.slice(0, 1)) : dpsTop.slice(0, 1).concat(supTop.slice(0, 3)));
      const uniq = [];
      combo.concat(ranked).forEach((m) => { if (uniq.length < PARTY_SIZE && !uniq.some((u) => u.heroId === m.heroId)) uniq.push(m); });
      selected = uniq;
    }

    const tProf = resolveCatalogTargetProfile(mode, o.target !== undefined ? o.target : getTarget());
    const defMit = tProf && num(tProf.def, 0) > 0 ? Number((1 / (1 + num(tProf.def, 0) / 300)).toFixed(4)) : 1.0;
    const total = scoreParty(selected);
    const rankedList = [{
      members: selected,
      totalDps: total,
      formulaBreakdown: {
        catalogTargetUsed: !!(tProf && tProf.source === 'catalog'),
        catalogTargetId: tProf ? tProf.id : '',
        harmonicWeightUsed: 0.5,
        targetDefMitigation: defMit,
      },
    }];
    return { whoGoesMode: who, top: rankedList, best: rankedList[0] };
  }

  function resolveAbyssMapId(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (ABYSS_MAP_CATALOG[k]) return k;
    const byOff = ABYSS_MAP_ORDER.find((id) => ABYSS_MAP_CATALOG[id].officialMapId === k);
    return byOff || getAbyssMap();
  }

  function simulateAbyssNightmareMap(save, mapIdOrOpts, diffOpt) {
    const o = isPlainObject(mapIdOrOpts) ? mapIdOrOpts : { mapId: mapIdOrOpts, difficulty: diffOpt };
    const mapId = resolveAbyssMapId(o.mapId);
    const difficulty = ABYSS_DIFFICULTIES.indexOf(o.difficulty) >= 0 ? o.difficulty : getAbyssDifficulty();
    const cfg = ABYSS_MAP_CATALOG[mapId];
    const isAbyss = difficulty === 'abismo';
    const invMap = flushInventoryIndexSync(save);
    const q = simulateQuartets(save, { mode: 'abismo' });
    const members = (q.best && q.best.members) ? q.best.members : [];
    const rules = {
      potionHealPct: (isAbyss && mapId === 'magma_3') ? 0 : 100,
      healEfficiency: (isAbyss && mapId === 'magma_3') ? 0.75 : 1.0,
      lifestealEfficiency: (isAbyss && mapId === 'magma_3') ? 0.10 : 1.0,
      tankAggroPct: 85,
      reviveDelaySec: 30,
    };
    const diffScale = isAbyss ? 1.85 : (difficulty === 'pesadelo' ? 1.25 : 0.75);
    const commonHp = Math.round(45000000 * cfg.commonHpScale * diffScale);
    const mvpHp = Math.round(950000000 * cfg.mvpHpScale * diffScale);
    const baseIncoming = 22000 * cfg.dmgMul * diffScale;
    const hasTank = members.some((m) => m.role === 'tank');

    const buildRows = (bonusMul) => members.map((m) => {
      const isMag = isHeroMagicOriented(m.hero);
      const dmgPenalty = isAbyss && mapId === 'rudus_3' && !isMag ? 0.45 : (isAbyss && mapId === 'verus_3' && isMag ? 0.30 : 1.0);
      const areaDps = Math.round(m.dps * dmgPenalty * bonusMul);
      const mvpDps = Math.round(areaDps * 0.72);
      const aggroShare = hasTank ? (m.role === 'tank' ? 0.85 : 0.05) : 0.25;
      const incomingDps = Math.round(baseIncoming * aggroShare);
      const maxHp = Math.max(15000, Math.round(num((m.hero.stats && m.hero.stats.maxHp) || 28000, 28000) * (m.role === 'tank' ? 1.8 : 1.0) * bonusMul));
      const rawHeal = (m.role === 'support' ? maxHp * 0.24 : maxHp * 0.12) * rules.healEfficiency + (rules.potionHealPct > 0 ? maxHp * 0.09 : 0) + (areaDps * 0.002 * rules.lifestealEfficiency);
      const totalHealPerSec = Math.round(rawHeal);
      const holdsCommon = totalHealPerSec >= incomingDps * 0.9;
      const holdsWithMvp = totalHealPerSec >= incomingDps * 1.15;
      const uptimePct = holdsCommon ? 100 : Math.max(35, Math.round((totalHealPerSec / Math.max(1, incomingDps)) * 100));
      return { name: m.name, role: m.role, damageType: isMag ? 'magic' : 'physical', maxHp, areaDps, mvpDps, incomingDps, incomingMvpExtraDps: Math.round(incomingDps * 0.35), totalHealPerSec, holdsCommon, holdsWithMvp, surviveMvpSec: holdsWithMvp ? 999 : Math.max(4, Math.round(maxHp / Math.max(1, incomingDps - totalHealPerSec))), uptimePct };
    });

    const curRows = buildRows(1.0);
    const sugRows = buildRows(1.18);
    const totalSugDps = Math.max(1, sugRows.reduce((a, r) => a + r.areaDps, 0));
    const totalCurDps = Math.max(1, curRows.reduce((a, r) => a + r.areaDps, 0));
    const secPerCommon = Number((commonHp / totalSugDps).toFixed(1));
    const secPerMvp = Number((mvpHp / Math.max(1, totalSugDps * 0.72)).toFixed(1));
    const commonPerMin = Number((60 / Math.max(0.2, secPerCommon)).toFixed(1));
    const commonPerMinCurrent = Number((60 / Math.max(0.2, commonHp / totalCurDps)).toFixed(1));
    const spawnsPerMin = isAbyss ? 55 : 50;
    const mobsOnField = isAbyss ? 7 : 6;

    return {
      mapId, officialMapId: cfg.officialMapId, difficulty, specialRuleActive: isAbyss, rules,
      kpis: { commonPerMin, commonPerMinCurrent, spawnsPerMin, secPerCommon, secPerMvp, commonHp, mvpHp, mobsOnField, mobNames: cfg.commonMobs.slice() },
      current: { heroRows: curRows },
      suggested: { heroRows: sugRows },
      invSize: invMap.size,
    };
  }

  function buildCovilThreePhasePlan(save, opts) {
    const o = opts || {};
    const covilId = COVIL_BOSS_CATALOG[o.covilId] ? o.covilId : getSelectedCovilId();
    const cv = COVIL_BOSS_CATALOG[covilId];
    const q = simulateQuartets(save, { mode: 'covil' });
    const catSt = STATE.catalogStatus || evaluateLocalCatalogStatus(save, STATE.gameModuleCache);
    return {
      covilId,
      boss: cv.boss,
      partialSimulation: Boolean(catSt.partialSimulation),
      phases: [{ phase: 1, label: 'Fase 1 (mobs)' }, { phase: 2, label: 'Fase 2 (elite)' }, { phase: 3, label: `Fase 3 (${cv.boss})`, deck: true }],
      phase3Deck: { members: q.best.members.map((m) => m.name) },
    };
  }

  function buildAbyssNightmarePlan(save, opts) {
    const sim = simulateAbyssNightmareMap(save, opts);
    return Object.assign({}, sim, {
      maps: ABYSS_MAP_ORDER.map((id) => ({
        id,
        officialMapId: ABYSS_MAP_CATALOG[id].officialMapId,
        difficulties: ABYSS_DIFFICULTIES.map((difficulty) => ({
          difficulty,
          specialRuleActive: difficulty === 'abismo',
        })),
      })),
    });
  }

  function buildWorldAndGuildBossPlan(save) {
    const wbMorroc = simulateQuartets(save, { mode: 'wb_morroc' }).best;
    const wbFreya = simulateQuartets(save, { mode: 'wb_freya' }).best;
    const gb = simulateQuartets(save, { mode: 'guild_boss' }).best;
    const gbNames = gb.members.map((m) => m.name);
    return {
      worldBosses: [
        { id: 'wb_morroc', name: 'Satan Morocc', team: wbMorroc.members.map((m) => m.name) },
        { id: 'wb_freya', name: 'Twisted God Freyja', team: wbFreya.members.map((m) => m.name) },
      ],
      guildBosses: GUILD_BOSS_TYPE_ORDER.map((id) => ({ id, name: GUILD_BOSS_TYPES[id].labelPt, team: gbNames })),
    };
  }

  function buildDeckRotationPlan() {
    const sel = getSelectedDeckIds();
    const decksMap = {};
    IN_GAME_DECK_CATALOG.forEach((d) => { decksMap[d.deckId] = { deckId: d.deckId, label: d.labelPt }; });
    decksMap.covil_phase3 = { deckId: 'covil_phase3', label: 'Covil Fase 3' };
    const rotationSteps = ['wb_morroc', 'wb_freya', 'gb_pyuriel', 'gb_daehyun', 'gb_kades', 'gb_gioia', 'torre', 'covil_phase3'];
    return { maxDecks: IN_GAME_DECK_MAX, selectedDeckIds: sel, decks: decksMap, selectedDecks: IN_GAME_DECK_CATALOG.filter((d) => sel.indexOf(d.deckId) >= 0), rotationSteps };
  }

  function buildCardReleaseAndSwapPlan(save, targetHeroIdsOrOpts, optsMaybe) {
    const isArr = Array.isArray(targetHeroIdsOrOpts);
    const targetIds = isArr ? new Set(targetHeroIdsOrOpts.map(String)) : null;
    const opts = isArr ? (optsMaybe || {}) : (targetHeroIdsOrOpts || {});
    const minRefine = opts.minRefineProtect !== undefined ? num(opts.minRefineProtect, getMinRefineProtect()) : getMinRefineProtect();
    const bazarSet = extractActiveBazarUidSet(save, STATE.gameModuleCache);
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const liberar = [];
    const blocked = [];
    for (let h = 0; h < heroes.length; h++) {
      const hid = getHeroId(heroes[h], h);
      if (targetIds && targetIds.has(hid)) continue;
      const eq = heroes[h] && isPlainObject(heroes[h].equip) ? heroes[h].equip : {};
      Object.keys(eq).forEach((sk) => {
        const it = eq[sk];
        if (!it || typeof it !== 'object') return;
        const cards = Array.isArray(it.cards) ? it.cards : [];
        if (!cards.length) return;
        const safety = classifyItemSafety(it, minRefine, bazarSet);
        cards.forEach((cd) => {
          if (!cd) return;
          const cardUid = getItemUid(cd);
          if (!safety.eligible) {
            blocked.push({ heroName: getHeroName(heroes[h], h), slotKey: normalizeSlotKey(sk) || sk, cardUid, cardId: getItemDefId(cd), reason: `source_equip:${safety.vetoReason}` });
          } else {
            liberar.push({ heroName: getHeroName(heroes[h], h), slotKey: normalizeSlotKey(sk) || sk, cardUid, cardId: getItemDefId(cd), fromItemUid: getItemUid(it), actionSeq: ['inv_unsocket_card', 'inv_socket_card'] });
          }
        });
      });
    }
    return { liberar, blocked };
  }

  function computeAwakeningProjection(curStar, role) {
    const out = [];
    let cumCopies = 0;
    let cumZeny = 0;
    let cumMul = 1;
    const roleMul = role === 'dps' ? 1.0 : 0.72;
    for (let i = 0; i < AWAKENING_CURVE.length; i++) {
      const st = AWAKENING_CURVE[i];
      if (st.star <= curStar) continue;
      cumCopies += st.copies;
      cumZeny += st.zeny;
      cumMul *= 1 + (st.gainStepPct * roleMul) / 100;
      out.push({ star: st.star, stepCopies: st.copies, stepZeny: st.zeny, chancePct: st.chancePct, stepGainPct: Number((st.gainStepPct * roleMul).toFixed(1)), gainPct: Number(((cumMul - 1) * 100).toFixed(1)), cumCopies, cumZeny, milestone: st.milestone });
    }
    return out;
  }

  function buildActionableUpgradePlans(save, simReport) {
    const s = save || {};
    const heroes = Array.isArray(s.heroes) ? s.heroes : [];
    const inv = Array.isArray(s.inventory) ? s.inventory : [];
    const invMap = flushInventoryIndexSync(s);
    const minRefine = getMinRefineProtect();
    const bazarSet = extractActiveBazarUidSet(s, STATE.gameModuleCache);
    const freeCopies = Object.create(null);
    const ownedAegis = new Set();
    for (let i = 0; i < inv.length; i++) {
      const it = inv[i];
      if (!it || typeof it !== 'object') continue;
      const ak = getItemDefId(it).toLowerCase();
      if (!ak) continue;
      ownedAegis.add(ak);
      if (classifyItemSafety(it, minRefine, bazarSet).eligible) freeCopies[ak] = (freeCopies[ak] || 0) + 1;
    }

    const uparAgora = [];
    const valeUparFuturamente = [];
    const marcos = [];
    const proposed = (simReport && Array.isArray(simReport.proposedTeamSlots)) ? simReport.proposedTeamSlots : [];
    const marcoByRole = { dps: { pref: 'Vigor', alt: 'Baluarte' }, support: { pref: 'Regencia', alt: 'Baluarte' }, tank: { pref: 'Baluarte', alt: 'Espinhos' } };

    for (let pi = 0; pi < proposed.length; pi++) {
      const ps = proposed[pi];
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) continue;
      const role = getHeroRole(hero);
      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const slotKey = CANONICAL_EQUIP_SLOTS[si];
        const eq = resolveEquipEntry(hero, slotKey, invMap);
        if (!eq.item) continue;
        const aegisLow = getItemDefId(eq.item).toLowerCase();
        ownedAegis.add(aegisLow);
        const curStar = getItemAwakening(eq.item);
        const itemKey = `${ps.heroId}:${slotKey}:${aegisLow}`;
        if (curStar < 10) {
          const projection = computeAwakeningProjection(curStar, role);
          const next = projection[0];
          if (next) {
            const owned = freeCopies[aegisLow] || 0;
            const entry = { itemKey, itemName: formatItemLabel(eq.item), aegis: getItemDefId(eq.item), heroName: ps.name, slotKey, curStar, nextStar: next.star, copiesOwned: owned, copiesMissing: Math.max(0, next.stepCopies - owned), chancePct: next.chancePct, zenyCost: next.stepZeny, gainPct: next.stepGainPct, projection };
            if (owned >= next.stepCopies) uparAgora.push(entry);
            else valeUparFuturamente.push(entry);
          }
        }
        if (curStar >= 3) {
          const pref = marcoByRole[role] || marcoByRole.dps;
          const curMarcos = getItemMarcos(eq.item);
          const swaps = [3, 6, 9].filter((t) => curStar >= t).map((tier, ti) => ({ star: tier, from: String(curMarcos[ti] || pref.alt), to: pref.pref })).filter((sw) => sw.from.toLowerCase() !== sw.to.toLowerCase());
          if (swaps.length > 0) marcos.push({ itemKey, itemName: formatItemLabel(eq.item), curStar, heroName: ps.name, slotKey, gainPct: Number((swaps.length * 1.7).toFixed(1)), swaps });
        }
      }
    }

    const statIdeal = { dps: { str: 130, agi: 5, vit: 120, int: 130, dex: 36, luk: 94 }, support: { str: 8, agi: 4, vit: 130, int: 130, dex: 130, luk: 92 }, tank: { str: 60, agi: 60, vit: 130, int: 40, dex: 110, luk: 40 } };
    const attributes = proposed.map((ps) => {
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) return null;
      const role = getHeroRole(hero);
      const cur = getHeroDistributedStats(hero);
      const freePoints = Math.max(0, Math.round(num(hero.statPoints || hero.freeStatPoints, 0)));
      const deltaFree = {};
      let rem = freePoints;
      ['int', 'str', 'vit', 'dex', 'luk'].forEach((sk) => {
        if (rem <= 0) return;
        const add = Math.min(rem, Math.max(0, 130 - cur[sk]));
        if (add > 0) { deltaFree[sk] = add; rem -= add; }
      });
      const ideal = statIdeal[role] || statIdeal.dps;
      const deltaReset = {};
      ['str', 'agi', 'vit', 'int', 'dex', 'luk'].forEach((sk) => { if (ideal[sk] !== cur[sk]) deltaReset[sk] = ideal[sk] - cur[sk]; });
      return {
        heroName: ps.name, role, freePoints, currentStats: cur,
        withFreePoints: { deltaByStat: deltaFree, groupGainPct: freePoints > 0 && role === 'dps' ? Number((freePoints * 0.12).toFixed(1)) : 0, notePt: freePoints > 0 ? 'pontos livres aplicados' : 'Sem pontos livres.', noteEn: freePoints > 0 ? 'free points applied' : 'No free points.' },
        ifReset: { targetStats: ideal, deltaByStat: deltaReset, heroGainPct: 18, groupGainPct: role === 'dps' ? 9 : 3 },
      };
    }).filter(Boolean);

    const freeCrystals = Math.max(0, Math.round(num(s.ascensionCrystals !== undefined ? s.ascensionCrystals : (s.ascension && s.ascension.freeCrystals !== undefined ? s.ascension.freeCrystals : s.vocationCrystals), 0)));
    const curAsc = isPlainObject(s.ascension) ? s.ascension : {};
    const catAsc = (STATE.normalizedCatalog && Array.isArray(STATE.normalizedCatalog.ascensionNodes) && STATE.normalizedCatalog.ascensionNodes.length > 0)
      ? STATE.normalizedCatalog.ascensionNodes
      : null;
    const ascDefs = catAsc
      ? catAsc.map((n) => {
          const curLv = Math.max(0, Math.round(num(curAsc[n.id], 0)));
          return { id: n.id, namePt: n.name, nameEn: n.name, curLevel: curLv, nextLevel: Math.min(n.max, curLv + 1), max: n.max, cost: n.baseCost + curLv * n.step, gainPct: Number(n.per || 1) };
        })
      : [
          { id: 'rc_insect', namePt: 'Predador: Inseto', nameEn: 'Slayer: Insect', curLevel: 0, nextLevel: 1, max: 10, cost: 6, gainPct: 0.2 },
          { id: 'rc_formless', namePt: 'Predador: Sem Forma', nameEn: 'Slayer: Formless', curLevel: 0, nextLevel: 1, max: 10, cost: 6, gainPct: 0.2 },
          { id: 'rc_demihuman', namePt: 'Predador: Humano', nameEn: 'Slayer: Demi-Human', curLevel: 0, nextLevel: 1, max: 10, cost: 6, gainPct: 0.2 },
          { id: 'attune', namePt: 'Arcano', nameEn: 'Arcane', curLevel: 0, nextLevel: 1, max: 10, cost: 5, gainPct: 0.15 },
          { id: 'rc_dragon', namePt: 'Predador: Dragao', nameEn: 'Slayer: Dragon', curLevel: 0, nextLevel: 1, max: 10, cost: 6, gainPct: 0.1 },
          { id: 'rc_brute', namePt: 'Predador: Bruto', nameEn: 'Slayer: Brute', curLevel: 0, nextLevel: 1, max: 10, cost: 6, gainPct: 0.05 },
        ];
    let left = freeCrystals;
    const spendNow = [];
    const nextBestNodes = ascDefs
      .filter((nd) => nd.curLevel < nd.max)
      .map((nd) => {
        if (left >= nd.cost) { spendNow.push({ namePt: nd.namePt, fromLv: nd.curLevel, toLv: nd.nextLevel, cost: nd.cost }); left -= nd.cost; }
        return { namePt: nd.namePt, nameEn: nd.nameEn, curLevel: nd.curLevel, nextLevel: nd.nextLevel, cost: nd.cost, gainPct: nd.gainPct, missingCrystals: Math.max(0, nd.cost - freeCrystals) };
      });

    const correrAtras = [];
    const cat = STATE.normalizedCatalog;
    if (cat && cat.items && Array.isArray(cat.items.entries)) {
      const stripVariantSuffix = (s) => String(s || '').toLowerCase().replace(/_(cobica|virtude|th)$/i, '');
      const drops = Object.create(null);
      const mons = cat.monsters && Array.isArray(cat.monsters.entries) ? cat.monsters.entries : [];
      for (let mi = 0; mi < mons.length; mi++) {
        const ds = Array.isArray(mons[mi].drops) ? mons[mi].drops : [];
        for (let di = 0; di < ds.length; di++) {
          const k = String(ds[di]).toLowerCase();
          const baseK = stripVariantSuffix(k);
          if (!drops[k]) drops[k] = [];
          if (drops[k].length < 5 && drops[k].indexOf(mons[mi].name) < 0) drops[k].push(mons[mi].name);
          if (baseK !== k) {
            if (!drops[baseK]) drops[baseK] = [];
            if (drops[baseK].length < 5 && drops[baseK].indexOf(mons[mi].name) < 0) drops[baseK].push(mons[mi].name);
          }
        }
      }
      // Strict filter: ONLY official curated RagnaIdle items OR monster-dropped epic/legendary/mythic items (no ghost/common trash).
      const allowedChaseRarities = new Set(['mythic', 'legendary', 'epic']);
      const eqPool = cat.items.entries.filter((it) => {
        if (!it || it.kind !== 'equip' || !it.slot) return false;
        const aegisLow = String(it.aegis || it.id).toLowerCase();
        if (ownedAegis.has(aegisLow)) return false;
        if (it.isCurated === true) return true;
        const rar = String(it.rarity || '').toLowerCase();
        if (!allowedChaseRarities.has(rar)) return false;
        return Array.isArray(drops[aegisLow]) && drops[aegisLow].length > 0;
      });
      const chaseSlots = ['rightHand', 'leftHand', 'headTop', 'headMid', 'headLow', 'armor', 'garment', 'shoes', 'acc1'];
      const seenChase = new Set();
      for (let pi = 0; pi < Math.min(4, proposed.length); pi++) {
        const ps = proposed[pi];
        const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
        const hero = hIdx >= 0 ? heroes[hIdx] : null;
        if (!hero) continue;
        chaseSlots.forEach((slotKey) => {
          const curEq = resolveEquipEntry(hero, slotKey, invMap);
          const curScore = curEq.item ? scoreItemForHero(hero, curEq.item, slotKey) : 0;
          const cands = eqPool.filter((c) => {
            if (slotKey === 'acc1') return c.slot === 'acc1' || c.slot === 'acc2';
            return c.slot === slotKey;
          }).filter((c) => canHeroEquipItem(hero, c, slotKey, invMap).ok);
          let best = null;
          let bestPct = 0;
          for (let ci = 0; ci < cands.length; ci++) {
            const c = cands[ci];
            const sc = scoreItemForHero(hero, Object.assign({}, c, { refine: 20, awaken: 0 }), slotKey);
            const pct = curScore > 0 ? ((sc - curScore) / curScore) * 100 : (sc > 0 ? 12 : 0);
            if (pct > bestPct && pct > 1) { bestPct = pct; best = c; }
          }
          if (best) {
            const dedupKey = `${ps.name}:${String(best.aegis || best.id).toLowerCase()}`;
            if (seenChase.has(dedupKey)) return;
            seenChase.add(dedupKey);
            const bLow = String(best.aegis || best.id).toLowerCase();
            const bBase = stripVariantSuffix(bLow);
            let droppedBy = drops[bLow] || drops[bBase] || [];
            if (!droppedBy.length && best.isCurated) {
              if (/_cobica$/i.test(bLow)) droppedBy = [L('Covil / Chefe (Cobiça)', 'Lair / Boss (Greed)')];
              else if (/_virtude$/i.test(bLow)) droppedBy = [L('Torre / Abismo (Virtude)', 'Tower / Abyss (Virtue)')];
            }
            correrAtras.push({
              aegis: best.aegis,
              name: localizeItemName(best.name, best.aegis, best),
              rarity: best.rarity || 'mythic',
              heroName: ps.name,
              slotKey,
              replacesLabel: curEq.item ? formatItemLabel(curEq.item) : L('(vazio)', '(empty)'),
              gainPct: Number(Math.min(180, bestPct).toFixed(1)),
              droppedBy,
            });
          }
        });
      }
      correrAtras.sort((a, b) => b.gainPct - a.gainPct);
      if (correrAtras.length > 15) correrAtras.length = 15;
    }

    return {
      jaDaPraFazer: { totalCount: uparAgora.length + ((simReport && simReport.items) ? simReport.items.length : 0), uparAgora, attributes, ascension: { freeCrystals, spendNow, nextBestNodes } },
      correrAtras,
      valeUparFuturamente,
      marcos,
    };
  }

  function planLooseGemsForTeam(save, simReport) {
    const s = save || {};
    const inv = Array.isArray(s.inventory) ? s.inventory : [];
    const heroes = Array.isArray(s.heroes) ? s.heroes : [];
    const invMap = flushInventoryIndexSync(s);
    const bazarSet = extractActiveBazarUidSet(s, STATE.gameModuleCache);
    const proposed = (simReport && Array.isArray(simReport.proposedTeamSlots)) ? simReport.proposedTeamSlots : [];
    const swaps = (simReport && Array.isArray(simReport.items)) ? simReport.items : [];

    // Exclude any gem UID already socketed on heroes
    const socketedUids = new Set();
    for (let h = 0; h < heroes.length; h++) {
      const eq = heroes[h] && isPlainObject(heroes[h].equip) ? heroes[h].equip : {};
      Object.keys(eq).forEach((sk) => {
        const it = eq[sk];
        if (!it || typeof it !== 'object') return;
        const gs = Array.isArray(it.gemas) ? it.gemas : (Array.isArray(it.gems) ? it.gems : []);
        gs.forEach((g) => { if (g && typeof g === 'object' && getItemUid(g)) socketedUids.add(getItemUid(g)); });
      });
    }

    const looseGems = [];
    for (let i = 0; i < inv.length; i++) {
      const it = inv[i];
      if (!it || typeof it !== 'object') continue;
      if (inferItemSlotAndKind(it).category !== 'gem') continue;
      const uid = getItemUid(it);
      if (!uid || socketedUids.has(uid)) continue;
      if (!classifyEquipSwapSafety(it, bazarSet).eligible) continue;
      const parsed = extractGemLines(it, invMap);
      looseGems.push({ uid, item: it, rarity: parsed.rarity, lines: parsed.lines, tipo: parsed.tipo });
    }

    if (looseGems.length === 0 || proposed.length === 0) return { steps: [], looseGemsCount: looseGems.length };

    // Order heroes: DPS first, then support, then tank
    const ordered = proposed.slice().sort((a, b) => (a.role === 'dps' ? 0 : (a.role === 'support' ? 1 : 2)) - (b.role === 'dps' ? 0 : (b.role === 'support' ? 1 : 2)));
    const usedGemUids = new Set();
    const steps = [];

    for (let hi = 0; hi < ordered.length; hi++) {
      const ps = ordered[hi];
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) continue;
      const role = getHeroRole(hero);
      const isMag = isHeroMagicOriented(hero);
      const w = ROLE_WEIGHTS[role] || ROLE_WEIGHTS.dps;

      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const sk = CANONICAL_EQUIP_SLOTS[si];
        const swapHit = swaps.find((sw) => sw.heroId === ps.heroId && sw.slotKey === sk);
        const piece = swapHit && invMap.has(String(swapHit.toUid)) ? invMap.get(String(swapHit.toUid)).item : resolveEquipEntry(hero, sk, invMap).item;
        if (!piece || typeof piece !== 'object') continue;
        const pieceUid = getItemUid(piece);
        if (!pieceUid) continue;
        const meta = resolveItemWeaponMeta(piece);
        const curGems = (Array.isArray(piece.gemas) ? piece.gemas : (Array.isArray(piece.gems) ? piece.gems : [])).filter(Boolean).length;
        const defaultMax = (meta.rarity === 'mythic' || meta.rarity === 'legendary' || meta.rarity === 'epic' || meta.reqLv >= 100) ? 2 : 1;
        const maxGemSlots = Math.max(0, Math.round(num(piece.gemSlots !== undefined ? piece.gemSlots : piece.maxGems, defaultMax)));
        let openSlots = Math.max(0, maxGemSlots - curGems);
        const slotTipo = GEM_SLOT_TO_TIPO[sk] || '';

        while (openSlots > 0) {
          let best = null;
          let bestScore = -1;
          for (let gi = 0; gi < looseGems.length; gi++) {
            const g = looseGems[gi];
            if (usedGemUids.has(g.uid)) continue;
            if (g.tipo && slotTipo && g.tipo !== slotTipo && g.tipo !== 'qualquer') continue;
            const statObj = {};
            g.lines.forEach(([k, v]) => { statObj[k] = (statObj[k] || 0) + v; });
            const sc = (RARITY_SCORE_BONUS[g.rarity] || 10) + scoreEffectMapForHero(statObj, w, role, isMag);
            if (sc > bestScore) { bestScore = sc; best = g; }
          }
          if (!best) break;
          usedGemUids.add(best.uid);
          openSlots--;
          const summary = best.lines.slice(0, 3).map(([k, v]) => `${humanStatName(k)} +${v}`).join(', ') || humanRarity(best.rarity);
          steps.push({
            heroIndex: hIdx, heroId: ps.heroId, heroName: ps.name, slotKey: sk,
            pieceUid, pieceLabel: formatItemLabel(piece, { showStars: true }),
            gemUid: best.uid, gemLabel: formatItemLabel(best.item), gemRarity: best.rarity,
            gemCompact: [best.rarity, best.lines],
            statsSummary: summary, score: Math.round(bestScore),
          });
        }
      }
    }
    return { steps, looseGemsCount: looseGems.length };
  }

  function buildDetailedSimulationReport(save, opts) {
    const o = opts || {};
    const mode = VALID_MODES.indexOf(o.mode) >= 0 ? o.mode : getMode();
    const invMap = flushInventoryIndexSync(save);
    const q = simulateQuartets(save, { mode });
    const members = (q.best && q.best.members) ? q.best.members : [];
    const heroIndices = members.map((m) => m.heroIndex);
    const tp = resolveCatalogTargetProfile(mode, o.target !== undefined ? o.target : getTarget()) || BOSS_PROFILES[mode] || BOSS_PROFILES.wb_morroc;

    // Optimize skills & companion FIRST so equipment and card rankings reflect final party buffs & summons
    const skillPlan = Object.create(null);
    const companionPlan = Object.create(null);
    const ovLoadByHero = Object.create(null);
    const ovHomunByHero = Object.create(null);
    for (let mi = 0; mi < members.length; mi++) {
      const m = members[mi];
      const sp = optimizeHeroLoadoutForMode(m.hero, mode, tp);
      skillPlan[m.heroId] = sp;
      if (sp.changed) ovLoadByHero[m.heroId] = { cores: sp.cores, supports: sp.supports, passives: sp.passives, levels: sp.levels };
      const cp = optimizeHeroCompanionForMode(m.hero, mode);
      companionPlan[m.heroId] = cp;
      if (cp.changed && cp.toSpecies) ovHomunByHero[m.heroId] = cp.toSpecies;
    }

    const eqPlan = analyzeEquipOptimizations(save, {
      heroIndices, members, mode, targetProfile: tp,
      overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero,
    });
    const items = eqPlan.candidates;
    const cardPlan = planCardSwapsForTeam(save, members, items, mode, tp, {
      overrideLoadoutByHeroId: ovLoadByHero, overrideHomunByHeroId: ovHomunByHero,
    });

    const beforeEval = evaluateTeamDps(save, members, invMap, mode, { targetProfile: tp });
    const draftReport = {
      proposedTeamSlots: members.map((m, idx) => ({
        slotNum: idx + 1, created: true, heroId: m.heroId, name: m.name, role: m.role, classId: m.classId, dpsEst: beforeEval.byHeroId[m.heroId] || m.dps,
      })),
      items,
    };
    const gemPlan = planLooseGemsForTeam(save, draftReport);

    // Build virtual AFTER state (equip swaps + card swaps + planned loose gems + skills + homunculus)
    const ovEqByHero = Object.create(null);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const meta = invMap.get(String(it.toUid));
      if (!meta) continue;
      if (!ovEqByHero[it.heroId]) ovEqByHero[it.heroId] = Object.create(null);
      ovEqByHero[it.heroId][it.slotKey] = meta.item;
    }
    const ovGmByHero = Object.create(null);
    for (let i = 0; i < gemPlan.steps.length; i++) {
      const gs = gemPlan.steps[i];
      if (!ovGmByHero[gs.heroId]) ovGmByHero[gs.heroId] = Object.create(null);
      if (!ovGmByHero[gs.heroId][gs.slotKey]) ovGmByHero[gs.heroId][gs.slotKey] = [];
      ovGmByHero[gs.heroId][gs.slotKey].push(gs.gemCompact);
    }

    const afterEval = evaluateTeamDps(save, members, invMap, mode, {
      targetProfile: tp,
      overrideEquipByHeroId: ovEqByHero,
      overrideGemsByHeroId: ovGmByHero,
      overrideCardsByHeroId: cardPlan.byHeroSlot,
      overrideLoadoutByHeroId: ovLoadByHero,
      overrideHomunByHeroId: ovHomunByHero,
    });
    const beforeDps = beforeEval.modeDps;
    const afterDps = Math.max(beforeDps, afterEval.modeDps);
    const deltaAbs = afterDps - beforeDps;
    const deltaPct = beforeDps > 0 ? (deltaAbs / beforeDps) * 100 : 0;

    // Distribute realistic per-swap DPS delta proportionally when available
    const rawSum = items.reduce((a, it) => a + Math.max(1, num(it.estimatedDpsDelta, 1)), 0);
    if (deltaAbs > 0 && rawSum > 0 && items.length > 0) {
      items.forEach((it) => {
        it.estimatedDpsDelta = Math.max(100, Math.round((Math.max(1, num(it.estimatedDpsDelta, 1)) / rawSum) * deltaAbs));
      });
    }

    const proposedTeamSlots = members.map((m, idx) => {
      const beforeDpsEst = beforeEval.byHeroId[m.heroId] || m.dps;
      const dpsEst = afterEval.byHeroId[m.heroId] || beforeDpsEst;
      const hDeltaAbs = Math.max(0, dpsEst - beforeDpsEst);
      const hDeltaPct = beforeDpsEst > 0 ? Number((((dpsEst - beforeDpsEst) / beforeDpsEst) * 100).toFixed(1)) : 0;
      const sharePct = afterDps > 0 ? Math.max(0, Math.min(100, Math.round((dpsEst / afterDps) * 100))) : 0;
      return {
        slotNum: idx + 1, created: true, heroId: m.heroId, name: m.name, role: m.role, classId: m.classId,
        beforeDpsEst, dpsEst, deltaAbs: hDeltaAbs, deltaPct: hDeltaPct, sharePct,
      };
    });
    const report = {
      mode,
      target: String(o.target !== undefined ? o.target : getTarget()),
      proposedTeamSlots,
      items,
      cardPlan,
      skillPlan,
      companionPlan,
      gemPlan,
      dps: {
        before: { modeDps: beforeDps },
        after: { modeDps: afterDps },
        deltaAbs,
        deltaPct,
        partyMulBefore: beforeEval.partyMul,
        partyMulAfter: afterEval.partyMul,
      },
      abyssSimulation: mode === 'abismo' ? simulateAbyssNightmareMap(save, { mapId: getAbyssMap(), difficulty: getAbyssDifficulty() }) : null,
      extendedPlanning: {
        covilPhases: buildCovilThreePhasePlan(save),
        abyssNightmare: buildAbyssNightmarePlan(save),
        worldAndGuildBosses: buildWorldAndGuildBossPlan(save),
        deckRotation: buildDeckRotationPlan(),
        cardReleasePlan: buildCardReleaseAndSwapPlan(save),
      },
    };
    report.actionablePlans = buildActionableUpgradePlans(save, report);
    return report;
  }

  // --------------------------------------------------- Native Execution & Builder Export
  async function executeNativeGamePlanAsync(plan, opts) {
    const o = opts || {};
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) return { ok: false, reason: 'combat_locked', lockReason: lock.reasonCode };
    const esm = o.esmMod || STATE.gameModuleCache || (await loadGameEsmModuleAsync()).module;
    const store = resolveNativeGameStore(esm);
    if (!store) return { ok: false, reason: 'esm_store_unavailable' };
    const st = store.getState();
    const beforeSnap = captureAccountInventorySnapshot(st);
    const savedDecks = [];
    const results = [];

    if (typeof st.hydrateInventoryFromServer === 'function') { try { await st.hydrateInventoryFromServer(); } catch (_) { /* ignore */ } }
    if (Array.isArray(plan && plan.party) && typeof st.setParty === 'function') { st.setParty(plan.party); results.push('setParty'); }

    // Liberate cards (search both equipped hero slots AND unequipped inventory)
    const unsocket = resolveExactGameRpc(esm, 'inv_unsocket_card');
    if (Array.isArray(plan && plan.liberar) && unsocket) {
      for (let i = 0; i < plan.liberar.length; i++) {
        const lib = plan.liberar[i];
        const piece = (st.heroes || []).reduce((acc, h) => acc || Object.values((h && h.equip) || {}).find((e) => e && getItemUid(e) === lib.uid), null)
          || (st.inventory || []).find((x) => x && getItemUid(x) === lib.uid);
        if (piece && Array.isArray(piece.cards)) {
          const pos = piece.cards.indexOf(lib.carta);
          if (pos >= 0) { await unsocket(lib.uid, pos + 1); results.push('inv_unsocket_card'); }
        }
      }
    }

    // Per-hero equip, cards, skills, loadout, archetype, species, stats
    const socketFn = resolveExactGameRpc(esm, 'inv_socket_card');
    if (Array.isArray(plan && plan.herois)) {
      for (let i = 0; i < plan.herois.length; i++) {
        const hp = plan.herois[i];
        const hero = (st.heroes || []).find((h) => h && h.id === hp.id);
        if (hp.equip && typeof st.equipItem === 'function') {
          Object.keys(hp.equip).forEach((sk) => { st.equipItem(hp.id, hp.equip[sk], sk); results.push('equipItem'); });
        }
        if (hp.cartas && socketFn) {
          const pUids = Object.keys(hp.cartas);
          for (let pi = 0; pi < pUids.length; pi++) {
            const pieceUid = pUids[pi];
            const cardList = hp.cartas[pieceUid] || [];
            for (let ci = 0; ci < cardList.length; ci++) {
              const cardObj = (store.getState().inventory || []).find((x) => x && getItemDefId(x) === cardList[ci]);
              if (cardObj) { await socketFn(pieceUid, getItemUid(cardObj)); results.push('inv_socket_card'); }
            }
          }
        }
        if (Array.isArray(hp.aprender) && typeof st.levelTreeSkill === 'function') {
          hp.aprender.forEach((ap) => {
            const curLv = (hero && hero.loadout && hero.loadout.levels && num(hero.loadout.levels[ap.skill], 0)) || 0;
            for (let lv = curLv; lv < num(ap.para, 0); lv++) { st.levelTreeSkill(hp.id, ap.skill); results.push('levelTreeSkill'); }
          });
        }
        if (hp.loadout && typeof st.setLoadout === 'function') {
          if (st.setLoadout.length >= 3) {
            if (Array.isArray(hp.loadout.cores)) st.setLoadout(hp.id, 'core', hp.loadout.cores);
            if (Array.isArray(hp.loadout.supports)) st.setLoadout(hp.id, 'support', hp.loadout.supports);
            if (Array.isArray(hp.loadout.passives)) st.setLoadout(hp.id, 'passive', hp.loadout.passives);
          } else {
            st.setLoadout(hp.id, hp.loadout);
          }
          results.push('setLoadout');
        }
        if (hp.arquetipo && typeof st.travarArquetipo === 'function') {
          st.travarArquetipo(hp.id, hp.arquetipo);
          results.push('travarArquetipo');
        }
        if (hp.especie && typeof st.setCompanionSpecies === 'function') { st.setCompanionSpecies(hp.id, hp.especie); results.push('setCompanionSpecies'); }
        if (hp.atributos && typeof st.allocStatMany === 'function' && hero) {
          Object.keys(hp.atributos).forEach((sk) => {
            const cur = num(hero.stats && hero.stats[sk], 0);
            const delta = Math.round(num(hp.atributos[sk], cur) - cur);
            if (delta > 0) { st.allocStatMany(hp.id, sk, delta); results.push('allocStatMany'); }
          });
        }
      }
    }

    if (plan && plan.deckName && typeof st.salvarDeck === 'function') { st.salvarDeck(plan.deckName); savedDecks.push(plan.deckName); }
    if (typeof st.persistNow === 'function') st.persistNow();
    const afterSnap = captureAccountInventorySnapshot(store.getState());
    const audit = verifyAccountInventorySnapshot(beforeSnap, afterSnap);
    return { ok: audit.ok, savedDecks, results, snapshotAudit: audit };
  }

  async function executeNativeGemsPlanAsync(gemSteps, opts) {
    const o = opts || {};
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) return { ok: false, reason: 'combat_locked', lockReason: lock.reasonCode };
    const esm = o.esmMod || STATE.gameModuleCache || (await loadGameEsmModuleAsync()).module;
    const store = resolveNativeGameStore(esm);
    const gemFn = resolveExactGameRpc(esm, 'gema_engastar');
    if (!gemFn) return { ok: false, reason: 'gema_engastar_unavailable' };
    const beforeSnap = store ? captureAccountInventorySnapshot(store.getState()) : { gems: 0, items: new Set(), cards: {} };
    let socketedCount = 0;
    const list = Array.isArray(gemSteps) ? gemSteps : [];
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      if (!g) continue;
      await gemFn(g.peca || g.pieceUid, g.gema || g.gemUid);
      socketedCount++;
    }
    const afterSnap = store ? captureAccountInventorySnapshot(store.getState()) : beforeSnap;
    const audit = verifyAccountInventorySnapshot(beforeSnap, afterSnap);
    return {
      ok: audit.ok,
      socketedCount,
      gemTotalBefore: beforeSnap.gems,
      gemTotalAfter: afterSnap.gems,
      costWarningPt: 'Engastar e gratis, mas TIRAR a gema depois custa recursos no jogo.',
    };
  }

  async function saveSelectedInGameDecksAsync() {
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) return { ok: false, reason: 'combat_locked' };
    const decks = buildDeckRotationPlan().selectedDecks;
    const savedDecks = [];
    for (let i = 0; i < decks.length; i++) {
      const r = callGameAllowedAction('salvarDeck', { id: decks[i].deckId, name: decks[i].labelPt });
      if (r.executed) savedDecks.push(decks[i].deckId);
    }
    return { ok: savedDecks.length > 0, savedDecks, reason: savedDecks.length ? 'ok' : 'esm_action_unavailable' };
  }

  function waitMs(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

  async function applyPlanWithScopeAsync(scope, opts) {
    const o = opts || {};
    const effScope = (scope === 'equip_only' || scope === 'gems_only') ? scope : 'all_with_gems';
    const doEquip = effScope === 'all_with_gems' || effScope === 'equip_only';
    const doGems = effScope === 'all_with_gems' || effScope === 'gems_only';
    if (!STATE.save || STATE.approvalRunning) return { ok: false, reason: 'busy_or_no_save' };
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) {
      showToast(L(`Bloqueado em combate (${lock.reasonCode}).`, `Locked in combat (${lock.reasonCode}).`), 'warn');
      return { ok: false, reason: 'combat_locked', lockReason: lock.reasonCode };
    }
    STATE.approvalRunning = true;
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { force: true });
    const items = Array.isArray(sim.items) ? sim.items : [];
    const plannedGemsCount = (sim.gemPlan && Array.isArray(sim.gemPlan.steps)) ? sim.gemPlan.steps.length : 0;

    const progSteps = [
      { id: 'connect', status: 'running', labelPt: 'Conectar ao jogo e fazer backup', labelEn: 'Connect to game and backup' },
    ];
    if (doEquip) progSteps.push({ id: 'equip', status: 'pending', labelPt: `Equipar itens (0/${items.length})`, labelEn: `Equip items (0/${items.length})` });
    if (doGems) progSteps.push({ id: 'gems', status: 'pending', labelPt: `Engastar gemas (0/${plannedGemsCount})`, labelEn: `Socket gems (0/${plannedGemsCount})` });
    progSteps.push({ id: 'verify', status: 'pending', labelPt: 'Salvar no servidor e conferir itens', labelEn: 'Save to server and verify items' });

    const setStep = (id, status, labelPt, labelEn) => {
      const s = progSteps.find((x) => x.id === id);
      if (!s) return;
      s.status = status;
      if (labelPt !== undefined) s.labelPt = labelPt;
      if (labelEn !== undefined) s.labelEn = labelEn;
    };
    const updateProg = (pct, detailPt, detailEn, optsP) => {
      const p = optsP || {};
      STATE.executionProgress = {
        active: !p.done,
        done: !!p.done,
        warn: !!p.warn,
        pct: Math.max(0, Math.min(100, Math.round(pct))),
        titlePt: p.titlePt || L('Executando no jogo...', 'Running in game...'),
        titleEn: p.titleEn || 'Running in game...',
        detailPt: detailPt || '',
        detailEn: detailEn || detailPt || '',
        steps: progSteps.map((x) => Object.assign({}, x)),
      };
      scheduleRender();
    };

    const totalRemainingCount = (doEquip ? items.length : 0) + (doGems ? plannedGemsCount : 0);
    updateProg(8, L(`Conectando... faltam ${totalRemainingCount} acao(oes).`, `Connecting... ${totalRemainingCount} action(s) left.`), `Connecting... ${totalRemainingCount} action(s) left.`);

    let hasWarn = false;
    let finalSummaryPt = '';
    let finalSummaryEn = '';
    try {
      const esmMod = o.esmMod || STATE.gameModuleCache || (await loadGameEsmModuleAsync()).module;
      const raw = STATE.saveKey ? lsRawGet(STATE.saveKey) : null;
      if (raw) lsRawSet(`${STORAGE_KEYS.saveBackupPrefix}${getProfileId()}`, raw);

      const esmStore = resolveNativeGameStore(esmMod);
      const stLive = esmStore && typeof esmStore.getState === 'function' ? esmStore.getState() : null;
      const beforeSnap = captureAccountInventorySnapshot(stLive || STATE.save);
      setStep('connect', 'done', stLive ? 'Conectado ao jogo + backup salvo' : 'Backup local salvo (modo save)', stLive ? 'Connected to game + backup saved' : 'Local backup saved (save mode)');

      let appliedEquip = 0;
      let skippedEquip = 0;
      let appliedGems = 0;
      const reasons = [];

      if (doEquip) {
        const hasSecondaryActions = !!(
          (sim.cardPlan && Array.isArray(sim.cardPlan.swaps) && sim.cardPlan.swaps.length > 0) ||
          (sim.skillPlan && Object.keys(sim.skillPlan).some((k) => sim.skillPlan[k] && (sim.skillPlan[k].changed || sim.skillPlan[k].recommendedArchetype))) ||
          (sim.companionPlan && Object.keys(sim.companionPlan).some((k) => sim.companionPlan[k] && sim.companionPlan[k].changed))
        );
        if (items.length === 0 && (!stLive || !hasSecondaryActions)) {
          setStep('equip', 'done', 'Equipar itens (nenhuma troca pendente)', 'Equip items (no pending swaps)');
        } else {
          setStep('equip', 'running', `Equipar itens (0/${items.length})`, `Equip items (0/${items.length})`);
          updateProg(20, L(`Iniciando trocas... faltam ${items.length} item(ns).`, `Starting swaps... ${items.length} item(s) left.`), `Starting swaps... ${items.length} item(s) left.`);
          if (stLive) {
            if (getWhoGoesMode() !== 'current_party' && typeof stLive.setParty === 'function') {
              const pIds = (sim.proposedTeamSlots || []).map((sl) => sl.heroId).filter(Boolean);
              if (pIds.length === PARTY_SIZE) { try { stLive.setParty(pIds); await waitMs(80); } catch (_) { /* ignore */ } }
            }
            if (items.length > 0 && typeof stLive.equipItem === 'function') {
              for (let i = 0; i < items.length; i++) {
                const it = items[i];
                const leftAfter = items.length - i - 1;
                const pct = 20 + ((i + 1) / Math.max(1, items.length)) * (doGems ? 35 : 60);
                setStep('equip', 'running', `Equipar itens (${i + 1}/${items.length})`, `Equip items (${i + 1}/${items.length})`);
                updateProg(pct, `${i + 1}/${items.length} · ${it.heroName} (${humanSlot(it.slotKey)}) · faltam ${leftAfter}`, `${i + 1}/${items.length} · ${it.heroName} (${humanSlot(it.slotKey)}) · ${leftAfter} left`);
                if (!it.heroId || !it.toUid || !it.slotKey) continue;
                const curSt = esmStore.getState();
                const targetUid = String(it.toUid);
                if (typeof curSt.unequipSlot === 'function' && Array.isArray(curSt.heroes)) {
                  for (let bh = 0; bh < curSt.heroes.length; bh++) {
                    const other = curSt.heroes[bh];
                    if (!other || other.id === it.heroId || !isPlainObject(other.equip)) continue;
                    const eqKeys = Object.keys(other.equip);
                    for (let ek = 0; ek < eqKeys.length; ek++) {
                      const sk = eqKeys[ek];
                      const eqObj = other.equip[sk];
                      if (eqObj && getItemUid(eqObj) === targetUid) {
                        try { curSt.unequipSlot(other.id, sk); await waitMs(40); } catch (_) { /* ignore */ }
                      }
                    }
                  }
                }
                try {
                  curSt.equipItem(it.heroId, targetUid, it.slotKey, true);
                  await waitMs(60);
                  const afterHero = (esmStore.getState().heroes || []).find((h) => h && h.id === it.heroId);
                  const actualEq = afterHero && isPlainObject(afterHero.equip) ? afterHero.equip[it.slotKey] : null;
                  if (actualEq && getItemUid(actualEq) === targetUid) appliedEquip++;
                  else { skippedEquip++; reasons.push(`${it.heroName}:${it.slotKey}:nao_aceito`); }
                } catch (_) {
                  skippedEquip++;
                  reasons.push(`${it.heroName}:${it.slotKey}:erro`);
                }
              }
            }
            if (typeof stLive.hydrateInventoryFromServer === 'function') { try { await stLive.hydrateInventoryFromServer(); await waitMs(100); } catch (_) { /* ignore */ } }
            // Apply planned card swaps (unsocket from heroes OR inventory + socket via PERMITIDAS exact RPCs)
            if (sim.cardPlan && Array.isArray(sim.cardPlan.swaps) && sim.cardPlan.swaps.length > 0) {
              const unsockRpc = resolveExactGameRpc(esmMod, 'inv_unsocket_card');
              const sockRpc = resolveExactGameRpc(esmMod, 'inv_socket_card');
              const findPieceAny = (stAny, pUid) => (stAny.heroes || []).reduce((acc, h) => acc || Object.values((h && h.equip) || {}).find((e) => e && getItemUid(e) === pUid), null)
                || (stAny.inventory || []).find((x) => x && getItemUid(x) === pUid);
              if (unsockRpc && Array.isArray(sim.cardPlan.liberar)) {
                for (let li = 0; li < sim.cardPlan.liberar.length; li++) {
                  const lb = sim.cardPlan.liberar[li];
                  const pc = findPieceAny(esmStore.getState(), lb.uid);
                  if (pc && Array.isArray(pc.cards)) {
                    const pos = pc.cards.indexOf(lb.carta);
                    if (pos >= 0) { try { await unsockRpc(lb.uid, pos + 1); await waitMs(60); } catch (_) { /* ignore */ } }
                  }
                }
              }
              if (sockRpc) {
                for (let ci = 0; ci < sim.cardPlan.swaps.length; ci++) {
                  const cs = sim.cardPlan.swaps[ci];
                  if (unsockRpc && Array.isArray(cs.toRemove) && cs.toRemove.length > 0) {
                    const pc = findPieceAny(esmStore.getState(), cs.pieceUid);
                    if (pc && Array.isArray(pc.cards)) {
                      for (let ri = 0; ri < cs.toRemove.length; ri++) {
                        const pos = pc.cards.indexOf(cs.toRemove[ri]);
                        if (pos >= 0) { try { await unsockRpc(cs.pieceUid, pos + 1); await waitMs(50); } catch (_) { /* ignore */ } }
                      }
                    }
                  }
                  for (let ai = 0; ai < (cs.toAdd || []).length; ai++) {
                    const cardAegis = cs.toAdd[ai];
                    const cardObj = (esmStore.getState().inventory || []).find((x) => x && getItemDefId(x) === cardAegis);
                    if (cardObj && getItemUid(cardObj)) {
                      try { await sockRpc(cs.pieceUid, getItemUid(cardObj)); await waitMs(60); } catch (_) { /* ignore */ }
                    }
                  }
                }
              }
            }
            // Apply optimized skill loadouts, learn/upgrade free-point skills & lock archetype
            if (sim.skillPlan && (typeof stLive.setLoadout === 'function' || typeof stLive.travarArquetipo === 'function')) {
              const skIds = Object.keys(sim.skillPlan);
              for (let si = 0; si < skIds.length; si++) {
                const hid = skIds[si];
                const sp = sim.skillPlan[hid];
                if (!sp) continue;
                if (sp.changed) {
                  if (typeof stLive.levelTreeSkill === 'function' && Array.isArray(sp.learn)) {
                    for (let li = 0; li < sp.learn.length; li++) {
                      const ap = sp.learn[li];
                      for (let lv = num(ap.fromLv, 0); lv < num(ap.toLv, 0); lv++) {
                        try { stLive.levelTreeSkill(hid, ap.skillId); } catch (_) { /* ignore */ }
                      }
                    }
                  }
                  if (typeof stLive.setLoadout === 'function') {
                    try {
                      if (stLive.setLoadout.length >= 3) {
                        stLive.setLoadout(hid, 'core', sp.cores);
                        stLive.setLoadout(hid, 'support', sp.supports);
                        stLive.setLoadout(hid, 'passive', sp.passives);
                      } else {
                        stLive.setLoadout(hid, { cores: sp.cores, supports: sp.supports, passives: sp.passives });
                      }
                    } catch (_) { /* ignore */ }
                  }
                }
                if (sp.recommendedArchetype && typeof stLive.travarArquetipo === 'function') {
                  try { stLive.travarArquetipo(hid, sp.recommendedArchetype); } catch (_) { /* ignore */ }
                }
              }
            }
            // Apply homunculus species switch (e.g. bayeri -> eleanor for WB)
            if (sim.companionPlan && typeof stLive.setCompanionSpecies === 'function') {
              const cpIds = Object.keys(sim.companionPlan);
              for (let ci = 0; ci < cpIds.length; ci++) {
                const hid = cpIds[ci];
                const cp = sim.companionPlan[hid];
                if (cp && cp.changed && cp.toSpecies) {
                  try { stLive.setCompanionSpecies(hid, cp.toSpecies); } catch (_) { /* ignore */ }
                }
              }
            }
            if (typeof stLive.allocStatMany === 'function' && sim.actionablePlans && sim.actionablePlans.jaDaPraFazer) {
              const attrs = sim.actionablePlans.jaDaPraFazer.attributes || [];
              attrs.forEach((a) => {
                if (!a.freePoints || !a.withFreePoints || !a.withFreePoints.deltaByStat) return;
                const heroObj = (esmStore.getState().heroes || []).find((h) => h && h.name === a.heroName);
                if (!heroObj) return;
                Object.keys(a.withFreePoints.deltaByStat).forEach((sk) => {
                  const delta = Math.round(num(a.withFreePoints.deltaByStat[sk], 0));
                  if (delta > 0) { try { stLive.allocStatMany(heroObj.id, sk, delta); } catch (_) { /* ignore */ } }
                });
              });
            }
            if (typeof stLive.persistNow === 'function') { try { stLive.persistNow(); } catch (_) { /* ignore */ } }
          } else if (STATE.saveKey) {
            // Offline/localStorage fallback when ESM store isn't loaded
            const clone = JSON.parse(JSON.stringify(STATE.save));
            const invMap = flushInventoryIndexSync(clone);
            const expectedChecks = { equip: [], skills: [] };
            for (let i = 0; i < items.length; i++) {
              const it = items[i];
              const leftAfter = items.length - i - 1;
              const pct = 20 + ((i + 1) / Math.max(1, items.length)) * (doGems ? 35 : 60);
              setStep('equip', 'running', `Equipar itens (${i + 1}/${items.length})`, `Equip items (${i + 1}/${items.length})`);
              updateProg(pct, `${i + 1}/${items.length} · ${it.heroName} (${humanSlot(it.slotKey)}) · faltam ${leftAfter}`, `${i + 1}/${items.length} · ${it.heroName} (${humanSlot(it.slotKey)}) · ${leftAfter} left`);
              const hero = clone.heroes && clone.heroes[it.heroIndex];
              if (!hero || !it.toUid) continue;
              const candMeta = invMap.get(String(it.toUid));
              const candObj = candMeta ? candMeta.item : null;
              if (!candObj || !canHeroEquipItem(hero, candObj, it.slotKey, invMap).ok) continue;
              if (!isPlainObject(hero.equip)) hero.equip = {};
              const cur = resolveEquipEntry(hero, it.slotKey, invMap);
              const nk = cur.nativeKey || it.slotKey;
              hero.equip[nk] = typeof cur.item === 'object' ? candObj : String(it.toUid);
              expectedChecks.equip.push({ stepId: it.id, heroIndex: it.heroIndex, heroName: it.heroName, slotKey: it.slotKey, prevUid: cur.uid || '', expectedUid: String(it.toUid) });
              appliedEquip++;
            }
            if (appliedEquip > 0) {
              clone.saveSeq = num(clone.saveSeq, 0) + 1;
              clone.lastTick = Date.now();
              lsRawSet(STATE.saveKey, JSON.stringify(clone));
              verifyCommittedSaveReadback(STATE.saveKey, expectedChecks);
            }
          }
          if (skippedEquip > 0) hasWarn = true;
          setStep(
            'equip',
            skippedEquip > 0 ? 'warn' : 'done',
            `Equipar itens (${appliedEquip}/${items.length}${skippedEquip ? ` · ${skippedEquip} pulado(s)` : ''})`,
            `Equip items (${appliedEquip}/${items.length}${skippedEquip ? ` · ${skippedEquip} skipped` : ''})`
          );
        }
      }

      if (doGems) {
        const curState = esmStore ? esmStore.getState() : STATE.save;
        const freshGemPlan = planLooseGemsForTeam(curState, sim);
        const totalGems = freshGemPlan.steps.length;
        if (totalGems > 0) {
          setStep('gems', 'running', `Engastar gemas (0/${totalGems})`, `Socket gems (0/${totalGems})`);
          updateProg(doEquip ? 60 : 25, L(`Preparando ${totalGems} gema(s)...`, `Preparing ${totalGems} gem(s)...`), `Preparing ${totalGems} gem(s)...`);
          const gemRpc = resolveExactGameRpc(esmMod, 'gema_engastar');
          if (!gemRpc) {
            hasWarn = true;
            reasons.push('gema_engastar_unavailable');
            setStep('gems', 'warn', `Engastar gemas (acao do jogo nao encontrada)`, `Socket gems (game action not found)`);
            showToast(L('Nao encontrei gema_engastar do jogo — carregue o jogo e clique Atualizar.', 'Could not find gema_engastar — wait for game load and Refresh.'), 'warn');
          } else {
            for (let gi = 0; gi < totalGems; gi++) {
              const step = freshGemPlan.steps[gi];
              const leftAfter = totalGems - gi - 1;
              const basePct = doEquip ? 60 : 25;
              const spanPct = doEquip ? 25 : 60;
              const pct = basePct + ((gi + 1) / totalGems) * spanPct;
              setStep('gems', 'running', `Engastar gemas (${gi + 1}/${totalGems})`, `Socket gems (${gi + 1}/${totalGems})`);
              updateProg(pct, `${gi + 1}/${totalGems} · ${step.heroName} (${humanSlot(step.slotKey)}) · faltam ${leftAfter}`, `${gi + 1}/${totalGems} · ${step.heroName} (${humanSlot(step.slotKey)}) · ${leftAfter} left`);
              try {
                await gemRpc(step.pieceUid, step.gemUid);
                appliedGems++;
                await waitMs(80);
              } catch (_) {
                hasWarn = true;
                reasons.push(`gem:${step.gemUid}:erro`);
              }
            }
            if (stLive && typeof stLive.hydrateInventoryFromServer === 'function') { try { await stLive.hydrateInventoryFromServer(); } catch (_) { /* ignore */ } }
            if (stLive && typeof stLive.persistNow === 'function') { try { stLive.persistNow(); } catch (_) { /* ignore */ } }
            setStep('gems', appliedGems < totalGems ? 'warn' : 'done', `Engastar gemas (${appliedGems}/${totalGems})`, `Socket gems (${appliedGems}/${totalGems})`);
          }
        } else {
          setStep('gems', 'done', 'Engastar gemas (nenhuma gema solta elegivel)', 'Socket gems (no eligible loose gems)');
          if (effScope === 'gems_only') {
            showToast(L('Nenhuma gema solta elegivel para engastar.', 'No eligible loose gems to socket.'), 'ok');
          }
        }
      }

      setStep('verify', 'running', 'Salvando e conferindo itens...', 'Saving and verifying items...');
      updateProg(92, L('Conferindo snapshot anti-perda...', 'Verifying anti-loss snapshot...'), 'Verifying anti-loss snapshot...');
      const afterSnap = captureAccountInventorySnapshot(esmStore ? esmStore.getState() : STATE.save);
      const audit = verifyAccountInventorySnapshot(beforeSnap, afterSnap);
      if (!audit.ok) hasWarn = true;
      setStep('verify', audit.ok ? 'done' : 'warn', audit.ok ? 'Conferido: nenhum item/carta/gema perdido' : 'Atencao: divergencia no snapshot (veja Diag.)', audit.ok ? 'Verified: no item/card/gem lost' : 'Warning: snapshot mismatch (see Diag.)');

      STATE.lastExecutionLog = { timestamp: new Date().toISOString(), scope: effScope, appliedEquip, skippedEquip, appliedGems, reasons, audit };
      lsSet(`${STORAGE_KEYS.lastExecLogPrefix}${getProfileId()}`, STATE.lastExecutionLog);
      STATE.needsGameReloadHint = !audit.ok || (doEquip && !stLive && appliedEquip > 0);
      readSaveReadOnly(true);
      STATE.lastSimulation = buildDetailedSimulationReport(STATE.save, { force: true });

      const partsPt = [];
      const partsEn = [];
      if (doEquip) {
        partsPt.push(`Equip: ${appliedEquip}${skippedEquip ? ` (${skippedEquip} pul.)` : ''}`);
        partsEn.push(`Gear: ${appliedEquip}${skippedEquip ? ` (${skippedEquip} skip)` : ''}`);
      }
      if (doGems) {
        partsPt.push(`Gemas: ${appliedGems}`);
        partsEn.push(`Gems: ${appliedGems}`);
      }
      finalSummaryPt = `${partsPt.join(' · ')} — aguardando novo comando`;
      finalSummaryEn = `${partsEn.join(' · ')} — waiting for next command`;
      if (partsPt.length > 0 && !(effScope === 'gems_only' && appliedGems === 0 && reasons.indexOf('gema_engastar_unavailable') < 0)) {
        showToast(audit.ok ? `${partsPt.join(' · ')} aplicado(s)!` : `${partsPt.join(' · ')} — verifique Diag.`, audit.ok && skippedEquip === 0 ? 'ok' : 'warn');
      }
      return { ok: audit.ok, scope: effScope, appliedEquip, skippedEquip, appliedGems, reasons, audit };
    } finally {
      STATE.approvalRunning = false;
      updateProg(
        100,
        finalSummaryPt || L('Processo finalizado — aguardando novo comando', 'Process finished — waiting for next command'),
        finalSummaryEn || 'Process finished — waiting for next command',
        {
          done: true,
          warn: hasWarn,
          titlePt: hasWarn ? 'Concluido com avisos' : 'Concluido — nada pendente',
          titleEn: hasWarn ? 'Finished with warnings' : 'Done — nothing left',
        }
      );
    }
  }

  function buildOfficialBuilderPayload(save, simReport) {
    const s = save || STATE.save || {};
    const heroes = Array.isArray(s.heroes) ? s.heroes : [];
    const invMap = flushInventoryIndexSync(s);
    const sim = simReport || STATE.lastSimulation || buildDetailedSimulationReport(s, { force: true });
    const proposed = (sim && Array.isArray(sim.proposedTeamSlots)) ? sim.proposedTeamSlots : [];
    const swaps = (sim && Array.isArray(sim.items)) ? sim.items : [];
    const gemSteps = (sim && sim.gemPlan && Array.isArray(sim.gemPlan.steps)) ? sim.gemPlan.steps : [];

    const ascObj = isPlainObject(s.ascension) ? s.ascension : {};
    const ascPairs = Object.keys(ascObj)
      .map((k) => [k, Math.round(num(ascObj[k], 0))])
      .filter((p) => p[1] > 0);

    const b = [];
    for (let pi = 0; pi < Math.min(PARTY_SIZE, proposed.length); pi++) {
      const ps = proposed[pi];
      const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
      const hero = hIdx >= 0 ? heroes[hIdx] : null;
      if (!hero) continue;
      const clsId = matchHeroClassId(hero);
      const clsObj = clsId ? RAGNAIDLE_CLASSES.find((c) => c.id === clsId) : null;
      const d = getHeroDistributedStats(hero);
      const e = [];
      for (let si = 0; si < CANONICAL_EQUIP_SLOTS.length; si++) {
        const sk = CANONICAL_EQUIP_SLOTS[si];
        const sw = swaps.find((x) => x.heroId === ps.heroId && x.slotKey === sk);
        const piece = sw && invMap.has(String(sw.toUid)) ? invMap.get(String(sw.toUid)).item : resolveEquipEntry(hero, sk, invMap).item;
        if (!piece || typeof piece !== 'object') continue;
        const aegis = getItemDefId(piece);
        if (!aegis) continue;
        const cardOv = sim && sim.cardPlan && sim.cardPlan.byHeroSlot && sim.cardPlan.byHeroSlot[ps.heroId] && Array.isArray(sim.cardPlan.byHeroSlot[ps.heroId][sk])
          ? sim.cardPlan.byHeroSlot[ps.heroId][sk]
          : null;
        const cards = cardOv || (Array.isArray(piece.cards) ? piece.cards : []).filter(Boolean).map((c) => (typeof c === 'string' ? c : getItemDefId(c)));
        const traits = Array.isArray(piece.awakenTraits)
          ? piece.awakenTraits.filter(Boolean).map((t) => (typeof t === 'object' ? String(t.trait || t.id || t.name || '') : String(t))).filter(Boolean)
          : getItemMarcos(piece).map((t) => String(t).toLowerCase());
        const curGems = (Array.isArray(piece.gemas) ? piece.gemas : (Array.isArray(piece.gems) ? piece.gems : [])).filter(Boolean).map((g) => {
          const pg = extractGemLines(g, invMap);
          return pg.lines.length > 0 ? [pg.rarity, pg.lines] : null;
        }).filter(Boolean);
        const extraGems = gemSteps
          .filter((gs) => gs.heroId === ps.heroId && gs.slotKey === sk && Array.isArray(gs.gemCompact) && Array.isArray(gs.gemCompact[1]) && gs.gemCompact[1].length > 0)
          .map((gs) => [normalizeBuilderRarity(gs.gemCompact[0]), gs.gemCompact[1]]);
        const allGems = curGems.concat(extraGems);
        if (allGems.length > 0) e.push([sk, aegis, getItemRefine(piece), getItemAwakening(piece), cards, traits, allGems]);
        else if (traits.length > 0) e.push([sk, aegis, getItemRefine(piece), getItemAwakening(piece), cards, traits]);
        else e.push([sk, aegis, getItemRefine(piece), getItemAwakening(piece), cards]);
      }

      const spHero = sim && sim.skillPlan && sim.skillPlan[ps.heroId] ? sim.skillPlan[ps.heroId] : null;
      const lvSrc = (spHero && spHero.changed && isPlainObject(spHero.levels))
        ? spHero.levels
        : ((hero.loadout && isPlainObject(hero.loadout.levels)) ? hero.loadout.levels : (isPlainObject(hero.skills) ? hero.skills : {}));
      const k = Object.keys(lvSrc)
        .map((id) => [id, Math.round(num(lvSrc[id], 0))])
        .filter((p) => p[1] > 0);

      const look = isPlainObject(hero.look) ? hero.look : null;
      const hair = Math.max(1, Math.min(24, Math.round(num(look ? look.hair : hero.hair, 1))));
      const hairColor = Math.max(0, Math.min(8, Math.round(num(look ? look.hairColor : hero.hairColor, 0))));
      const mounted = (look ? !!look.mounted : !!hero.mounted) ? 1 : 0;
      const outfit = (look ? num(look.outfit, 0) : num(hero.outfit, 0)) === 1 ? 1 : 0;
      const entry = {
        v: 1,
        c: String(hero.classKey || (clsObj ? clsObj.builderKey : 'Swordman|A|third')),
        g: String(hero.gender || '').toLowerCase().startsWith('f') ? 'f' : 'm',
        s: [d.str, d.agi, d.vit, d.int, d.dex, d.luk],
        e,
        k,
        x: ascPairs,
      };
      if (look || hair !== 1 || hairColor !== 0 || mounted || outfit) entry.l = [hair, hairColor, mounted, outfit];
      const recArch = String((spHero && spHero.recommendedArchetype) || (hero.loadout && hero.loadout.arquetipo) || '').trim();
      if (recArch) entry.a = recArch;
      if (hero.loadout && hero.loadout.ramo === 'NIN') entry.r = 'NIN';
      if (isPlainObject(hero.loadout)) {
        const o = {};
        const coreArr = (spHero && spHero.changed && Array.isArray(spHero.cores)) ? spHero.cores : (Array.isArray(hero.loadout.cores) ? hero.loadout.cores : (Array.isArray(hero.loadout.core) ? hero.loadout.core : []));
        const supArr = (spHero && spHero.changed && Array.isArray(spHero.supports)) ? spHero.supports : (Array.isArray(hero.loadout.supports) ? hero.loadout.supports : (Array.isArray(hero.loadout.support) ? hero.loadout.support : []));
        const pasArr = (spHero && spHero.changed && Array.isArray(spHero.passives)) ? spHero.passives : (Array.isArray(hero.loadout.passives) ? hero.loadout.passives : (Array.isArray(hero.loadout.passive) ? hero.loadout.passive : []));
        if (coreArr.length) o.c = coreArr.slice();
        if (supArr.length) o.s = supArr.slice();
        if (pasArr.length) o.p = pasArr.slice();
        if (Object.keys(o).length) entry.o = o;
        const cpHero = sim && sim.companionPlan && sim.companionPlan[ps.heroId] ? sim.companionPlan[ps.heroId] : null;
        const comp = isPlainObject(hero.loadout.companion) ? hero.loadout.companion : null;
        if (comp) {
          const yObj = {};
          if (comp.homun && comp.homun.species) {
            const targetSp = (cpHero && cpHero.toSpecies) ? cpHero.toSpecies : String(comp.homun.species);
            const hLv = resolveHeroHomunLevel(hero, targetSp);
            yObj.h = [targetSp, hLv >= 100 ? hLv : 100];
          }
          if (typeof comp.elem === 'string' && comp.elem) yObj.e = comp.elem;
          if (typeof comp.turret === 'string' && comp.turret) yObj.t = comp.turret;
          if (typeof comp.brisa === 'string' && comp.brisa) yObj.b = comp.brisa;
          if (typeof comp.talisma === 'string' && comp.talisma) yObj.k = comp.talisma;
          if (Object.keys(yObj).length) entry.y = yObj;
        }
      }
      if (hero.pet && hero.pet.aegis) entry.q = String(hero.pet.aegis);
      b.push(entry);
    }
    return { v: 3, b, g: PARTY_SIZE, c: null };
  }

  function bytesToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function encodeBuilderHashAsync(payloadObj) {
    const json = JSON.stringify(payloadObj || { v: 3, b: [], g: 4, c: null });
    const raw = (typeof TextEncoder === 'function')
      ? new TextEncoder().encode(json)
      : new Uint8Array(json.split('').map((c) => c.charCodeAt(0) & 0xff));
    if (typeof window.__rioTestDeflateRaw === 'function') {
      const comp = window.__rioTestDeflateRaw(raw);
      return bytesToBase64Url(comp instanceof Uint8Array ? comp : new Uint8Array(comp));
    }
    if (typeof CompressionStream === 'function') {
      try {
        const cs = new CompressionStream('deflate-raw');
        const writer = cs.writable.getWriter();
        writer.write(raw);
        writer.close();
        const resp = new Response(cs.readable);
        const ab = await resp.arrayBuffer();
        return bytesToBase64Url(new Uint8Array(ab));
      } catch (_) { /* fall through */ }
    }
    return bytesToBase64Url(raw);
  }

  async function openOfficialBuilderForTeam() {
    if (!STATE.save) return '';
    const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { force: true });
    const payload = buildOfficialBuilderPayload(STATE.save, sim);
    const hash = await encodeBuilderHashAsync(payload);
    const url = `${GAME_ORIGIN}/wiki/builder#z=${hash}`;
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).catch(() => {}); } catch (_) { /* ignore */ }
    postDesktop('open_external_url', { url });
    showToast(L('Builder oficial aberto com a build otimizada! (link copiado)', 'Official Builder opened with optimized build! (link copied)'), 'ok');
    return url;
  }

  // --------------------------------------------------- Minimalist Site-Parity UI
  function injectStyles() {
    const old = document.getElementById(STYLE_ID);
    if (old) old.remove();
    const s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent = `
#${ROOT_ID} { --bg:#0f1426; --card:#141b34; --bdr:#3a4a78; --gold:#e6b84c; --goldHi:#f6d884; --txt:#f4efe2; --muted:#9aa7cc; --ok:#3cd070; --warn:#f0a83c; --err:#e85d68; position:fixed; top:64px; right:12px; z-index:2147483000; font-family:'Segoe UI',system-ui,sans-serif; font-size:12px; color:var(--txt); line-height:1.38; }
#${ROOT_ID} * { box-sizing:border-box; }
#${ROOT_ID} .rio-pill { background:#182140; color:var(--goldHi); border:1px solid var(--gold); border-radius:999px; padding:7px 14px; font-weight:700; cursor:pointer; }
#${ROOT_ID} .rio-panel { width:440px; max-width:calc(100vw - 24px); max-height:calc(100vh - 96px); display:flex; flex-direction:column; background:rgba(15,20,38,0.98); border:1.5px solid var(--gold); border-radius:12px; overflow:hidden; box-shadow:0 12px 36px rgba(0,0,0,0.7); }
#${ROOT_ID} .rio-panel.wide { width:680px; }
#${ROOT_ID} .rio-hdr { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:9px 11px; background:linear-gradient(90deg,#1f2d59,#162040); border-bottom:1px solid rgba(230,184,76,0.5); }
#${ROOT_ID} .rio-title { font-weight:800; color:var(--goldHi); font-size:13px; display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
#${ROOT_ID} .rio-sub { font-size:10px; color:var(--muted); }
#${ROOT_ID} .rio-lic-pill { display:inline-block; padding:1px 7px; border-radius:999px; font-size:9.5px; font-weight:800; border:1px solid transparent; }
#${ROOT_ID} .rio-lic-pill.ok { background:rgba(60,208,112,0.2); color:#8af0ab; border-color:rgba(60,208,112,0.55); }
#${ROOT_ID} .rio-lic-pill.warn { background:rgba(240,168,60,0.22); color:#ffd88c; border-color:rgba(240,168,60,0.6); }
#${ROOT_ID} .rio-lic-pill.err { background:rgba(232,93,104,0.22); color:#ffb3ba; border-color:rgba(232,93,104,0.6); }
#${ROOT_ID} .rio-drift-banner { background:rgba(240,168,60,0.16); border-bottom:1px solid var(--warn); padding:6px 10px; display:flex; align-items:center; justify-content:space-between; gap:6px; font-size:10.5px; color:#ffe2a8; }
#${ROOT_ID} .rio-tabs { display:flex; background:#12192e; border-bottom:1px solid rgba(230,184,76,0.4); }
#${ROOT_ID} .rio-tab { flex:1 1 auto; background:transparent; color:var(--muted); border:0; border-bottom:2px solid transparent; padding:7px 8px; cursor:pointer; font-weight:700; font-size:10.8px; }
#${ROOT_ID} .rio-tab.active { color:var(--goldHi); border-bottom-color:var(--gold); background:rgba(230,184,76,0.1); }
#${ROOT_ID} .rio-body { padding:10px 11px; overflow-y:auto; flex:1 1 auto; }
#${ROOT_ID} .rio-step { background:var(--card); border:1px solid rgba(90,108,160,0.45); border-radius:10px; padding:10px; margin-bottom:9px; }
#${ROOT_ID} .rio-step.result { border-color:rgba(230,184,76,0.72); }
#${ROOT_ID} .rio-step-hdr { display:flex; align-items:center; justify-content:space-between; margin-bottom:7px; }
#${ROOT_ID} .rio-step-title { display:flex; align-items:center; gap:7px; font-weight:800; font-size:12.5px; }
#${ROOT_ID} .rio-num { width:20px; height:20px; border-radius:999px; display:inline-flex; align-items:center; justify-content:center; background:var(--gold); color:#12172a; font-size:11px; font-weight:900; }
#${ROOT_ID} .rio-sub-lbl { display:flex; align-items:center; gap:5px; font-size:10px; font-weight:800; text-transform:uppercase; color:#c4cfe9; margin:7px 0 4px; }
#${ROOT_ID} .rio-let { width:16px; height:16px; border-radius:999px; border:1px solid var(--gold); color:var(--goldHi); display:inline-flex; align-items:center; justify-content:center; font-size:9px; }
#${ROOT_ID} .rio-grid2 { display:grid; grid-template-columns:repeat(2,1fr); gap:6px; }
#${ROOT_ID} .rio-panel.wide .rio-grid2.cols3 { grid-template-columns:repeat(3,1fr); }
#${ROOT_ID} .rio-panel.wide .rio-grid2.cols4 { grid-template-columns:repeat(4,1fr); }
#${ROOT_ID} .rio-choice { display:flex; flex-direction:column; align-items:flex-start; text-align:left; background:#0d1326; color:var(--txt); border:1px solid rgba(74,92,138,0.55); border-radius:8px; padding:7px 9px; cursor:pointer; }
#${ROOT_ID} .rio-choice.active { border-color:var(--gold); background:rgba(230,184,76,0.14); }
#${ROOT_ID} .rio-choice strong { font-size:11px; } #${ROOT_ID} .rio-choice.active strong { color:var(--goldHi); }
#${ROOT_ID} .rio-choice small { font-size:9.5px; color:var(--muted); }
#${ROOT_ID} .rio-row { display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; }
#${ROOT_ID} .rio-btn { background:#212e54; color:var(--txt); border:1px solid var(--bdr); border-radius:6px; padding:4px 9px; cursor:pointer; font-size:10.5px; font-weight:700; }
#${ROOT_ID} .rio-btn.pri { background:linear-gradient(135deg,#f0c558,#c8962e); color:#12172a; border-color:var(--goldHi); }
#${ROOT_ID} .rio-btn.gem { background:linear-gradient(135deg,#6b52c9,#4e3b9e); color:#f5f2ff; border-color:rgba(178,156,255,0.7); }
#${ROOT_ID} .rio-btn:disabled { opacity:0.5; cursor:not-allowed; }
#${ROOT_ID} .rio-cta-row { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
#${ROOT_ID} .rio-cta-row .rio-btn.pri { flex:1 1 160px; padding:7px 10px; font-size:11.5px; font-weight:800; }
#${ROOT_ID} .rio-big-dps { font-size:21px; font-weight:900; color:#fff; }
#${ROOT_ID} .rio-gain { padding:2px 8px; border-radius:999px; background:rgba(34,130,74,0.25); border:1px solid rgba(72,214,128,0.55); color:#8af0ab; font-size:11px; font-weight:800; }
#${ROOT_ID} .rio-hero-grid { display:grid; grid-template-columns:repeat(2,1fr); gap:6px; margin:7px 0; }
#${ROOT_ID} .rio-panel.wide .rio-hero-grid { grid-template-columns:repeat(4,1fr); }
#${ROOT_ID} .rio-hero { background:#0d1326; border:1px solid rgba(74,92,138,0.55); border-radius:8px; padding:7px 8px; cursor:pointer; }
#${ROOT_ID} .rio-hero.sel { border-color:var(--goldHi); box-shadow:0 0 0 1px var(--gold); }
#${ROOT_ID} .rio-badge { display:inline-block; padding:1px 6px; border-radius:4px; font-size:9.5px; font-weight:700; background:#233059; }
#${ROOT_ID} .rio-badge.ok { background:rgba(60,208,112,0.18); color:#8af0ab; }
#${ROOT_ID} .rio-badge.warn { background:rgba(240,168,60,0.2); color:#ffd486; }
#${ROOT_ID} .rio-badge.dps { background:rgba(224,78,86,0.22); color:#ffbbc0; }
#${ROOT_ID} .rio-badge.tank { background:rgba(70,140,232,0.22); color:#b5d6ff; }
#${ROOT_ID} .rio-badge.support { background:rgba(58,196,132,0.22); color:#9df5ca; }
#${ROOT_ID} .rio-badge.mythic { background:rgba(212,68,68,0.28); color:#ffc2c2; }
#${ROOT_ID} .rio-badge.legendary { background:rgba(230,176,56,0.25); color:#ffe5a3; }
#${ROOT_ID} .rio-badge.epic { background:rgba(154,96,224,0.24); color:#e2c8ff; }
#${ROOT_ID} .rio-subtabs { display:flex; flex-wrap:wrap; gap:2px; border-bottom:1px solid rgba(86,102,150,0.5); margin-bottom:8px; }
#${ROOT_ID} .rio-subtab { background:transparent; border:0; border-bottom:2px solid transparent; color:var(--muted); padding:6px 7px; font-size:10.5px; font-weight:700; cursor:pointer; }
#${ROOT_ID} .rio-subtab.active { color:var(--goldHi); border-bottom-color:var(--gold); }
#${ROOT_ID} .rio-cnt { background:rgba(58,74,120,0.5); border-radius:999px; padding:0 5px; font-size:9px; }
#${ROOT_ID} .rio-upg { display:flex; gap:9px; background:#0d1326; border:1px solid rgba(74,92,138,0.5); border-left:3px solid #59d98e; border-radius:8px; padding:7px 9px; margin-bottom:6px; }
#${ROOT_ID} .rio-upg.chase { border-left-color:#e06161; }
#${ROOT_ID} .rio-upg-pct { flex:0 0 50px; display:flex; align-items:center; justify-content:center; font-weight:900; color:#7ef2a6; border-right:1px solid rgba(74,92,138,0.35); padding-right:6px; }
#${ROOT_ID} .rio-upg-body { flex:1 1 auto; min-width:0; }
#${ROOT_ID} .rio-diff { background:#0a0f1f; border:1px solid rgba(74,92,138,0.5); border-radius:8px; padding:7px 9px; margin-bottom:6px; }
#${ROOT_ID} .rio-diff-row { padding:5px 0; border-top:1px solid rgba(58,74,120,0.35); }
#${ROOT_ID} .rio-diff-row:first-child { border-top:0; }
#${ROOT_ID} .rio-old { color:#8c98b8; text-decoration:line-through; }
#${ROOT_ID} .rio-new { color:#fff; font-weight:700; }
#${ROOT_ID} .rio-tag { display:inline-block; padding:1px 6px; border-radius:999px; font-size:9px; font-weight:700; background:rgba(74,94,142,0.28); color:#cdd9fa; }
#${ROOT_ID} .rio-tag.miss { background:rgba(224,78,86,0.22); color:#ffbfc4; }
#${ROOT_ID} .rio-tag.add { background:rgba(230,184,76,0.22); color:#ffe49c; }
#${ROOT_ID} .rio-stat-grid { display:grid; grid-template-columns:repeat(6,1fr); gap:4px; margin-top:4px; }
#${ROOT_ID} .rio-stat { background:#0a0f1f; border:1px solid rgba(74,92,138,0.45); border-radius:6px; padding:4px 2px; text-align:center; }
#${ROOT_ID} .rio-stat.chg { border-color:var(--gold); background:rgba(46,38,20,0.4); }
#${ROOT_ID} .rio-stat .k { font-size:8.5px; color:var(--muted); font-weight:700; }
#${ROOT_ID} .rio-stat .v { font-size:11.5px; font-weight:800; }
#${ROOT_ID} .rio-stat .d { font-size:8.5px; font-weight:800; color:#8af0ab; }
#${ROOT_ID} .rio-stat .d.neg { color:#ffd486; }
#${ROOT_ID} .rio-details { background:#11172b; border:1px solid var(--bdr); border-radius:8px; margin-top:6px; }
#${ROOT_ID} .rio-details > summary { cursor:pointer; padding:5px 8px; font-weight:700; font-size:10px; display:flex; justify-content:space-between; list-style:none; }
#${ROOT_ID} .rio-details-body { padding:6px 8px; border-top:1px solid rgba(58,74,120,0.4); }
#${ROOT_ID} .rio-mono { font-family:Consolas,monospace; font-size:9.5px; color:#c8d4f4; word-break:break-word; }
#${ROOT_ID} .rio-toast { position:fixed; bottom:18px; right:18px; padding:8px 12px; border-radius:8px; border:1px solid var(--gold); background:#161f3b; font-size:11px; font-weight:700; z-index:2147483001; }
#${ROOT_ID} .rio-toast.ok { border-color:var(--ok); } #${ROOT_ID} .rio-toast.warn { border-color:var(--warn); }
#${ROOT_ID} input[type="range"] { accent-color:var(--gold); width:100%; }
#${ROOT_ID} .rio-bar { height:5px; background:#1c2544; border-radius:999px; overflow:hidden; margin-top:2px; }
#${ROOT_ID} .rio-bar > div { height:100%; background:linear-gradient(90deg,var(--gold),var(--ok)); }
#${ROOT_ID} .rio-kpi { background:#0d1326; border:1px solid var(--bdr); border-radius:7px; padding:6px 8px; }
#${ROOT_ID} .rio-dmg-compare { display:grid; grid-template-columns:1fr auto 1fr; gap:6px; align-items:stretch; margin-bottom:7px; }
#${ROOT_ID} .rio-dmg-box { background:#0a0f1f; border:1px solid rgba(90,108,160,0.45); border-radius:8px; padding:7px 9px; font-variant-numeric:tabular-nums; }
#${ROOT_ID} .rio-dmg-box.opt { background:linear-gradient(135deg,rgba(24,52,44,0.65),rgba(13,25,44,0.92)); border-color:rgba(60,208,112,0.68); }
#${ROOT_ID} .rio-dmg-lbl { font-size:9px; font-weight:700; text-transform:uppercase; color:var(--muted); letter-spacing:0.3px; }
#${ROOT_ID} .rio-dmg-val { font-size:17px; font-weight:900; color:#fff; line-height:1.15; margin-top:2px; }
#${ROOT_ID} .rio-dmg-box.now .rio-dmg-val { color:#cfd8f0; font-size:15px; }
#${ROOT_ID} .rio-dmg-arrow { display:flex; align-items:center; justify-content:center; color:var(--goldHi); font-weight:900; font-size:15px; }
#${ROOT_ID} .rio-dmg-bars { display:flex; flex-direction:column; gap:3px; margin:4px 0 6px; }
#${ROOT_ID} .rio-dmg-brow { display:grid; grid-template-columns:46px 1fr 56px; align-items:center; gap:5px; font-size:9px; color:var(--muted); font-variant-numeric:tabular-nums; }
#${ROOT_ID} .rio-dmg-track { height:6px; background:#090d1b; border-radius:999px; overflow:hidden; }
#${ROOT_ID} .rio-dmg-fill-now { height:100%; background:#5c6fa3; border-radius:999px; }
#${ROOT_ID} .rio-dmg-fill-opt { height:100%; background:linear-gradient(90deg,var(--gold),var(--ok)); border-radius:999px; }
#${ROOT_ID} .rio-share-stack { display:flex; height:8px; border-radius:999px; overflow:hidden; background:#090d1b; border:1px solid rgba(90,108,160,0.4); margin:4px 0 3px; }
#${ROOT_ID} .rio-share-seg.dps { background:#e8626b; }
#${ROOT_ID} .rio-share-seg.support { background:#3cd070; }
#${ROOT_ID} .rio-share-seg.tank { background:#4b94f0; }
#${ROOT_ID} .rio-hero-share-bar { height:4px; background:#141d38; border-radius:999px; overflow:hidden; margin:3px 0 2px; }
#${ROOT_ID} .rio-hero-share-fill.dps { height:100%; background:#e8626b; }
#${ROOT_ID} .rio-hero-share-fill.support { height:100%; background:#3cd070; }
#${ROOT_ID} .rio-hero-share-fill.tank { height:100%; background:#4b94f0; }
#${ROOT_ID} .rio-abyss-sum { background:#0a0f1f; border:1px solid rgba(230,184,76,0.45); border-radius:8px; padding:7px 9px; margin-bottom:7px; font-variant-numeric:tabular-nums; }
@keyframes rio-spin { to { transform:rotate(360deg); } }
#${ROOT_ID} .rio-loading-card { background:#111a36; border-bottom:1.5px solid var(--gold); padding:8px 11px; }
#${ROOT_ID} .rio-loading-card.done { background:#0f1d2e; border-bottom-color:var(--ok); }
#${ROOT_ID} .rio-loading-card.warn { background:#1e1918; border-bottom-color:var(--warn); }
#${ROOT_ID} .rio-spinner { width:12px; height:12px; border:2px solid rgba(230,184,76,0.28); border-top-color:var(--goldHi); border-radius:999px; display:inline-block; animation:rio-spin 0.8s linear infinite; flex:0 0 12px; }
#${ROOT_ID} .rio-prog-bar { height:7px; background:#090d1b; border:1px solid rgba(90,108,160,0.45); border-radius:999px; overflow:hidden; margin:5px 0 4px; }
#${ROOT_ID} .rio-prog-fill { height:100%; background:linear-gradient(90deg,var(--gold),var(--ok)); transition:width 0.18s ease; }
#${ROOT_ID} .rio-step-list { display:flex; flex-direction:column; gap:2px; margin-top:4px; }
#${ROOT_ID} .rio-step-item { display:flex; align-items:center; gap:6px; font-size:10px; color:var(--muted); }
#${ROOT_ID} .rio-step-item.done { color:#8af0ab; }
#${ROOT_ID} .rio-step-item.running { color:var(--goldHi); font-weight:700; }
#${ROOT_ID} .rio-step-item.warn { color:#ffd486; }
#${ROOT_ID} .rio-prog-close { background:transparent; border:1px solid rgba(154,167,204,0.4); color:var(--muted); border-radius:4px; padding:0 5px; font-size:10px; cursor:pointer; }
#${ROOT_ID} .rio-prog-close:hover { color:#fff; border-color:var(--gold); }
`;
    document.head.appendChild(s);
  }

  let rootEl = null;
  function ensureRoot() {
    if (!rootEl || !document.body.contains(rootEl)) {
      const ex = document.getElementById(ROOT_ID);
      if (ex) ex.remove();
      rootEl = document.createElement('div');
      rootEl.id = ROOT_ID;
      document.body.appendChild(rootEl);
      clampPanel();
    }
    return rootEl;
  }
  function clampPanel() {
    if (!rootEl) return;
    const maxR = Math.max(8, window.innerWidth - (STATE.wideMode ? 700 : 454));
    const maxT = Math.max(8, window.innerHeight - 120);
    rootEl.style.top = `${Math.min(64, maxT)}px`;
    rootEl.style.right = `${Math.min(12, maxR)}px`;
  }
  function showToast(msg, kind) {
    STATE.toast = { message: String(msg || ''), kind: kind || 'ok' };
    if (STATE.toastTimer !== null) clearTimeout(STATE.toastTimer);
    STATE.toastTimer = setTimeout(() => { STATE.toast = null; STATE.toastTimer = null; scheduleRender(); }, 4000);
    scheduleRender();
  }

  function formatLicenseBadge() {
    const li = STATE.licenseInfo;
    if (!li) return '';
    if (!li.isValid) {
      return `<span class="rio-lic-pill err">🔑 ${esc(getLang() === 'en' ? (li.labelEn || 'Pending') : (li.labelPt || 'Pendente'))}</span>`;
    }
    const remSec = num(li.remainingSeconds, 0);
    const cls = remSec > 7 * 86400 ? 'ok' : (remSec >= 86400 ? 'warn' : 'err');
    const lbl = getLang() === 'en' ? li.labelEn : li.labelPt;
    return `<span class="rio-lic-pill ${cls}" title="${esc(li.expiresAt || '')}">🔑 ${esc(lbl || 'Ativa')}</span>`;
  }

  function humanSlot(sk) {
    const map = { rightHand: L('Arma', 'Weapon'), leftHand: L('Escudo / Mao Esq.', 'Shield'), armor: L('Armadura', 'Armor'), garment: L('Capa', 'Garment'), shoes: L('Botas', 'Shoes'), headTop: L('Chapeu (topo)', 'Head (top)'), headMid: L('Chapeu (meio)', 'Head (mid)'), headLow: L('Chapeu (baixo)', 'Head (low)'), acc1: L('Acessorio 1', 'Acc 1'), acc2: L('Acessorio 2', 'Acc 2') };
    return map[sk] || sk;
  }
  function humanRole(r) {
    const nr = normalizeRole(r);
    return nr === 'tank' ? L('Tanque', 'Tank') : (nr === 'support' ? L('Suporte', 'Support') : 'DPS');
  }
  function humanRarity(r) {
    const low = String(r || '').trim().toLowerCase();
    if (low === 'mythic') return L('Mítico', 'Mythic');
    if (low === 'legendary') return L('Lendário', 'Legendary');
    if (low === 'epic') return L('Épico', 'Epic');
    if (low === 'rare') return L('Raro', 'Rare');
    if (low === 'common') return L('Comum', 'Common');
    return String(r || '');
  }
  function humanClassName(cls) {
    if (!cls) return '';
    return getLang() === 'en' ? (cls.en || cls.name) : (cls.pt || cls.name);
  }
  function humanStatName(k) {
    const low = String(k || '').trim().toLowerCase();
    const mapPt = {
      atk_pct: 'ATQ%', atkpct: 'ATQ%', matk_pct: 'MATQ%', matkpct: 'MATQ%',
      dano_perto: 'Dano Curto', dano_longe: 'Dano Longo', chefe: 'Dano em Chefe', bossdmg: 'Dano em Chefe',
      crit: 'Crítico', critdmg: 'Dano Crítico', hp_pct: 'HP%', hppct: 'HP%', sp_pct: 'SP%',
      red_geral: 'Red. Geral', dmg_red: 'Red. Dano', dot_mastery: 'Maestria DoT', buff_pot: 'Pot. Buff',
      guard_mastery: 'Maestria Guarda', cdr: 'Recarga', flee: 'Esquiva', def: 'DEF', mdef: 'MDEF',
      hp: 'HP', sp: 'SP', str: 'FOR', agi: 'AGI', vit: 'VIT', int: 'INT', dex: 'DES', luk: 'SOR',
      tam_large: 'Grande', tam_medium: 'Médio', tam_small: 'Pequeno',
      raca_demon: 'Demônio', raca_angel: 'Anjo', raca_demihuman: 'Humanoide', raca_undead: 'Morto-Vivo',
      raca_formless: 'Sem Forma', raca_brute: 'Bruto', raca_fish: 'Peixe', raca_insect: 'Inseto',
      raca_plant: 'Planta', raca_dragon: 'Dragão',
    };
    const mapEn = {
      atk_pct: 'ATK%', atkpct: 'ATK%', matk_pct: 'MATK%', matkpct: 'MATK%',
      dano_perto: 'Melee DMG', dano_longe: 'Ranged DMG', chefe: 'Boss DMG', bossdmg: 'Boss DMG',
      crit: 'Crit', critdmg: 'Crit DMG', hp_pct: 'HP%', hppct: 'HP%', sp_pct: 'SP%',
      red_geral: 'All Red.', dmg_red: 'DMG Red.', dot_mastery: 'DoT Mastery', buff_pot: 'Buff Pot.',
      guard_mastery: 'Guard Mastery', cdr: 'CDR', flee: 'Flee', def: 'DEF', mdef: 'MDEF',
      hp: 'HP', sp: 'SP', str: 'STR', agi: 'AGI', vit: 'VIT', int: 'INT', dex: 'DEX', luk: 'LUK',
      tam_large: 'Large', tam_medium: 'Medium', tam_small: 'Small',
      raca_demon: 'Demon', raca_angel: 'Angel', raca_demihuman: 'Demi-Human', raca_undead: 'Undead',
      raca_formless: 'Formless', raca_brute: 'Brute', raca_fish: 'Fish', raca_insect: 'Insect',
      raca_plant: 'Plant', raca_dragon: 'Dragon',
    };
    return getLang() === 'en' ? (mapEn[low] || k) : (mapPt[low] || k);
  }

  function renderDamageVisualizerHtml(sim) {
    const beforeDps = Math.max(1, num(sim && sim.dps && sim.dps.before && sim.dps.before.modeDps, 1));
    const afterDps = Math.max(beforeDps, num(sim && sim.dps && sim.dps.after && sim.dps.after.modeDps, beforeDps));
    const deltaAbs = Math.max(0, afterDps - beforeDps);
    const deltaPct = num(sim && sim.dps && sim.dps.deltaPct, 0);
    const nowBarPct = Math.max(4, Math.min(100, Math.round((beforeDps / afterDps) * 100)));
    const eqCnt = Array.isArray(sim && sim.items) ? sim.items.length : 0;
    const gmCnt = (sim && sim.gemPlan && Array.isArray(sim.gemPlan.steps)) ? sim.gemPlan.steps.length : 0;
    const partyMul = num(sim && sim.dps && sim.dps.partyMulAfter, 1);
    const buffPct = Math.round((partyMul - 1) * 100);
    const slots = (sim && Array.isArray(sim.proposedTeamSlots)) ? sim.proposedTeamSlots : [];
    const stackHtml = slots.map((sl) => {
      const sh = Math.max(2, num(sl.sharePct, Math.round(100 / Math.max(1, slots.length))));
      return `<div class="rio-share-seg ${esc(sl.role)}" style="width:${sh}%;" title="${esc(sl.name)}: ${sh}% (${fmtCompactNumber(sl.dpsEst)}/s)"></div>`;
    }).join('');
    const legendHtml = slots.map((sl) => `<span style="font-size:9px;color:#c9d3ec;">${esc(sl.name)} <strong>${num(sl.sharePct, 0)}%</strong></span>`).join(' · ');
    return `
      <div class="rio-dmg-compare">
        <div class="rio-dmg-box now">
          <div class="rio-dmg-lbl">${L('Hoje', 'Current')}</div>
          <div class="rio-dmg-val">${fmtCompactNumber(beforeDps)}<span style="font-size:10px;color:var(--muted);">/s</span></div>
          <div class="rio-sub">${L('build atual', 'current build')}</div>
        </div>
        <div class="rio-dmg-arrow">→</div>
        <div class="rio-dmg-box opt">
          <div class="rio-row" style="flex-wrap:nowrap;">
            <span class="rio-dmg-lbl" style="color:#8af0ab;">${L('Otimizado', 'Optimized')}</span>
            <span class="rio-gain" style="font-size:9.5px;padding:1px 6px;">${deltaAbs > 0 ? `+${deltaPct.toFixed(1)}%` : 'OK'}</span>
          </div>
          <div class="rio-dmg-val">${fmtCompactNumber(afterDps)}<span style="font-size:10px;color:#9de2b8;">/s</span></div>
          <div class="rio-sub" style="color:#8af0ab;">${deltaAbs > 0 ? `+${fmtCompactNumber(deltaAbs)}/s` : L('ja no maximo', 'already maxed')}</div>
        </div>
      </div>
      <div class="rio-dmg-bars">
        <div class="rio-dmg-brow"><span>${L('Hoje', 'Now')}</span><div class="rio-dmg-track"><div class="rio-dmg-fill-now" style="width:${nowBarPct}%;"></div></div><span style="text-align:right;">${nowBarPct}%</span></div>
        <div class="rio-dmg-brow"><span style="color:#8af0ab;font-weight:700;">${L('Depois', 'After')}</span><div class="rio-dmg-track"><div class="rio-dmg-fill-opt" style="width:100%;"></div></div><span style="text-align:right;color:#8af0ab;font-weight:700;">100%</span></div>
      </div>
      <div class="rio-sub" style="margin-top:4px;">${L('Divisao de dano no grupo:', 'Party damage share:')} ${eqCnt} ${L('equip.', 'gear')} · ${gmCnt} ${L('gema(s)', 'gem(s)')}${buffPct > 5 ? ` · <span style="color:#8af0ab;">${L('Buffs suporte', 'Support buffs')}: +${buffPct}%</span>` : ''}</div>
      <div class="rio-share-stack">${stackHtml}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px;">${legendHtml}</div>`;
  }

  function renderHeroDiffHtml(sim) {
    const slots = (sim && sim.proposedTeamSlots) || [];
    if (!slots.length || !STATE.save) return '';
    const items = (sim && sim.items) || [];
    const cnt = (hid) => items.filter((it) => it.heroId === hid).length;
    let activeId = STATE.selectedDiffHeroId;
    if (!slots.some((s) => s.heroId === activeId)) {
      const hit = slots.find((s) => cnt(s.heroId) > 0);
      activeId = hit ? hit.heroId : slots[0].heroId;
    }
    const pills = slots.map((sl) => `<button class="rio-btn ${sl.heroId === activeId ? 'pri' : ''}" style="padding:2px 8px;font-size:10px;border-radius:999px;" data-act="diff-hero" data-hero-id="${esc(sl.heroId)}">${esc(sl.name)} (${cnt(sl.heroId) || 'OK'})</button>`).join(' ');
    const selItems = items.filter((it) => it.heroId === activeId);
    const rows = selItems.map((it) => `<div class="rio-diff-row">
      <div class="rio-row"><strong style="color:var(--goldHi);font-size:10.5px;">${esc(humanSlot(it.slotKey))}</strong><span style="color:#8af0ab;font-weight:700;font-size:10px;">+${fmtCompactNumber(it.estimatedDpsDelta)}/s</span></div>
      <div style="font-size:10.5px;margin-top:2px;"><span class="rio-old">${esc(it.fromLabel)}</span> → <span class="rio-new">${esc(it.toLabel)}</span> <span class="rio-tag">${esc(getLang() === 'en' ? it.originEn : it.originPt)}</span></div>
    </div>`).join('');
    return `<div class="rio-diff"><div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:5px;">${pills}</div>${rows || `<div class="rio-sub" style="color:#8af0ab;">✓ ${L('Tudo otimizado neste heroi.', 'All optimal on this hero.')}</div>`}</div>`;
  }

  function renderActionableTabs(sim) {
    const ap = sim && sim.actionablePlans;
    if (!ap) return '';
    const sub = STATE.activeActionSubtab || 'do_now';
    const tb = (id, lbl, n) => `<button class="rio-subtab ${sub === id ? 'active' : ''}" data-act="subtab" data-subtab="${id}">${esc(lbl)} <span class="rio-cnt">${n}</span></button>`;
    const renderAwaken = (u, isFut) => {
      const sel = Math.max(u.nextStar, Math.min(10, Math.round(num(STATE.awakeningSliderByItem[u.itemKey], u.nextStar))));
      const st = (u.projection || []).find((p) => p.star === sel) || u.projection[0];
      return `<div class="rio-upg"><div class="rio-upg-pct">+${st ? st.gainPct : u.gainPct}%</div><div class="rio-upg-body">
        <strong style="font-size:11px;">${esc(u.itemName)} <span style="color:var(--goldHi);">★${u.curStar} → ★${u.nextStar}</span></strong>
        <div class="rio-sub">${esc(u.heroName)} · ${esc(humanSlot(u.slotKey))}</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin:3px 0;"><span class="rio-tag ${isFut ? 'miss' : 'add'}">${isFut ? L(`voce tem ${u.copiesOwned}, faltam ${u.copiesMissing}`, `have ${u.copiesOwned}, need ${u.copiesMissing}`) : L(`${u.copiesOwned} livres`, `${u.copiesOwned} free`)}</span><span class="rio-tag">${L(`chance ${u.chancePct}%`, `${u.chancePct}%`)}</span><span class="rio-tag">${fmtCompactNumber(u.zenyCost)} zeny</span></div>
        ${st ? `<input type="range" min="${u.nextStar}" max="10" value="${sel}" data-act="awaken-slider" data-item-key="${esc(u.itemKey)}" /><div class="rio-bar"><div style="width:${Math.round(sel * 10)}%;"></div></div><div class="rio-sub">★${sel}: +${st.gainPct}% · ${st.cumCopies} cop. · ${fmtCompactNumber(st.cumZeny)} zeny · ${st.chancePct}%${st.milestone ? ` · ${esc(st.milestone)}` : ''}</div>` : ''}
      </div></div>`;
    };
    let body = '';
    if (sub === 'do_now') {
      const up = ap.jaDaPraFazer.uparAgora.map((u) => renderAwaken(u, false)).join('') || `<div class="rio-sub">${L('Nenhum item com copias livres prontas.', 'No items with free copies ready.')}</div>`;
      const statKeys = [{ k: 'str', l: 'FOR' }, { k: 'agi', l: 'AGI' }, { k: 'vit', l: 'VIT' }, { k: 'int', l: 'INT' }, { k: 'dex', l: 'DES' }, { k: 'luk', l: 'SOR' }];
      const attrs = ap.jaDaPraFazer.attributes.map((a) => `<div class="rio-diff"><strong style="font-size:10.5px;">${esc(a.heroName)}</strong> <span class="rio-sub">· ${a.freePoints} ${L('livres', 'free')}</span><div class="rio-stat-grid">${statKeys.map((sk) => { const d = num(a.ifReset.deltaByStat[sk.k], 0); return `<div class="rio-stat ${d ? 'chg' : ''}"><div class="k">${sk.l}</div><div class="v">${a.ifReset.targetStats[sk.k]}</div>${d ? `<div class="d ${d < 0 ? 'neg' : ''}">${d > 0 ? '+' : ''}${d}</div>` : ''}</div>`; }).join('')}</div></div>`).join('');
      const asc = ap.jaDaPraFazer.ascension;
      const gmSteps = (sim.gemPlan && Array.isArray(sim.gemPlan.steps)) ? sim.gemPlan.steps : [];
      const gemHtml = gmSteps.length > 0
        ? `<div class="rio-sub-lbl">${L(`Gemas para engastar (${gmSteps.length})`, `Gems to socket (${gmSteps.length})`)}</div>` + gmSteps.slice(0, 12).map((g) => `<div class="rio-diff-row"><strong style="color:#c9b8ff;">${esc(g.heroName)} · ${esc(humanSlot(g.slotKey))}</strong> <span class="rio-badge ${esc(g.gemRarity)}">${esc(humanRarity(g.gemRarity))}</span><div class="rio-sub">${esc(g.pieceLabel)} ← ${esc(g.statsSummary)}</div></div>`).join('')
        : '';
      const cardSwaps = (sim.cardPlan && Array.isArray(sim.cardPlan.swaps)) ? sim.cardPlan.swaps : [];
      const cardHtml = cardSwaps.length > 0
        ? `<div class="rio-sub-lbl">${L(`Cartas para trocar (${cardSwaps.length})`, `Cards to swap (${cardSwaps.length})`)}</div>` + cardSwaps.slice(0, 12).map((c) => `<div class="rio-diff-row"><strong style="color:#ffd88c;">${esc(c.heroName)} · ${esc(humanSlot(c.slotKey))}</strong> <span class="rio-tag">${esc(getLang() === 'en' ? c.originEn : c.originPt)}</span><div class="rio-sub"><span class="rio-old">${esc(c.fromCards.join(', ') || L('(vazio)', '(empty)'))}</span> → <span class="rio-new">${esc(c.toCards.join(', '))}</span></div></div>`).join('')
        : '';
      const skRows = [];
      (sim.proposedTeamSlots || []).forEach((sl) => {
        const sp = sim.skillPlan && sim.skillPlan[sl.heroId];
        const cp = sim.companionPlan && sim.companionPlan[sl.heroId];
        const notes = [];
        if (sp && sp.changed) notes.push(`Skills: ${getLang() === 'en' ? sp.summaryEn : sp.summaryPt}`);
        if (cp && cp.changed) notes.push(`${L('Homúnculo', 'Homunculus')}: ${cp.fromSpecies} → ${cp.toSpecies} (Lv ${cp.level})`);
        if (notes.length) skRows.push(`<div class="rio-diff-row"><strong>${esc(sl.name)}</strong><div class="rio-sub">${esc(notes.join(' · '))}</div></div>`);
      });
      const skHtml = skRows.length > 0 ? `<div class="rio-sub-lbl">${L('Skills & Homúnculo', 'Skills & Homunculus')}</div>${skRows.join('')}` : '';
      body = `<div class="rio-sub-lbl">${L('Trocas de equipamento (Antes → Depois)', 'Gear swaps (Before → After)')}</div>${renderHeroDiffHtml(sim)}
        ${cardHtml}
        ${skHtml}
        ${gemHtml}
        <div class="rio-sub-lbl">${L('Upar agora', 'Upgrade now')}</div>${up}
        <div class="rio-sub-lbl">${L('Atributos (se resetar)', 'Attributes (if reset)')}</div>${attrs}
        <details class="rio-details"><summary><span>${L(`Ascensao (${asc.freeCrystals} cristais livres)`, `Ascension (${asc.freeCrystals} free)`)}</span><span>›</span></summary><div class="rio-details-body">${asc.nextBestNodes.map((n) => `<div class="rio-sub">${esc(n.namePt)} · custo ${n.cost} · +${n.gainPct}%</div>`).join('')}</div></details>`;
    } else if (sub === 'chase') {
      body = `<div class="rio-sub" style="margin-bottom:5px;">${L('Testados em +20 sem estrela (itens reais do jogo e legais para cada classe).', 'Tested at +20, 0 stars (real obtainable items, class-legal).')}</div>` + (ap.correrAtras.map((c) => `<div class="rio-upg chase"><div class="rio-upg-pct">+${c.gainPct}%</div><div class="rio-upg-body"><strong>${esc(c.name)}</strong> <span class="rio-badge ${esc(c.rarity)}">${esc(humanRarity(c.rarity))}</span><div class="rio-sub">${esc(c.heroName)} · ${esc(humanSlot(c.slotKey))} · ${L('no lugar de', 'replaces')} ${esc(c.replacesLabel)}</div>${c.droppedBy.length ? `<details class="rio-details"><summary><span>${L('onde dropa ›', 'drops ›')}</span></summary><div class="rio-details-body rio-sub">${esc(c.droppedBy.join(', '))}</div></details>` : ''}</div></div>`).join('') || `<div class="rio-sub">${L('Nenhum item superior ausente.', 'None found.')}</div>`);
    } else if (sub === 'future') {
      body = ap.valeUparFuturamente.map((u) => renderAwaken(u, true)).join('') || `<div class="rio-sub">${L('Nenhum item pendente de copias.', 'None.')}</div>`;
    } else {
      body = ap.marcos.map((m) => `<div class="rio-upg"><div class="rio-upg-pct">+${m.gainPct}%</div><div class="rio-upg-body"><strong>${esc(m.itemName)} ★${m.curStar}</strong><div class="rio-sub">${esc(m.heroName)} · ${esc(humanSlot(m.slotKey))}</div>${m.swaps.map((sw) => `<div class="rio-sub">★${sw.star} ${esc(sw.from)} → <strong>${esc(sw.to)}</strong></div>`).join('')}</div></div>`).join('') || `<div class="rio-sub">${L('Nenhuma troca de marco recomendada.', 'None.')}</div>`;
    }
    return `<div class="rio-step"><div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">3</span><span>${L('O que mudar e evoluir', 'Changes & upgrades')}</span></div></div><div class="rio-subtabs">${tb('do_now', L('Ja da pra fazer', 'Do now'), ap.jaDaPraFazer.totalCount)}${tb('chase', L('Correr atras', 'Chase'), ap.correrAtras.length)}${tb('future', L('Vale upar futuramente', 'Future'), ap.valeUparFuturamente.length)}${tb('marcos', L('Marcos', 'Milestones'), ap.marcos.length)}</div>${body}</div>`;
  }

  function renderOptimizeTab() {
    if (!STATE.save) return `<div class="rio-step"><strong>${L('Aguardando save do RagnaIdle...', 'Waiting for RagnaIdle save...')}</strong><br/><button class="rio-btn pri" style="margin-top:8px;" data-act="refresh">${L('Reler save', 'Re-read')}</button></div>`;
    const mode = getMode() === 'abismo' ? 'wb_morroc' : getMode();
    const sim = STATE.lastSimulation && STATE.lastSimulation.mode === mode ? STATE.lastSimulation : buildDetailedSimulationReport(STATE.save, { mode });
    STATE.lastSimulation = sim;
    const isWb = mode === 'wb_morroc' || mode === 'wb_freya';
    const choice = (mk, t, s, on) => `<button class="rio-choice ${on ? 'active' : ''}" data-act="mode" data-mode="${mk}"><strong>${esc(t)}</strong><small>${esc(s)}</small></button>`;
    const subSel = isWb
      ? `<div class="rio-grid2" style="margin-top:6px;">${choice('wb_morroc', 'SATAN MOROCC', L('Sombra 4 · Demonio · Grande', 'Shadow 4 · Demon · Large'), mode === 'wb_morroc')}${choice('wb_freya', 'TWISTED GOD FREYJA', L('Sagrado 2 · Anjo · Medio', 'Holy 2 · Angel · Medium'), mode === 'wb_freya')}</div>`
      : (mode === 'guild_boss'
        ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px;">${['auto'].concat(GUILD_BOSS_TYPE_ORDER).map((tid) => `<button class="rio-btn ${getGuildBossOverride() === tid ? 'pri' : ''}" data-act="gb" data-gb="${tid}">${esc(tid === 'auto' ? 'Auto' : GUILD_BOSS_TYPES[tid].labelPt)}</button>`).join('')}</div>`
        : (mode === 'covil'
          ? `<div class="rio-grid2" style="margin-top:6px;">${COVIL_BOSS_ORDER.map((cid) => `<button class="rio-choice ${getSelectedCovilId() === cid ? 'active' : ''}" data-act="covil" data-covil="${cid}"><strong>${esc(COVIL_BOSS_CATALOG[cid].labelPt)}</strong><small>Fase 3</small></button>`).join('')}</div>`
          : ''));

    const who = getWhoGoesMode();
    const whoCards = [
      { id: 'current_party', t: L('Grupo atual', 'Current party'), s: L('Os 4 do save', '4 in save') },
      { id: 'pick_heroes', t: L('Escolher herois', 'Pick heroes'), s: L('Marque ate 4', 'Pick up to 4') },
      { id: 'best_comp', t: L('Melhor composicao', 'Best comp'), s: L('Compara a conta', 'Tests roster') },
    ].map((w) => `<button class="rio-choice ${who === w.id ? 'active' : ''}" data-act="who" data-who="${w.id}"><strong>${esc(w.t)}</strong><small>${esc(w.s)}</small></button>`).join('');
    const pickBar = who === 'pick_heroes' ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px;">${(STATE.save.heroes || []).map((h, i) => { const id = getHeroId(h, i); const on = getPickedHeroIds().indexOf(id) >= 0; return `<button class="rio-btn ${on ? 'pri' : ''}" data-act="pick-hero" data-hero-id="${esc(id)}">${on ? '✓ ' : ''}${esc(getHeroName(h, i))}</button>`; }).join('')}</div>` : '';

    const tiles = sim.proposedTeamSlots.map((sl) => {
      const n = sim.items.filter((it) => it.heroId === sl.heroId).length;
      const cls = RAGNAIDLE_CLASSES.find((c) => c.id === sl.classId);
      const gainBadge = num(sl.deltaPct, 0) > 0.1 ? `<span style="color:#8af0ab;font-size:9px;font-weight:800;">+${sl.deltaPct}%</span>` : '';
      const sh = Math.max(0, Math.min(100, num(sl.sharePct, 0)));
      return `<div class="rio-hero ${STATE.selectedDiffHeroId === sl.heroId ? 'sel' : ''}" data-act="diff-hero" data-hero-id="${esc(sl.heroId)}">
        <div class="rio-row"><strong style="font-size:10.5px;">${esc(sl.name)}</strong><span class="rio-badge ${sl.role}">${esc(humanRole(sl.role))}</span></div>
        <div class="rio-sub">${esc(humanClassName(cls))}</div>
        <div class="rio-row" style="margin-top:2px;"><span style="font-size:12px;font-weight:800;">${fmtCompactNumber(sl.dpsEst)}/s</span>${gainBadge}</div>
        <div class="rio-hero-share-bar"><div class="rio-hero-share-fill ${esc(sl.role)}" style="width:${sh}%;"></div></div>
        <div class="rio-row"><span class="rio-sub">${sh}% ${L('do time', 'share')}</span><span style="font-size:9px;color:${n ? 'var(--goldHi)' : '#8af0ab'};font-weight:700;">${n ? `${n} troca(s) ▾` : 'Otimo ✓'}</span></div>
      </div>`;
    }).join('');

    const guide = STATE.guideOpen
      ? `<div class="rio-step" style="padding:7px 9px;"><div class="rio-row"><strong style="color:var(--goldHi);font-size:10.5px;">${L('Como usar', 'How to use')}</strong><button class="rio-btn" style="padding:1px 6px;font-size:9px;" data-act="toggle-guide">${L('esconder', 'hide')}</button></div><div class="rio-sub" style="margin-top:3px;">1. Escolha o desafio e quem vai · 2. Veja o DPS e toque nos herois · 3. Clique em Aplicar Tudo.</div></div>`
      : `<div class="rio-step" style="padding:5px 9px;"><div class="rio-row"><strong style="font-size:10.5px;">${L('Como usar', 'How to use')}</strong><button class="rio-btn" style="padding:1px 6px;font-size:9px;" data-act="toggle-guide">${L('mostrar', 'show')}</button></div></div>`;

    const selDecks = getSelectedDeckIds();
    const partial = (STATE.catalogStatus && STATE.catalogStatus.partialSimulation) ? `<div class="rio-drift-banner" style="border-radius:7px;margin-bottom:7px;"><span>${L('Catalogo local ausente — simulacao parcial', 'Local catalog missing — partial simulation')}</span></div>` : '';
    const prog = STATE.executionProgress && STATE.executionProgress.active ? `<div class="rio-sub" style="color:var(--goldHi);margin-top:5px;">${esc(getLang() === 'en' ? STATE.executionProgress.labelEn : STATE.executionProgress.labelPt)}</div>` : '';
    const rel = STATE.needsGameReloadHint ? `<div class="rio-row" style="margin-top:6px;"><span class="rio-sub" style="color:#ffd486;">${L('Recarregue o jogo para confirmar.', 'Reload game to confirm.')}</span><button class="rio-btn pri" data-act="reload-game">${L('Recarregar', 'Reload')}</button></div>` : '';

    const hsCount = Array.isArray(STATE.save.heroes) ? STATE.save.heroes.length : 0;
    const invCount = Array.isArray(STATE.save.inventory) ? STATE.save.inventory.length : 0;
    const srcLabel = STATE.saveSource === 'live_esm_store' ? L('Ao vivo', 'Live') : L('Local', 'Local');
    const saveStatusLine = `<div class="rio-sub" style="margin-bottom:5px;color:#b8c7ef;">Save #${STATE.saveSeq !== null ? String(STATE.saveSeq) : '-'} · ${hsCount} ${L('herois', 'heroes')} · ${invCount} ${L('itens', 'items')} (${srcLabel})</div>`;

    return `${partial}${guide}
      <div class="rio-step">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">1</span><span>${L('Configurar a simulacao', 'Set up simulation')}</span></div><button class="rio-btn" data-act="refresh">${L('Atualizar', 'Refresh')}</button></div>
        ${saveStatusLine}
        <div class="rio-sub-lbl"><span class="rio-let">A</span><span>${L('O que voce vai enfrentar?', 'What are you fighting?')}</span></div>
        <div class="rio-grid2 cols4">${choice('wb_morroc', L('Chefe Mundial', 'World Boss'), L('alvo unico', 'single target'), isWb)}${choice('guild_boss', L('Chefe da Guilda', 'Guild Boss'), L('guardiao semanal', 'weekly guardian'), mode === 'guild_boss')}${choice('torre', L('Torre de Thanatos', 'Thanatos Tower'), L('andares e chefe', 'floors & boss'), mode === 'torre')}${choice('covil', L('Covil', 'Lair'), L('3 fases', '3 phases'), mode === 'covil')}</div>
        ${subSel}
        <div class="rio-sub-lbl"><span class="rio-let">B</span><span>${L('Quem vai?', 'Who goes?')}</span></div>
        <div class="rio-grid2 cols3">${whoCards}</div>${pickBar}
        <details class="rio-details"><summary><span><span class="rio-let">C</span> ${L(`Decks do jogo (${selDecks.length}/${IN_GAME_DECK_MAX})`, `Decks (${selDecks.length}/${IN_GAME_DECK_MAX})`)}</span><span>${L('opcional', 'optional')}</span></summary><div class="rio-details-body">
          <div style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:5px;">${IN_GAME_DECK_CATALOG.map((dk) => `<button class="rio-btn ${selDecks.indexOf(dk.deckId) >= 0 ? 'pri' : ''}" style="font-size:9.5px;padding:2px 6px;" data-act="deck-toggle" data-deck-id="${dk.deckId}">${selDecks.indexOf(dk.deckId) >= 0 ? '✓ ' : ''}${esc(dk.labelPt)}</button>`).join('')}</div>
          <button class="rio-btn pri" style="width:100%;" data-act="save-decks">${L(`Salvar ${selDecks.length} Deck(s)`, `Save ${selDecks.length} Deck(s)`)}</button>
        </div></details>
      </div>
      <div class="rio-step result">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">2</span><span>${L('Comp pronta', 'Ready team')}</span></div></div>
        ${renderDamageVisualizerHtml(sim)}
        <div class="rio-hero-grid">${tiles}</div>
        <div class="rio-cta-row">
          <button class="rio-btn pri" data-act="apply-all-gems" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`Equipar Tudo + Gemas (${sim.items.length + ((sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0)})`, `Equip All + Gems (${sim.items.length + ((sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0)})`)}</button>
          <button class="rio-btn" data-act="apply-equip-only" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`So Equipamentos (${sim.items.length})`, `Gear Only (${sim.items.length})`)}</button>
          <button class="rio-btn gem" data-act="apply-gems-only" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`So Gemas (${(sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0})`, `Gems Only (${(sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0})`)}</button>
          <button class="rio-btn" data-act="builder">${L('Ver no Builder', 'Open Builder')}</button>
        </div>${prog}${rel}
      </div>
      ${renderActionableTabs(sim)}`;
  }

  function renderAbyssTab() {
    if (!STATE.save) return `<div class="rio-step"><strong>${L('Aguardando save...', 'Waiting for save...')}</strong></div>`;
    const sim = buildDetailedSimulationReport(STATE.save, { mode: 'abismo' });
    const ab = sim.abyssSimulation;
    const cfg = ABYSS_MAP_CATALOG[ab.mapId];
    const diffBtns = ABYSS_DIFFICULTIES.map((d) => `<button class="rio-btn ${ab.difficulty === d ? 'pri' : ''}" data-act="ab-diff" data-diff="${d}">${esc(d === 'normal' ? 'Normal' : (d === 'pesadelo' ? 'Pesadelo' : 'Abismo'))}</button>`).join(' ');
    const mapBtns = ABYSS_MAP_ORDER.map((id) => `<button class="rio-choice ${ab.mapId === id ? 'active' : ''}" data-act="ab-map" data-map="${id}"><strong>${esc(ABYSS_MAP_CATALOG[id].labelPt)}</strong><small>MVP: ${esc(ABYSS_MAP_CATALOG[id].mvpPt)}</small></button>`).join('');
    const rows = (list) => {
      const sumArea = Math.max(1, list.reduce((a, x) => a + num(x.areaDps, 0), 0));
      return list.map((r) => {
        const sh = Math.round((num(r.areaDps, 0) / sumArea) * 100);
        return `<tr><td><strong>${esc(r.name)}</strong></td><td>${fmtCompactNumber(r.maxHp)}</td><td>${fmtCompactNumber(r.areaDps)}/s<div class="rio-hero-share-bar" style="width:54px;"><div class="rio-hero-share-fill ${esc(r.role)}" style="width:${sh}%;"></div></div></td><td>${fmtCompactNumber(r.incomingDps)}/s</td><td>${fmtCompactNumber(r.totalHealPerSec)}/s</td><td style="color:${r.holdsCommon ? '#8af0ab' : '#ffb3ba'};font-weight:700;">${r.holdsCommon ? L('aguenta', 'holds') : L('cai', 'dies')}</td><td>${r.uptimePct}%</td></tr>`;
      }).join('');
    };
    const k = ab.kpis;
    const curAreaTotal = Math.max(1, ab.current.heroRows.reduce((a, x) => a + num(x.areaDps, 0), 0));
    const sugAreaTotal = Math.max(curAreaTotal, ab.suggested.heroRows.reduce((a, x) => a + num(x.areaDps, 0), 0));
    const abGainPct = (((sugAreaTotal - curAreaTotal) / curAreaTotal) * 100).toFixed(1);
    const holdCount = ab.suggested.heroRows.filter((r) => r.holdsCommon).length;
    const abSumHtml = `<div class="rio-abyss-sum">
      <div class="rio-row">
        <div><div class="rio-dmg-lbl">${L('Dano em area (Hoje → Sugerido)', 'Area DPS (Now → Suggested)')}</div><strong style="font-size:12.5px;">${fmtCompactNumber(curAreaTotal)}/s → <span style="color:#8af0ab;">${fmtCompactNumber(sugAreaTotal)}/s</span></strong> <span class="rio-gain" style="font-size:9.5px;padding:1px 6px;">+${abGainPct}%</span></div>
        <span class="rio-badge ${holdCount === ab.suggested.heroRows.length ? 'ok' : 'warn'}">${holdCount}/${ab.suggested.heroRows.length} ${L('aguentam', 'hold')}</span>
      </div>
      <div class="rio-sub" style="margin-top:3px;">${L('Abates/min', 'Kills/min')}: <strong>${k.commonPerMinCurrent} → ${k.commonPerMin}</strong></div>
    </div>`;
    return `
      <div class="rio-step">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">1</span><span>${L('Pesadelo e Abismo', 'Nightmare & Abyss')}</span></div><button class="rio-btn" data-act="refresh">${L('Atualizar', 'Refresh')}</button></div>
        <div class="rio-grid2" style="margin-bottom:6px;">${mapBtns}</div>
        <div style="display:flex;gap:5px;margin-bottom:6px;">${diffBtns}</div>
        <div class="rio-sub"><strong>${L('Regra especial:', 'Rule:')}</strong> ${ab.difficulty === 'abismo' ? `<span style="color:#ffd486;">${esc(cfg.specialRuleNamePt)}</span> — ${esc(cfg.specialRulePt)}` : L('so vale no Abismo', 'Abyss only')}</div>
        <div class="rio-sub"><strong>${esc(cfg.trialNamePt)}:</strong> ${esc(cfg.trialDescPt)}</div>
      </div>
      <div class="rio-step result">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">2</span><span>${L('Resultado', 'Result')}</span></div></div>
        ${abSumHtml}
        <div class="rio-grid2" style="margin-bottom:6px;">
          <div class="rio-kpi"><div class="rio-sub">${L('Comuns/min', 'Common/min')}</div><strong>${k.commonPerMin}</strong></div>
          <div class="rio-kpi"><div class="rio-sub">${L('Por comum', 'Per mob')}</div><strong>${k.secPerCommon}s</strong></div>
          <div class="rio-kpi"><div class="rio-sub">MVP</div><strong>${k.secPerMvp}s</strong></div>
          <div class="rio-kpi"><div class="rio-sub">${L('Em campo', 'On field')}</div><strong>${k.mobsOnField}</strong></div>
        </div>
        <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;"><thead><tr style="border-bottom:1px solid var(--bdr);text-align:left;color:var(--muted);"><th>Heroi</th><th>HP</th><th>DPS</th><th>Recebe</th><th>Cura</th><th>Aguenta?</th><th>%</th></tr></thead><tbody>${rows(ab.suggested.heroRows)}</tbody></table></div>
        <details class="rio-details"><summary><span>${L('Com a build de hoje', 'With current build')}</span><span>›</span></summary><div class="rio-details-body" style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;"><tbody>${rows(ab.current.heroRows)}</tbody></table></div></details>
        <div class="rio-cta-row"><button class="rio-btn pri" data-act="apply-all-gems" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`Equipar Tudo + Gemas (${sim.items.length + ((sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0)})`, `Equip All + Gems (${sim.items.length + ((sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0)})`)}</button><button class="rio-btn" data-act="apply-equip-only" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`So Equipamentos (${sim.items.length})`, `Gear Only (${sim.items.length})`)}</button><button class="rio-btn gem" data-act="apply-gems-only" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`So Gemas (${(sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0})`, `Gems Only (${(sim.gemPlan && sim.gemPlan.steps) ? sim.gemPlan.steps.length : 0})`)}</button><button class="rio-btn" data-act="builder">${L('Ver no Builder', 'Open Builder')}</button></div>
      </div>
      <div class="rio-step"><div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">3</span><span>${L('Trocas recomendadas', 'Swaps')}</span></div></div>${renderHeroDiffHtml(sim)}</div>`;
  }

  function renderDiagTab() {
    const d = STATE.lastDriftReport || { ok: true };
    const cat = STATE.catalogStatus || evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache);
    const li = STATE.licenseInfo;
    const licExp = li && li.expiresAt ? new Date(li.expiresAt).toLocaleString(getLang() === 'en' ? 'en-US' : 'pt-BR') : '-';
    return `
      <div class="rio-step">
        <strong style="color:var(--goldHi);">${L('Licenca Ativa', 'Active License')}</strong>
        <div style="margin-top:4px;">${formatLicenseBadge()} <span class="rio-sub">${L(`Valida ate: ${licExp}`, `Valid until: ${licExp}`)}</span></div>
      </div>
      <div class="rio-step">
        <div class="rio-row"><strong>${L('Formato do save', 'Save format')}</strong><span class="rio-badge ${d.ok ? 'ok' : 'warn'}">${d.ok ? 'Save compativel' : L('Mudou', 'Changed')}</span></div>
        <div style="display:flex;gap:5px;margin-top:6px;">
          <button class="rio-btn" data-act="accept-fp">${L('Atualizar formato', 'Update format')}</button>
          <button class="rio-btn pri" data-act="copy-drift">${L('Copiar diagnostico', 'Copy diagnostics')}</button>
        </div>
      </div>
      <div class="rio-step">
        <div class="rio-row"><span>${L('Nao consumir como copia/carta itens com refino >=', 'Protect from copy/card strip if refine >=')}</span><input type="number" min="0" max="20" style="width:52px;background:#0a0f1f;color:var(--txt);border:1px solid var(--bdr);border-radius:5px;padding:3px 5px;" data-act="min-refine" value="${getMinRefineProtect()}" /></div>
      </div>
      <details class="rio-details"><summary><span>${L('Ver detalhes tecnicos', 'Technical details')}</span><span>›</span></summary>
        <div class="rio-details-body rio-mono">
          version: ${VERSION} | LEGACY_AUTO: ${String(LEGACY_AUTO)}<br/>
          saveSeq: ${String(STATE.saveSeq)} | worldEpoch: ${String(STATE.worldEpoch)}<br/>
          catalog: ${cat.partialSimulation ? 'PARCIAL' : '5/5'} (m=${cat.counts.monsters} i=${cat.counts.items} c=${cat.counts.cards} s=${cat.counts.skills} g=${cat.counts.gemRanges})<br/>
          esmStoreLoaded: ${String(cat.esmStoreLoaded)} | bazarProtected: ${STATE.activeBazarUidSet.size}<br/>
          localKeys: ${STATE.lastStorageAudit ? STATE.lastStorageAudit.localKeys.join(', ') : '-'}
        </div>
      </details>`;
  }

  function renderProgressBannerHtml() {
    const p = STATE.executionProgress;
    if (!p) return '';
    const isDone = !!p.done;
    const isWarn = !!p.warn;
    const pct = Math.max(0, Math.min(100, Math.round(num(p.pct, 0))));
    const cls = isDone ? (isWarn ? 'rio-loading-card warn' : 'rio-loading-card done') : 'rio-loading-card';
    const icon = isDone
      ? `<span style="color:${isWarn ? '#ffd486' : '#8af0ab'};font-weight:900;">${isWarn ? '!' : '✓'}</span>`
      : '<span class="rio-spinner"></span>';
    const title = esc(getLang() === 'en' ? (p.titleEn || p.labelEn || '') : (p.titlePt || p.labelPt || ''));
    const detail = esc(getLang() === 'en' ? (p.detailEn || p.labelEn || '') : (p.detailPt || p.labelPt || ''));
    const closeBtn = isDone ? `<button class="rio-prog-close" data-act="dismiss-progress" title="${L('Fechar', 'Dismiss')}">✕</button>` : '';
    const stepsHtml = Array.isArray(p.steps) && p.steps.length > 0
      ? `<div class="rio-step-list">${p.steps.map((st) => {
          const sCls = st.status === 'done' ? 'done' : (st.status === 'running' ? 'running' : (st.status === 'warn' ? 'warn' : ''));
          const sym = st.status === 'done' ? '✓' : (st.status === 'running' ? '⏳' : (st.status === 'warn' ? '!' : '○'));
          return `<div class="rio-step-item ${sCls}"><span>${sym}</span><span>${esc(getLang() === 'en' ? st.labelEn : st.labelPt)}</span></div>`;
        }).join('')}</div>`
      : '';
    return `<div class="${cls}">
      <div class="rio-row" style="flex-wrap:nowrap;">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;">${icon}<strong style="font-size:10.5px;color:${isDone ? (isWarn ? '#ffd486' : '#8af0ab') : 'var(--goldHi)'};">${title}</strong></div>
        <div style="display:flex;align-items:center;gap:5px;"><span class="rio-badge ${isDone && !isWarn ? 'ok' : (isWarn ? 'warn' : '')}">${pct}%</span>${closeBtn}</div>
      </div>
      <div class="rio-prog-bar"><div class="rio-prog-fill" style="width:${pct}%;"></div></div>
      ${detail ? `<div class="rio-sub" style="color:#d6e0f8;">${detail}</div>` : ''}
      ${stepsHtml}
    </div>`;
  }

  function renderNow() {
    if (STATE.disposed || !document.body) return;
    const root = ensureRoot();
    if (!STATE.panelOpen) {
      root.innerHTML = `<button class="rio-pill" data-act="toggle-panel">RagnaIdle v${VERSION}</button>`;
      bindEvents(root);
      return;
    }
    const hs = STATE.save && Array.isArray(STATE.save.heroes) ? STATE.save.heroes.length : 0;
    const inv = STATE.save && Array.isArray(STATE.save.inventory) ? STATE.save.inventory : [];
    const subTxt = STATE.save
      ? L(`Conta: ${hs} herois · ${inv.length} itens`, `Account: ${hs} heroes · ${inv.length} items`)
      : L(`Perfil: ${getProfileId()}`, `Profile: ${getProfileId()}`);
    const hdrHtml = `<div class="rio-hdr">
      <div><div class="rio-title">Otimizador RagnaIdle <span style="font-size:10px;color:var(--muted);">v${VERSION}</span> ${formatLicenseBadge()}</div><div class="rio-sub">${esc(subTxt)}</div></div>
      <div style="display:flex;gap:4px;">
        <button class="rio-btn" data-act="toggle-wide" title="${L('Expandir/compactar', 'Toggle width')}">${STATE.wideMode ? '⇥⇤' : '⇤⇥'}</button>
        <button class="rio-btn" data-act="lang">${getLang() === 'en' ? 'EN' : 'PT-BR'}</button>
        <button class="rio-btn" data-act="toggle-panel">—</button>
      </div>
    </div>`;
    const drift = STATE.lastDriftReport;
    const driftHtml = drift && !drift.ok ? `<div class="rio-drift-banner"><span>${L('O jogo mudou campos do save', 'Save fields changed')}</span><button class="rio-btn" data-act="accept-fp">Atualizar formato</button></div>` : '';
    const progHtml = renderProgressBannerHtml();
    const tabsHtml = `<button class="rio-tab ${STATE.activeTab === 'optimize' ? 'active' : ''}" data-act="tab" data-tab="optimize">${L('Otimizar', 'Optimize')}</button><button class="rio-tab ${STATE.activeTab === 'abismo_tab' ? 'active' : ''}" data-act="tab" data-tab="abismo_tab">${L('Pesadelo e Abismo', 'Nightmare & Abyss')}</button><button class="rio-tab ${STATE.activeTab === 'diag' ? 'active' : ''}" style="flex:0 0 auto;padding:7px 11px;" data-act="tab" data-tab="diag" title="Diag.">⚙</button>`;
    let bodyHtml = '';
    if (STATE.activeTab === 'abismo_tab') bodyHtml = safeSection('ui.abismo', renderAbyssTab, '<div class="rio-step">Erro</div>');
    else if (STATE.activeTab === 'diag') bodyHtml = safeSection('ui.diag', renderDiagTab, '<div class="rio-step">Erro</div>');
    else bodyHtml = safeSection('ui.opt', renderOptimizeTab, '<div class="rio-step">Erro</div>');
    const toastHtml = STATE.toast ? `<div class="rio-toast ${esc(STATE.toast.kind)}">${esc(STATE.toast.message)}</div>` : '';

    const exBody = root.querySelector ? root.querySelector('.rio-body') : null;
    const exPanel = root.querySelector ? root.querySelector('.rio-panel') : null;
    if (exBody && exPanel) {
      if (exPanel.classList) exPanel.classList.toggle('wide', !!STATE.wideMode);
      const prevTab = STATE.lastRenderedTab || STATE.activeTab;
      STATE.tabScrollMap[prevTab] = Math.max(0, num(exBody.scrollTop, 0));
      const hsSlot = root.querySelector('#rio-hdr-slot'); if (hsSlot) { hsSlot.innerHTML = hdrHtml; bindEvents(hsSlot); }
      const dsSlot = root.querySelector('#rio-drift-slot'); if (dsSlot) { dsSlot.innerHTML = driftHtml; bindEvents(dsSlot); }
      const prSlot = root.querySelector('#rio-progress-slot'); if (prSlot) { prSlot.innerHTML = progHtml; bindEvents(prSlot); }
      const tsSlot = root.querySelector('#rio-tabs-slot'); if (tsSlot) { tsSlot.innerHTML = tabsHtml; bindEvents(tsSlot); }
      exBody.innerHTML = bodyHtml; bindEvents(exBody);
      const toSlot = root.querySelector('#rio-toast-slot'); if (toSlot) toSlot.innerHTML = toastHtml;
      const tgt = STATE.activeTab;
      STATE.lastRenderedTab = tgt;
      const saved = Math.max(0, num(STATE.tabScrollMap[tgt], 0));
      exBody.scrollTop = saved;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (!STATE.disposed && STATE.activeTab === tgt) exBody.scrollTop = saved; });
      return;
    }

    root.innerHTML = `<div class="rio-panel${STATE.wideMode ? ' wide' : ''}"><div id="rio-hdr-slot">${hdrHtml}</div><div id="rio-drift-slot">${driftHtml}</div><div id="rio-progress-slot">${progHtml}</div><div class="rio-tabs" id="rio-tabs-slot">${tabsHtml}</div><div class="rio-body" id="rio-body-slot">${bodyHtml}</div></div><div id="rio-toast-slot">${toastHtml}</div>`;
    bindEvents(root);
    const mb = root.querySelector ? root.querySelector('.rio-body') : null;
    if (mb && mb.addEventListener) mb.addEventListener('scroll', () => { STATE.tabScrollMap[STATE.activeTab] = Math.max(0, num(mb.scrollTop, 0)); }, { passive: true });
    STATE.lastRenderedTab = STATE.activeTab;
  }

  let renderQueued = false;
  function scheduleRender() {
    if (STATE.disposed || renderQueued) return;
    renderQueued = true;
    setTimeout(() => { renderQueued = false; safeSection('render', renderNow); }, 0);
  }

  function bindEvents(root) {
    root.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.getAttribute('data-act');
      if (act === 'awaken-slider') {
        const up = (ev) => { const k = ev.currentTarget.getAttribute('data-item-key'); if (k) { STATE.awakeningSliderByItem[k] = Number(ev.currentTarget.value); scheduleRender(); } };
        el.addEventListener('input', up);
        el.addEventListener('change', up);
        return;
      }
      if (act === 'min-refine') {
        el.addEventListener('change', (ev) => { saveProfileCfg({ minRefineProtect: Math.max(0, Math.min(20, Math.round(num(ev.currentTarget.value, 7)))) }); if (STATE.save) STATE.lastSimulation = buildDetailedSimulationReport(STATE.save, { force: true }); scheduleRender(); });
        return;
      }
      el.addEventListener('click', (ev) => {
        const t = ev.currentTarget;
        if (act === 'toggle-panel') { STATE.panelOpen = !STATE.panelOpen; lsSet(STORAGE_KEYS.panelOpen, STATE.panelOpen); scheduleRender(); }
        else if (act === 'toggle-wide') { STATE.wideMode = !STATE.wideMode; lsSet(STORAGE_KEYS.wideMode, STATE.wideMode); clampPanel(); scheduleRender(); }
        else if (act === 'toggle-guide') { STATE.guideOpen = !STATE.guideOpen; lsSet(STORAGE_KEYS.guideState, STATE.guideOpen ? 'open' : 'closed'); scheduleRender(); }
        else if (act === 'lang') { STATE.lang = getLang() === 'en' ? 'pt-BR' : 'en'; lsSet(STORAGE_KEYS.lang, STATE.lang); scheduleRender(); }
        else if (act === 'tab') {
          const nt = normalizeActiveTab(t.getAttribute('data-tab'));
          STATE.activeTab = nt; lsSet(STORAGE_KEYS.activeTab, nt);
          if (nt === 'abismo_tab' && getMode() !== 'abismo') setMode('abismo');
          else if (nt === 'optimize' && getMode() === 'abismo') setMode('wb_morroc');
          scheduleRender();
        }
        else if (act === 'mode') setMode(t.getAttribute('data-mode'));
        else if (act === 'gb') setGuildBossOverride(t.getAttribute('data-gb'));
        else if (act === 'covil') setSelectedCovilId(t.getAttribute('data-covil'));
        else if (act === 'who') setWhoGoesMode(t.getAttribute('data-who'));
        else if (act === 'pick-hero') togglePickedHeroId(t.getAttribute('data-hero-id'));
        else if (act === 'deck-toggle') toggleSelectedDeckId(t.getAttribute('data-deck-id'));
        else if (act === 'save-decks') saveSelectedInGameDecksAsync().then((r) => showToast(r.ok ? L(`${r.savedDecks.length} deck(s) salvos!`, 'Saved!') : L('Nao foi possivel salvar agora.', 'Could not save.'), r.ok ? 'ok' : 'warn'));
        else if (act === 'ab-map') setAbyssMap(t.getAttribute('data-map'));
        else if (act === 'ab-diff') setAbyssDifficulty(t.getAttribute('data-diff'));
        else if (act === 'subtab') { STATE.activeActionSubtab = t.getAttribute('data-subtab'); scheduleRender(); }
        else if (act === 'diff-hero') { STATE.selectedDiffHeroId = t.getAttribute('data-hero-id') || ''; STATE.activeActionSubtab = 'do_now'; scheduleRender(); }
        else if (act === 'dismiss-progress') { STATE.executionProgress = null; scheduleRender(); }
        else if (act === 'refresh') {
          STATE.executionProgress = {
            active: true, done: false, warn: false, pct: 35,
            titlePt: 'Atualizando save e simulacao...', titleEn: 'Refreshing save and simulation...',
            detailPt: 'Lendo save ativo e recalculando DPS...', detailEn: 'Reading active save and recalculating DPS...',
            steps: [
              { id: 'r1', status: 'running', labelPt: 'Conectar ao jogo e ler save ativo', labelEn: 'Connect to game and read save' },
              { id: 'r2', status: 'pending', labelPt: 'Recalcular comp, trocas e gemas', labelEn: 'Recalculate team, swaps, and gems' },
            ],
          };
          scheduleRender();
          const finishRefresh = () => {
            refreshCycle(true);
            STATE.executionProgress = {
              active: false, done: true, warn: false, pct: 100,
              titlePt: 'Atualizado — aguardando comando', titleEn: 'Updated — waiting for command',
              detailPt: `Save #${STATE.saveSeq !== null ? String(STATE.saveSeq) : '-'} pronto.`, detailEn: `Save #${STATE.saveSeq !== null ? String(STATE.saveSeq) : '-'} ready.`,
              steps: [
                { id: 'r1', status: 'done', labelPt: 'Save ativo lido', labelEn: 'Active save read' },
                { id: 'r2', status: 'done', labelPt: 'Comp, trocas e gemas recalculados', labelEn: 'Team, swaps, and gems recalculated' },
              ],
            };
            showToast(L('Atualizado!', 'Updated!'), 'ok');
            scheduleRender();
          };
          loadGameEsmModuleAsync().then(finishRefresh).catch(finishRefresh);
        }
        else if (act === 'apply-all-gems') applyPlanWithScopeAsync('all_with_gems');
        else if (act === 'apply-equip-only') applyPlanWithScopeAsync('equip_only');
        else if (act === 'apply-gems-only') applyPlanWithScopeAsync('gems_only');
        else if (act === 'builder') openOfficialBuilderForTeam();
        else if (act === 'reload-game') { try { window.location.reload(); } catch (_) { /* ignore */ } }
        else if (act === 'accept-fp') acceptCurrentFingerprint();
        else if (act === 'copy-drift') copyDriftDiagnostic();
      });
    });
  }

  // --------------------------------------------------- Lifecycle & Host Messages
  function refreshCycle(force) {
    if (STATE.disposed) return;
    const read = readSaveReadOnly(!!force);
    if (read.save && (read.dirty || force)) {
      STATE.activeBazarUidSet = extractActiveBazarUidSet(read.save, STATE.gameModuleCache);
      evaluateLocalCatalogStatus(read.save, STATE.gameModuleCache);
      detectSchemaDrift(read.save);
      STATE.lastSimulation = safeSection('sim', () => buildDetailedSimulationReport(read.save, { force: !!force }), null);
      scheduleRender();
    }
  }

  function handleHostMessage(ev) {
    const data = ev && ev.data;
    if (!data || typeof data !== 'object' || data.source !== HOST_EXPECTED_SOURCE) return;
    if (data.type === 'set_lang' && data.lang) { STATE.lang = String(data.lang); lsSet(STORAGE_KEYS.lang, STATE.lang); scheduleRender(); }
    else if (data.type === 'catalog_sync') setNormalizedLocalCatalog(data.catalog, { fromHostSync: true });
    else if (data.type === 'license_status_sync' && isPlainObject(data.license)) { STATE.licenseInfo = Object.assign({}, data.license, { syncedAt: Date.now() }); scheduleRender(); }
    else if (data.type === 'update_diag_sync' && isPlainObject(data.diag)) { STATE.updateDiagnostics = Object.assign({}, STATE.updateDiagnostics, data.diag); scheduleRender(); }
    else if (data.type === 'hot_reload_applied') showToast(L(`Atualizado: v${String(data.version || VERSION)}`, `Updated: v${String(data.version || VERSION)}`), 'ok');
    else if (data.type === 'script_update_ready') showToast(L(`Nova versao pronta (${String(data.version || '')})`, `Update ready (${String(data.version || '')})`), 'warn');
  }

  const debouncedResize = debounce(() => { if (!STATE.disposed) clampPanel(); }, 200);
  let pollTimer = null;

  function teardown() {
    if (STATE.disposed) return;
    STATE.disposed = true;
    if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null; }
    if (STATE.toastTimer !== null) { clearTimeout(STATE.toastTimer); STATE.toastTimer = null; }
    debouncedResize.cancel();
    try { window.removeEventListener('resize', debouncedResize); } catch (_) { /* ignore */ }
    try { window.chrome.webview.removeEventListener('message', handleHostMessage); } catch (_) { /* ignore */ }
    const el = document.getElementById(ROOT_ID); if (el) el.remove();
    const st = document.getElementById(STYLE_ID); if (st) st.remove();
    try { delete window.__rioDebug; } catch (_) { /* ignore */ }
    window.__rioInjected = false;
  }

  window.__rioHotReloadTeardown = teardown;
  window.__rioInjected = true;
  window.__rioDebug = {
    VERSION, LEGACY_AUTO, PARTY_SIZE, MAX_ROSTER, PERMITIDAS: PERMITIDAS_SET, COVIL_BOSS_ORDER, IN_GAME_DECK_CATALOG, IN_GAME_DECK_MAX, CLASS_ALLOWED_WEAPON_SUBTYPES,
    analyzeEquipOptimizations, applyPlanWithScopeAsync, buildAbyssNightmarePlan, buildCardReleaseAndSwapPlan, buildCovilThreePhasePlan, buildDeckRotationPlan,
    buildDetailedSimulationReport, buildDriftDiagnosticJson, buildOfficialBuilderPayload, buildWorldAndGuildBossPlan, callGameAllowedAction, canHeroEquipItem,
    captureAccountInventorySnapshot, classifyEquipSwapSafety, classifyItemSafety, discoverGameEsmUrl, encodeBuilderHashAsync, evaluateLocalCatalogStatus,
    executeNativeGamePlanAsync, executeNativeGemsPlanAsync, extractActiveBazarUidSet, extractGemLines, findActiveSaveKey, flushInventoryIndexSync, fmtCompactNumber, formatItemLabel,
    getCatalogStatus: () => STATE.catalogStatus, getItemAwakening, getItemMarcos, getLastCatalogSyncRejection: () => STATE.lastCatalogSyncRejection,
    getLastStorageAudit: () => STATE.lastStorageAudit, getNormalizedLocalCatalog, getPickedHeroIds, getSaveSource: () => STATE.saveSource, getWhoGoesMode, humanRarity, humanRole, humanStatName,
    inferItemSlotAndKind, isCardCompatibleWithSlot, isItemListedInBazar, loadGameEsmModuleAsync, localizeItemName, openOfficialBuilderForTeam, optimizeHeroCompanionForMode, optimizeHeroLoadoutForMode, planCardSwapsForTeam, planLooseGemsForTeam,
    readSaveReadOnly, resolveCardStats, resolveCatalogTargetProfile, resolveExactGameRpc, resolveItemWeaponMeta, resolveNativeGameStore, scoreItemForHero, setNormalizedLocalCatalog, setWhoGoesMode,
    simulateAbyssNightmareMap, simulateQuartets, togglePickedHeroId, verifyAccountInventorySnapshot, verifyCommittedSaveReadback, teardown,
    getLicenseInfo: () => STATE.licenseInfo,
  };

  injectStyles();
  try { window.chrome.webview.addEventListener('message', handleHostMessage); } catch (_) { /* ignore */ }
  try { window.addEventListener('resize', debouncedResize); } catch (_) { /* ignore */ }
  refreshCycle(true);
  loadGameEsmModuleAsync().then(() => { if (!STATE.disposed) refreshCycle(true); }).catch(() => {});
  pollTimer = setInterval(() => { if (!document.hidden) refreshCycle(false); }, 4000);
  scheduleRender();
})();
