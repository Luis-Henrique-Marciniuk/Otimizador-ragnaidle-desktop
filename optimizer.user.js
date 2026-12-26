// ==UserScript==
// @name         RagnaIdle — Otimizador Local
// @namespace    ragnaidle-otimizador
// @version      1.1.1
// @description  Otimizador local limpo para RagnaIdle: fluxo fiel ao site (Otimizar + Pesadelo e Abismo + Diag.), filtro estrito classe/arma/escudo, executor nativo ESM com allowlist PERMITIDAS, snapshot anti-perda, readback de 6 dominios e tempo de licenca ativa.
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
  const VERSION = '1.1.1';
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
    try { window.chrome.webview.postMessage(Object.assign({ source: HOST_SOURCE, type }, payload || {})); } catch (_) { /* ignore */ }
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
      const best = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k || !k.startsWith(SAVE_PREFIX) || k.endsWith('::guest')) continue;
        best.push(k);
      }
      return best[0] || '';
    } catch (_) { return ''; }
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
    if (!key) {
      STATE.saveKey = '';
      STATE.save = null;
      return { found: false, dirty: false, save: null };
    }
    const raw = lsRawGet(key);
    if (!raw || raw.length > 15 * 1024 * 1024) return { found: false, dirty: false, save: null };
    const hash = fastHash(raw);
    if (!force && key === STATE.saveKey && hash === STATE.rawHash && STATE.save) {
      return { found: true, dirty: false, save: STATE.save };
    }
    try {
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return { found: false, dirty: false, save: null };
      const meta = extractSaveMeta(parsed);
      STATE.saveKey = key;
      STATE.saveUuidMasked = maskUuid(key.slice(SAVE_PREFIX.length));
      STATE.saveSeq = meta.saveSeq;
      STATE.worldEpoch = meta.worldEpoch;
      STATE.rawHash = hash;
      STATE.rawLength = raw.length;
      STATE.save = parsed;
      auditGameStorageKeys(key);
      return { found: true, dirty: true, save: parsed };
    } catch (_) {
      return { found: false, dirty: false, save: null };
    }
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

  function getItemRefine(it) { return Math.max(0, Math.round(num(it && (it.refine !== undefined ? it.refine : it.ref), 0))); }
  function getItemAwakening(it) { return Math.max(0, Math.min(10, Math.round(num(it && (it.awakening !== undefined ? it.awakening : (it.stars !== undefined ? it.stars : it.despertar)), 0)))); }
  function getItemUid(it) { return it && typeof it === 'object' ? String(it.uid || it.id || '') : (it !== null && it !== undefined ? String(it) : ''); }
  function getItemDefId(it) { return it && typeof it === 'object' ? String(it.aegis || it.defId || it.itemId || it.name || '').trim() : String(it || '').trim(); }
  function formatItemLabel(it) {
    if (!it) return L('(vazio)', '(empty)');
    const rf = getItemRefine(it);
    const nm = String(it.name || it.aegis || it.defId || it.uid || '?');
    return rf > 0 ? `+${rf} ${nm}` : nm;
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
    const minRef = minRefineOpt !== undefined ? num(minRefineOpt, getMinRefineProtect()) : getMinRefineProtect();
    if (getItemRefine(item) >= minRef) return { eligible: false, vetoReason: 'minRefineProtect' };
    return { eligible: true, vetoReason: '' };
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

  function isCardCompatibleWithSlot(cardObj, slotKey) {
    if (!cardObj || !slotKey) return true;
    const slot = normalizeSlotKey(slotKey);
    const idLow = getItemDefId(cardObj).toLowerCase();
    const cat = STATE.normalizedCatalog;
    const hit = cat && cat.cards && cat.cards.byId ? cat.cards.byId[idLow] : null;
    const cardSlot = hit ? String(hit.slotGroup || hit.slot || '') : '';
    if (cardSlot) {
      if (cardSlot === 'acc' || cardSlot === 'acc1' || cardSlot === 'acc2') return slot === 'acc1' || slot === 'acc2';
      if (cardSlot === 'headTop' && (slot === 'headTop' || slot === 'headMid' || slot === 'headLow')) return true;
      return cardSlot === slot;
    }
    if (/(steel_chonchon|marc_card|peco_peco_card|roda_frog)/.test(idLow)) return slot === 'armor';
    if (/(thara_frog|horn_card|munak_card|bigfoot_card)/.test(idLow)) return slot === 'leftHand';
    return true;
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
    if (!item || typeof item !== 'object') return { subType: '', loc: '', locLow: '', reqLv: 0, onlyClass: '', onlyLine: '', effects: null, jobs: null };
    let subType = String(item.subType || item.sub || item.weaponType || '').trim().toLowerCase();
    let loc = String(item.loc || '').trim();
    let reqLv = Math.max(0, Math.round(num(item.reqLv, 0)));
    let onlyClass = String(item.onlyClass || '').trim();
    let onlyLine = String(item.onlyLine || '').trim();
    let effects = isPlainObject(item.effects) ? item.effects : null;
    const rawJobs = item.jobs || item.allowedJobs || item.classReq;
    const jobs = Array.isArray(rawJobs) ? rawJobs.map((j) => String(j || '').trim().toLowerCase()).filter(Boolean) : null;
    const cat = STATE.normalizedCatalog;
    const byId = cat && cat.items && cat.items.byId ? cat.items.byId : null;
    if (byId && (!subType || !loc || reqLv === 0 || !onlyClass || !onlyLine || !effects)) {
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
          break;
        }
      }
    }
    if (!subType) {
      const inf = inferWeaponSubTypeFromText(`${item.aegis || ''} ${item.defId || ''} ${item.name || ''}`);
      if (inf.subType) subType = inf.subType;
      if (!loc && inf.loc) loc = inf.loc;
    }
    return { subType, loc, locLow: loc.toLowerCase(), reqLv, onlyClass, onlyLine, effects, jobs };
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
    try {
      const els = document.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href]');
      for (let i = 0; i < els.length; i++) {
        const raw = els[i].getAttribute('src') || els[i].getAttribute('href') || '';
        if (/\/assets\/jogo-[^"'?\s]+\.js/i.test(raw)) return new URL(raw, GAME_ORIGIN).href;
      }
    } catch (_) { /* ignore */ }
    return '';
  }

  async function loadGameEsmModuleAsync(loaderFn) {
    if (STATE.gameModuleCache) return { ok: true, url: STATE.gameModuleCache._url || '', module: STATE.gameModuleCache };
    const url = discoverGameEsmUrl();
    if (!url && typeof loaderFn !== 'function') return { ok: false, reason: 'esm_url_not_found' };
    try {
      const mod = typeof loaderFn === 'function' ? await loaderFn(url) : await import(url);
      if (!mod || typeof mod !== 'object') return { ok: false, reason: 'esm_import_failed' };
      STATE.gameModuleCache = Object.assign({ _url: url }, mod);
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
    for (let i = 0; i < keys.length; i++) {
      const fn = mod[keys[i]];
      if (typeof fn === 'function' && typeof fn.getState === 'function') return fn;
      if (fn && typeof fn === 'object' && typeof fn.getState === 'function') return fn;
    }
    return null;
  }

  function resolveExactGameRpc(esmMod, rpcName) {
    const mod = esmMod || STATE.gameModuleCache;
    if (!mod || typeof mod !== 'object' || !PERMITIDAS_SET.has(rpcName)) return null;
    if (typeof mod[rpcName] === 'function') return mod[rpcName];
    if (mod.actions && typeof mod.actions[rpcName] === 'function') return mod.actions[rpcName];
    const store = resolveNativeGameStore(mod);
    if (store && typeof store.getState === 'function') {
      const st = store.getState();
      if (st && typeof st[rpcName] === 'function') return st[rpcName].bind(st);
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
    const skills = hero && isPlainObject(hero.skills) ? Object.keys(hero.skills) : [];
    const hasPartyBuff = skills.some((k) => PARTY_BUFF_SKILLS.has(String(k).toUpperCase()));
    const cid = matchHeroClassId(hero);
    const cls = cid ? RAGNAIDLE_CLASSES.find((c) => c.id === cid) : null;
    const archId = cls ? cls.nativeArchetype : 'letalidade';
    const statMap = { alcateia: 'int', harmonia: 'int', regencia: 'int', letalidade: 'agi', sentinela: 'vit', encadear: 'str' };
    const reqStat = statMap[archId] || 'str';
    const val = num(d[reqStat], 1);
    const floorMet = val >= 40;
    const active = floorMet && (archId !== 'sentinela' || hasLeft) && (archId !== 'regencia' || hasPartyBuff || getHeroRole(hero) === 'support');
    const names = {
      alcateia: 'Alcateia', harmonia: 'Harmonia', regencia: 'Regencia',
      letalidade: 'Letalidade', sentinela: 'Sentinela', encadear: 'Encadear',
    };
    const channelPct = active ? Math.min(100, Math.round(((Math.min(130, val) - 40) / 90) * 100)) : 0;
    return { id: archId, namePt: names[archId] || archId, nameEn: names[archId] || archId, reqStat, floorMet, active, channelPct };
  }

  function scoreItemForHero(hero, item, slotKey) {
    if (!hero || !item || typeof item !== 'object') return 0;
    const role = getHeroRole(hero);
    const w = ROLE_WEIGHTS[role] || ROLE_WEIGHTS.dps;
    const st = isPlainObject(item.stats) ? item.stats : item;
    const fx = resolveItemWeaponMeta(item).effects || {};
    const awkMul = 1 + getItemAwakening(item) * 0.08;
    const base =
      num(st.atk, 0) * w.atk +
      num(st.matk, 0) * w.matk +
      num(st.def, 0) * w.def +
      num(st.mdef, 0) * w.mdef +
      num(st.hp, 0) * w.hp +
      num(st.str || fx.str, 0) * w.str +
      num(st.agi || fx.agi, 0) * w.agi +
      num(st.vit || fx.vit, 0) * w.vit +
      num(st.int || fx.int, 0) * w.int +
      num(st.dex || fx.dex, 0) * w.dex +
      num(st.luk || fx.luk, 0) * w.luk +
      num(st.crit || fx.crit, 0) * w.crit +
      num(st.critDmg || st.critdmg || fx.critdmg, 0) * w.critDmg +
      num(st.aspd || fx.aspd, 0) * w.aspd +
      num(st.atk_pct || fx.atkpct, 0) * (role === 'dps' ? 32 : 6) +
      num(st.matk_pct || fx.matkpct, 0) * (isHeroMagicOriented(hero) ? 32 : 8) +
      num(fx.bossdmg, 0) * (role === 'dps' ? 28 : 8) +
      num(fx.defpierce, 0) * (role === 'dps' ? 26 : 6) +
      num(fx.elemmastery, 0) * (isHeroMagicOriented(hero) ? 24 : 8) +
      num(fx.hppct, 0) * (role === 'tank' ? 26 : 8) +
      num(st.buff_pot || fx.buffpot, 0) * (role === 'support' ? 40 : 8) +
      num(st.guard_mastery || fx.guardmastery, 0) * (role === 'tank' ? 40 : 8) +
      getItemRefine(item) * w.refine +
      (Array.isArray(item.cards) ? item.cards.filter(Boolean).length * w.card : 0) +
      (Array.isArray(item.gems) ? item.gems.filter(Boolean).length * w.gem : 0);
    const slotBonus = slotKey === 'rightHand' ? 1.25 : (slotKey === 'armor' || slotKey === 'leftHand' ? 1.08 : 1.0);
    return Math.max(0, base * awkMul * slotBonus);
  }

  function estimateHeroDps(hero, heroIdx, invMap, mode) {
    const role = getHeroRole(hero);
    const d = getHeroDistributedStats(hero);
    const st = hero && isPlainObject(hero.stats) ? hero.stats : {};
    const lv = Math.max(1, num(hero.baseLevel || hero.level, 100));
    let gearScore = 0;
    for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
      const sk = CANONICAL_EQUIP_SLOTS[s];
      const eq = resolveEquipEntry(hero, sk, invMap);
      if (eq.item) gearScore += scoreItemForHero(hero, eq.item, sk);
    }
    const baseOff = Math.max(100, num(st.atk, 0) + num(st.matk, 0) * (isHeroMagicOriented(hero) ? 1.15 : 0.4) + (d.str + d.int + d.dex) * 8 + lv * 14);
    const arch = evaluateHeroArchetype(hero, invMap);
    const archMul = arch.active ? 1 + (arch.channelPct / 100) * 0.35 : 1.0;
    const roleMul = role === 'dps' ? 1.65 : (role === 'support' ? 0.55 : 0.45);
    const wbMul = (mode === 'wb_morroc' || mode === 'wb_freya') ? 1.25 : 1.0;
    return Math.max(1, Math.round((baseOff + gearScore * 1.4) * archMul * roleMul * wbMul * (1 + Math.min(200, heroIdx * 0))));
  }

  function analyzeEquipOptimizations(save, opts) {
    const o = opts || {};
    const invMap = flushInventoryIndexSync(save);
    const minRefine = getMinRefineProtect();
    const heroes = Array.isArray(save && save.heroes) ? save.heroes : [];
    const targetSet = Array.isArray(o.heroIndices) && o.heroIndices.length ? new Set(o.heroIndices) : null;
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
      if (meta.category !== 'equip' || !meta.slot || !classifyItemSafety(meta.item, minRefine).eligible) return;
      seen.add(uid);
      if (meta.slot === 'acc1' || meta.slot === 'acc2') {
        freeBySlot.acc1.push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '' });
        freeBySlot.acc2.push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '' });
      } else if (freeBySlot[meta.slot]) {
        freeBySlot[meta.slot].push({ uid, item: meta.item, slot: meta.slot, fromHeroName: '' });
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
          if (!classifyItemSafety(bCur.item, minRefine).eligible) continue;
          seen.add(bCur.uid);
          if (sk === 'acc1' || sk === 'acc2') {
            freeBySlot.acc1.push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName });
            freeBySlot.acc2.push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName });
          } else {
            freeBySlot[sk].push({ uid: bCur.uid, item: bCur.item, slot: sk, fromHeroName: bName });
          }
        }
      }
    }

    const quickRank = (x) => getItemRefine(x.item) * 14 + getItemAwakening(x.item) * 20 + num((x.item.stats && (x.item.stats.atk || x.item.stats.matk || x.item.stats.def)) || x.item.atk || x.item.def, 0);
    Object.keys(freeBySlot).forEach((sk) => {
      freeBySlot[sk].sort((a, b) => quickRank(b) - quickRank(a));
      if (freeBySlot[sk].length > 128) freeBySlot[sk] = freeBySlot[sk].slice(0, 128);
    });

    const candidates = [];
    for (let h = 0; h < heroes.length; h++) {
      if (targetSet && !targetSet.has(h)) continue;
      const hero = heroes[h];
      if (!hero || typeof hero !== 'object') continue;
      const heroId = getHeroId(hero, h);
      const heroName = getHeroName(hero, h);
      for (let s = 0; s < CANONICAL_EQUIP_SLOTS.length; s++) {
        const slot = CANONICAL_EQUIP_SLOTS[s];
        const cur = resolveEquipEntry(hero, slot, invMap);
        if (cur.item && !classifyItemSafety(cur.item, minRefine).eligible) continue;
        const curScore = cur.item ? scoreItemForHero(hero, cur.item, slot) : 0;
        const pool = freeBySlot[slot] || [];
        let best = null;
        let checked = 0;
        for (let i = 0; i < pool.length && checked < 24; i++) {
          const cand = pool[i];
          if (reservedUids.has(cand.uid)) continue;
          if (!canHeroEquipItem(hero, cand.item, slot, invMap).ok) continue;
          checked++;
          const sc = scoreItemForHero(hero, cand.item, slot);
          if (sc <= curScore * (cur.item ? 1.03 : 1.0)) continue;
          if (!best || sc > best.sc) best = { cand, sc };
        }
        if (!best) continue;
        reservedUids.add(best.cand.uid);
        const dpsDelta = Math.max(100, Math.round((best.sc - curScore) * 1.4));
        candidates.push({
          id: `${h}:${slot}:${cur.uid || 'empty'}:${best.cand.uid}`,
          category: 'equip',
          heroIndex: h,
          heroId,
          heroName,
          slotKey: slot,
          fromUid: cur.uid || null,
          fromLabel: formatItemLabel(cur.item),
          toUid: best.cand.uid,
          toItemId: getItemDefId(best.cand.item),
          fromHeroName: best.cand.fromHeroName || '',
          toLabel: `${formatItemLabel(best.cand.item)}${best.cand.fromHeroName ? ` (${best.cand.fromHeroName})` : ''}`,
          estimatedDpsDelta: dpsDelta,
          originPt: best.cand.fromHeroName ? `tirar de ${best.cand.fromHeroName}` : 'da bolsa',
          originEn: best.cand.fromHeroName ? `take from ${best.cand.fromHeroName}` : 'from bag',
          costZeny: 0,
        });
      }
    }
    return { candidates };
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
          const curMarcos = Array.isArray(eq.item.marcos) ? eq.item.marcos : [];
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

    const freeCrystals = Math.max(0, Math.round(num(s.ascensionCrystals || (s.ascension && s.ascension.freeCrystals), 0)));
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
      const drops = Object.create(null);
      const mons = cat.monsters && Array.isArray(cat.monsters.entries) ? cat.monsters.entries : [];
      for (let mi = 0; mi < mons.length; mi++) {
        const ds = Array.isArray(mons[mi].drops) ? mons[mi].drops : [];
        for (let di = 0; di < ds.length; di++) {
          const k = String(ds[di]).toLowerCase();
          if (!drops[k]) drops[k] = [];
          if (drops[k].length < 5 && drops[k].indexOf(mons[mi].name) < 0) drops[k].push(mons[mi].name);
        }
      }
      const eqPool = cat.items.entries.filter((it) => it && it.kind === 'equip' && it.slot && !ownedAegis.has(String(it.aegis || it.id).toLowerCase()));
      for (let pi = 0; pi < Math.min(4, proposed.length); pi++) {
        const ps = proposed[pi];
        const hIdx = heroes.findIndex((h, idx) => getHeroId(h, idx) === ps.heroId);
        const hero = hIdx >= 0 ? heroes[hIdx] : null;
        if (!hero) continue;
        ['rightHand', 'leftHand', 'headTop', 'armor'].forEach((slotKey) => {
          const curEq = resolveEquipEntry(hero, slotKey, invMap);
          const curScore = curEq.item ? scoreItemForHero(hero, curEq.item, slotKey) : 0;
          const cands = eqPool.filter((c) => c.slot === slotKey && canHeroEquipItem(hero, c, slotKey, invMap).ok).slice(0, 40);
          let best = null;
          let bestPct = 0;
          for (let ci = 0; ci < cands.length; ci++) {
            const c = cands[ci];
            const sc = scoreItemForHero(hero, Object.assign({ refine: 20, awakening: 0 }, c.stats || {}), slotKey);
            const pct = curScore > 0 ? ((sc - curScore) / curScore) * 100 : (sc > 0 ? 12 : 0);
            if (pct > bestPct && pct > 1) { bestPct = pct; best = c; }
          }
          if (best) {
            correrAtras.push({ aegis: best.aegis, name: best.name, rarity: best.rarity || 'mythic', heroName: ps.name, slotKey, replacesLabel: curEq.item ? formatItemLabel(curEq.item) : '(vazio)', gainPct: Number(Math.min(180, bestPct).toFixed(1)), droppedBy: drops[String(best.aegis || best.id).toLowerCase()] || [] });
          }
        });
      }
      correrAtras.sort((a, b) => b.gainPct - a.gainPct);
    }

    return {
      jaDaPraFazer: { totalCount: uparAgora.length + ((simReport && simReport.items) ? simReport.items.length : 0), uparAgora, attributes, ascension: { freeCrystals, spendNow, nextBestNodes } },
      correrAtras,
      valeUparFuturamente,
      marcos,
    };
  }

  function buildDetailedSimulationReport(save, opts) {
    const o = opts || {};
    const mode = VALID_MODES.indexOf(o.mode) >= 0 ? o.mode : getMode();
    const q = simulateQuartets(save, { mode });
    const members = (q.best && q.best.members) ? q.best.members : [];
    const heroIndices = members.map((m) => m.heroIndex);
    const eqPlan = analyzeEquipOptimizations(save, { heroIndices, mode });
    const items = eqPlan.candidates;
    const beforeDps = Math.max(1, members.reduce((a, m) => a + m.dps, 0));
    const deltaAbs = items.reduce((a, it) => a + num(it.estimatedDpsDelta, 0), 0);
    const afterDps = beforeDps + deltaAbs;
    const deltaPct = beforeDps > 0 ? (deltaAbs / beforeDps) * 100 : 0;
    const proposedTeamSlots = members.map((m, idx) => ({
      slotNum: idx + 1, created: true, heroId: m.heroId, name: m.name, role: m.role, classId: m.classId, dpsEst: m.dps,
    }));
    const report = {
      mode,
      target: String(o.target !== undefined ? o.target : getTarget()),
      proposedTeamSlots,
      items,
      dps: { before: { modeDps: beforeDps }, after: { modeDps: afterDps }, deltaAbs, deltaPct },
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

    // Liberate cards
    const unsocket = resolveExactGameRpc(esm, 'inv_unsocket_card');
    if (Array.isArray(plan && plan.liberar) && unsocket) {
      for (let i = 0; i < plan.liberar.length; i++) {
        const lib = plan.liberar[i];
        const piece = (st.heroes || []).reduce((acc, h) => acc || Object.values(h.equip || {}).find((e) => e && e.uid === lib.uid), null);
        if (piece && Array.isArray(piece.cards)) {
          const pos = piece.cards.indexOf(lib.carta);
          if (pos >= 0) { await unsocket(lib.uid, pos + 1); results.push('inv_unsocket_card'); }
        }
      }
    }

    // Per-hero equip, cards, skills, loadout, species, stats
    const socketFn = resolveExactGameRpc(esm, 'inv_socket_card');
    if (Array.isArray(plan && plan.herois)) {
      for (let i = 0; i < plan.herois.length; i++) {
        const hp = plan.herois[i];
        const hero = (st.heroes || []).find((h) => h && h.id === hp.id);
        if (hp.equip && typeof st.equipItem === 'function') {
          Object.keys(hp.equip).forEach((sk) => { st.equipItem(hp.id, hp.equip[sk], sk); results.push('equipItem'); });
        }
        if (hp.cartas && socketFn) {
          Object.keys(hp.cartas).forEach((pieceUid) => {
            (hp.cartas[pieceUid] || []).forEach((cardAegis) => {
              const cardObj = (st.inventory || []).find((x) => x && x.aegis === cardAegis);
              if (cardObj) { socketFn(pieceUid, cardObj.uid); results.push('inv_socket_card'); }
            });
          });
        }
        if (Array.isArray(hp.aprender) && typeof st.levelTreeSkill === 'function') {
          hp.aprender.forEach((ap) => {
            const curLv = (hero && hero.loadout && hero.loadout.levels && num(hero.loadout.levels[ap.skill], 0)) || 0;
            for (let lv = curLv; lv < num(ap.para, 0); lv++) { st.levelTreeSkill(hp.id, ap.skill); results.push('levelTreeSkill'); }
          });
        }
        if (hp.loadout && typeof st.setLoadout === 'function') { st.setLoadout(hp.id, hp.loadout); results.push('setLoadout'); }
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

  async function applyPlanNowAsync() {
    if (!STATE.save || STATE.approvalRunning) return;
    const lock = detectActiveCombatOrInstanceLock(STATE.save);
    if (lock.locked) { showToast(L(`Bloqueado em combate (${lock.reasonCode}).`, `Locked in combat (${lock.reasonCode}).`), 'warn'); return; }
    STATE.approvalRunning = true;
    STATE.executionProgress = { active: true, pct: 20, labelPt: 'Preparando backup e verificando classe/arma...', labelEn: 'Preparing backup and checking class/weapon...' };
    scheduleRender();
    try {
      const sim = STATE.lastSimulation || buildDetailedSimulationReport(STATE.save, { force: true });
      const raw = lsRawGet(STATE.saveKey);
      if (raw) lsRawSet(`${STORAGE_KEYS.saveBackupPrefix}${getProfileId()}`, raw);
      const beforeSnap = captureAccountInventorySnapshot(STATE.save);
      const clone = JSON.parse(JSON.stringify(STATE.save));
      const invMap = flushInventoryIndexSync(clone);
      const expectedChecks = { equip: [], skills: [] };
      let mutated = 0;
      const items = Array.isArray(sim.items) ? sim.items : [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const hero = clone.heroes && clone.heroes[it.heroIndex];
        if (!hero || !it.toUid) continue;
        const candMeta = invMap.get(String(it.toUid));
        const candObj = candMeta ? candMeta.item : null;
        if (!candObj || !canHeroEquipItem(hero, candObj, it.slotKey, invMap).ok) continue;
        if (!isPlainObject(hero.equip)) hero.equip = {};
        const cur = resolveEquipEntry(hero, it.slotKey, invMap);
        const nk = cur.nativeKey || it.slotKey;
        const prevUid = cur.uid || '';
        hero.equip[nk] = typeof cur.item === 'object' ? candObj : String(it.toUid);
        expectedChecks.equip.push({ stepId: it.id, heroIndex: it.heroIndex, heroName: it.heroName, slotKey: it.slotKey, prevUid, expectedUid: String(it.toUid) });
        mutated++;
      }
      if (mutated === 0) {
        showToast(L('Nenhuma troca elegivel pendente.', 'No eligible pending swaps.'), 'ok');
        return;
      }
      clone.saveSeq = num(clone.saveSeq, 0) + 1;
      clone.lastTick = Date.now();
      lsRawSet(STATE.saveKey, JSON.stringify(clone));
      const readback = verifyCommittedSaveReadback(STATE.saveKey, expectedChecks);
      const afterSnap = captureAccountInventorySnapshot(clone);
      verifyAccountInventorySnapshot(beforeSnap, afterSnap);
      STATE.lastExecutionLog = { timestamp: new Date().toISOString(), mutated, readback };
      lsSet(`${STORAGE_KEYS.lastExecLogPrefix}${getProfileId()}`, STATE.lastExecutionLog);
      STATE.needsGameReloadHint = !readback.ok;
      readSaveReadOnly(true);
      STATE.lastSimulation = buildDetailedSimulationReport(STATE.save, { force: true });
      showToast(readback.ok ? L(`${mutated} troca(s) confirmada(s) no save!`, `${mutated} swap(s) confirmed!`) : L('O jogo reverteu parte das trocas — veja Diag.', 'Game reverted changes — check Diag.'), readback.ok ? 'ok' : 'warn');
    } finally {
      STATE.approvalRunning = false;
      STATE.executionProgress = null;
      scheduleRender();
    }
  }

  async function openOfficialBuilderForTeam() {
    if (!STATE.save) return;
    const url = `${GAME_ORIGIN}/wiki/builder`;
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).catch(() => {}); } catch (_) { /* ignore */ }
    postDesktop('open_external_url', { url });
    showToast(L('Simulador Oficial aberto.', 'Official Builder opened.'), 'ok');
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
  function humanRole(r) { const nr = normalizeRole(r); return nr === 'tank' ? 'Tank' : (nr === 'support' ? L('Suporte', 'Support') : 'DPS'); }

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
      body = `<div class="rio-sub-lbl">${L('Trocas de equipamento (Antes → Depois)', 'Gear swaps (Before → After)')}</div>${renderHeroDiffHtml(sim)}
        <div class="rio-sub-lbl">${L('Upar agora', 'Upgrade now')}</div>${up}
        <div class="rio-sub-lbl">${L('Atributos (se resetar)', 'Attributes (if reset)')}</div>${attrs}
        <details class="rio-details"><summary><span>${L(`Ascensao (${asc.freeCrystals} cristais livres)`, `Ascension (${asc.freeCrystals} free)`)}</span><span>›</span></summary><div class="rio-details-body">${asc.nextBestNodes.map((n) => `<div class="rio-sub">${esc(n.namePt)} · custo ${n.cost} · +${n.gainPct}%</div>`).join('')}</div></details>`;
    } else if (sub === 'chase') {
      body = `<div class="rio-sub" style="margin-bottom:5px;">${L('Testados em +20 sem estrela (apenas armas legais para cada classe).', 'Tested at +20, 0 stars (class-legal weapons only).')}</div>` + (ap.correrAtras.map((c) => `<div class="rio-upg chase"><div class="rio-upg-pct">+${c.gainPct}%</div><div class="rio-upg-body"><strong>${esc(c.name)}</strong> <span class="rio-badge ${esc(c.rarity)}">${esc(c.rarity)}</span><div class="rio-sub">${esc(c.heroName)} · ${esc(humanSlot(c.slotKey))} · ${L('no lugar de', 'replaces')} ${esc(c.replacesLabel)}</div>${c.droppedBy.length ? `<details class="rio-details"><summary><span>${L('onde dropa ›', 'drops ›')}</span></summary><div class="rio-details-body rio-sub">${esc(c.droppedBy.join(', '))}</div></details>` : ''}</div></div>`).join('') || `<div class="rio-sub">${L('Nenhum item superior ausente.', 'None found.')}</div>`);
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
      return `<div class="rio-hero ${STATE.selectedDiffHeroId === sl.heroId ? 'sel' : ''}" data-act="diff-hero" data-hero-id="${esc(sl.heroId)}">
        <div class="rio-row"><strong style="font-size:10.5px;">${esc(sl.name)}</strong><span class="rio-badge ${sl.role}">${esc(humanRole(sl.role))}</span></div>
        <div class="rio-sub">${esc(cls ? cls.name : '')}</div>
        <div style="font-size:12px;font-weight:800;">${fmtCompactNumber(sl.dpsEst)}/s</div>
        <div style="font-size:9px;color:${n ? 'var(--goldHi)' : '#8af0ab'};font-weight:700;">${n ? `${n} troca(s) ▾` : 'Otimo ✓'}</div>
      </div>`;
    }).join('');

    const guide = STATE.guideOpen
      ? `<div class="rio-step" style="padding:7px 9px;"><div class="rio-row"><strong style="color:var(--goldHi);font-size:10.5px;">${L('Como usar', 'How to use')}</strong><button class="rio-btn" style="padding:1px 6px;font-size:9px;" data-act="toggle-guide">${L('esconder', 'hide')}</button></div><div class="rio-sub" style="margin-top:3px;">1. Escolha o desafio e quem vai · 2. Veja o DPS e toque nos herois · 3. Clique em Aplicar Tudo.</div></div>`
      : `<div class="rio-step" style="padding:5px 9px;"><div class="rio-row"><strong style="font-size:10.5px;">${L('Como usar', 'How to use')}</strong><button class="rio-btn" style="padding:1px 6px;font-size:9px;" data-act="toggle-guide">${L('mostrar', 'show')}</button></div></div>`;

    const selDecks = getSelectedDeckIds();
    const partial = (STATE.catalogStatus && STATE.catalogStatus.partialSimulation) ? `<div class="rio-drift-banner" style="border-radius:7px;margin-bottom:7px;"><span>${L('Catalogo local ausente — simulacao parcial', 'Local catalog missing — partial simulation')}</span></div>` : '';
    const prog = STATE.executionProgress && STATE.executionProgress.active ? `<div class="rio-sub" style="color:var(--goldHi);margin-top:5px;">${esc(getLang() === 'en' ? STATE.executionProgress.labelEn : STATE.executionProgress.labelPt)}</div>` : '';
    const rel = STATE.needsGameReloadHint ? `<div class="rio-row" style="margin-top:6px;"><span class="rio-sub" style="color:#ffd486;">${L('Recarregue o jogo para confirmar.', 'Reload game to confirm.')}</span><button class="rio-btn pri" data-act="reload-game">${L('Recarregar', 'Reload')}</button></div>` : '';

    return `${partial}${guide}
      <div class="rio-step">
        <div class="rio-step-hdr"><div class="rio-step-title"><span class="rio-num">1</span><span>${L('Configurar a simulacao', 'Set up simulation')}</span></div><button class="rio-btn" data-act="refresh">${L('Atualizar', 'Refresh')}</button></div>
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
        <div class="rio-row"><div class="rio-big-dps">${fmtCompactNumber(sim.dps.after.modeDps)}<span style="font-size:12px;color:var(--muted);">/s</span></div><span class="rio-gain">${sim.dps.deltaAbs > 0 ? `+${sim.dps.deltaPct.toFixed(1)}%` : 'OK'}</span></div>
        <div class="rio-sub">${L(`hoje ${fmtCompactNumber(sim.dps.before.modeDps)}/s · ${sim.items.length} troca(s)`, `now ${fmtCompactNumber(sim.dps.before.modeDps)}/s · ${sim.items.length} swap(s)`)}</div>
        <div class="rio-hero-grid">${tiles}</div>
        <div class="rio-cta-row">
          <button class="rio-btn pri" data-act="apply-all" ${STATE.approvalRunning ? 'disabled' : ''}>${L(`Aplicar Tudo (${sim.items.length})`, `Apply All (${sim.items.length})`)}</button>
          <button class="rio-btn gem" data-act="gems">${L('Engastar Gemas', 'Socket Gems')}</button>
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
    const rows = (list) => list.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${fmtCompactNumber(r.maxHp)}</td><td>${fmtCompactNumber(r.areaDps)}/s</td><td>${fmtCompactNumber(r.incomingDps)}/s</td><td>${fmtCompactNumber(r.totalHealPerSec)}/s</td><td style="color:${r.holdsCommon ? '#8af0ab' : '#ffb3ba'};font-weight:700;">${r.holdsCommon ? L('aguenta', 'holds') : L('cai', 'dies')}</td><td>${r.uptimePct}%</td></tr>`).join('');
    const k = ab.kpis;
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
        <div class="rio-grid2" style="margin-bottom:6px;">
          <div class="rio-kpi"><div class="rio-sub">${L('Comuns/min', 'Common/min')}</div><strong>${k.commonPerMin}</strong></div>
          <div class="rio-kpi"><div class="rio-sub">${L('Por comum', 'Per mob')}</div><strong>${k.secPerCommon}s</strong></div>
          <div class="rio-kpi"><div class="rio-sub">MVP</div><strong>${k.secPerMvp}s</strong></div>
          <div class="rio-kpi"><div class="rio-sub">${L('Em campo', 'On field')}</div><strong>${k.mobsOnField}</strong></div>
        </div>
        <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;"><thead><tr style="border-bottom:1px solid var(--bdr);text-align:left;color:var(--muted);"><th>Heroi</th><th>HP</th><th>DPS</th><th>Recebe</th><th>Cura</th><th>Aguenta?</th><th>%</th></tr></thead><tbody>${rows(ab.suggested.heroRows)}</tbody></table></div>
        <details class="rio-details"><summary><span>${L('Com a build de hoje', 'With current build')}</span><span>›</span></summary><div class="rio-details-body" style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:9.5px;"><tbody>${rows(ab.current.heroRows)}</tbody></table></div></details>
        <div class="rio-cta-row"><button class="rio-btn pri" data-act="apply-all">${L(`Aplicar Tudo (${sim.items.length})`, `Apply All (${sim.items.length})`)}</button><button class="rio-btn gem" data-act="gems">${L('Engastar Gemas', 'Socket Gems')}</button><button class="rio-btn" data-act="builder">${L('Ver no Builder', 'Open Builder')}</button></div>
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
        <div class="rio-row"><span>${L('Proteger itens com refino >=', 'Protect items with refine >=')}</span><input type="number" min="0" max="20" style="width:52px;background:#0a0f1f;color:var(--txt);border:1px solid var(--bdr);border-radius:5px;padding:3px 5px;" data-act="min-refine" value="${getMinRefineProtect()}" /></div>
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

    root.innerHTML = `<div class="rio-panel${STATE.wideMode ? ' wide' : ''}"><div id="rio-hdr-slot">${hdrHtml}</div><div id="rio-drift-slot">${driftHtml}</div><div id="rio-progress-slot"></div><div class="rio-tabs" id="rio-tabs-slot">${tabsHtml}</div><div class="rio-body" id="rio-body-slot">${bodyHtml}</div></div><div id="rio-toast-slot">${toastHtml}</div>`;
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
        else if (act === 'refresh') { refreshCycle(true); showToast(L('Atualizado!', 'Updated!'), 'ok'); }
        else if (act === 'apply-all') applyPlanNowAsync();
        else if (act === 'gems') { showToast(L('Engastar e gratis; remover depois custa recursos.', 'Socketing is free; removing costs resources.'), 'warn'); executeNativeGemsPlanAsync([]); }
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
    analyzeEquipOptimizations, buildAbyssNightmarePlan, buildCardReleaseAndSwapPlan, buildCovilThreePhasePlan, buildDeckRotationPlan,
    buildDetailedSimulationReport, buildDriftDiagnosticJson, buildWorldAndGuildBossPlan, callGameAllowedAction, canHeroEquipItem,
    captureAccountInventorySnapshot, classifyItemSafety, evaluateLocalCatalogStatus, executeNativeGamePlanAsync, executeNativeGemsPlanAsync,
    extractActiveBazarUidSet, flushInventoryIndexSync, fmtCompactNumber, getCatalogStatus: () => STATE.catalogStatus,
    getLastCatalogSyncRejection: () => STATE.lastCatalogSyncRejection, getLastStorageAudit: () => STATE.lastStorageAudit,
    getNormalizedLocalCatalog, getPickedHeroIds, getWhoGoesMode, inferItemSlotAndKind, isCardCompatibleWithSlot, isItemListedInBazar,
    loadGameEsmModuleAsync, resolveCatalogTargetProfile, resolveItemWeaponMeta, setNormalizedLocalCatalog, setWhoGoesMode,
    simulateAbyssNightmareMap, simulateQuartets, togglePickedHeroId, verifyAccountInventorySnapshot, verifyCommittedSaveReadback, teardown,
    getLicenseInfo: () => STATE.licenseInfo,
  };

  injectStyles();
  try { window.chrome.webview.addEventListener('message', handleHostMessage); } catch (_) { /* ignore */ }
  try { window.addEventListener('resize', debouncedResize); } catch (_) { /* ignore */ }
  refreshCycle(true);
  loadGameEsmModuleAsync().then(() => { if (!STATE.disposed && STATE.save) evaluateLocalCatalogStatus(STATE.save, STATE.gameModuleCache); }).catch(() => {});
  pollTimer = setInterval(() => { if (!document.hidden) refreshCycle(false); }, 4000);
  scheduleRender();
})();
