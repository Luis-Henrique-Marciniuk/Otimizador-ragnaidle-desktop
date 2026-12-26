'use strict';

/**
 * Pure schema validation and normalization for local RagnaIdle reference catalogs.
 * Zero obfuscation, zero dynamic code execution.
 */

const CANONICAL_CARD_SLOTS = Object.freeze([
  'armor',
  'rightHand',
  'leftHand',
  'garment',
  'shoes',
  'headTop',
  'acc',
]);

const CANONICAL_EQUIP_SLOTS = Object.freeze([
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
]);

const REQUIRED_DOMAINS = Object.freeze(['monsters', 'items', 'cards']);
const ALL_DOMAINS = Object.freeze(['monsters', 'items', 'cards', 'skills', 'gemRanges']);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function normalizeKey(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  return s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function toFiniteNumber(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeCardSlotGroup(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  if (s === 'armor' || s === 'armour' || s === 'body' || s === 'armadura') return 'armor';
  if (s === 'righthand' || s === 'weapon' || s === 'mainhand' || s === 'arma') return 'rightHand';
  if (s === 'lefthand' || s === 'shield' || s === 'offhand' || s === 'escudo') return 'leftHand';
  if (s === 'garment' || s === 'robe' || s === 'cloak' || s === 'manteau' || s === 'capa') return 'garment';
  if (s === 'shoes' || s === 'footgear' || s === 'boots' || s === 'botas') return 'shoes';
  if (s === 'head' || s === 'headtop' || s === 'headmid' || s === 'headlow' || s === 'headgear' || s === 'helm' || s === 'topo') return 'headTop';
  if (s === 'acc' || s === 'acc1' || s === 'acc2' || s === 'accessory' || s === 'accessories' || s === 'acessorio') return 'acc';
  return '';
}

function normalizeEquipSlot(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  if (s === 'righthand' || s === 'weapon' || s === 'mainhand' || s === 'arma') return 'rightHand';
  if (s === 'lefthand' || s === 'shield' || s === 'offhand' || s === 'escudo') return 'leftHand';
  if (s === 'armor' || s === 'armour' || s === 'body' || s === 'armadura') return 'armor';
  if (s === 'garment' || s === 'robe' || s === 'cloak' || s === 'manteau' || s === 'capa') return 'garment';
  if (s === 'shoes' || s === 'footgear' || s === 'boots' || s === 'botas') return 'shoes';
  if (s === 'headtop' || s === 'head' || s === 'headgear' || s === 'helm' || s === 'topo') return 'headTop';
  if (s === 'headmid' || s === 'mid' || s === 'meio') return 'headMid';
  if (s === 'headlow' || s === 'low' || s === 'baixo') return 'headLow';
  if (s === 'acc1' || s === 'accessory1' || s === 'ring1') return 'acc1';
  if (s === 'acc2' || s === 'accessory2' || s === 'ring2') return 'acc2';
  if (s === 'acc' || s === 'accessory' || s === 'accessories' || s === 'acessorio') return 'acc1';
  return '';
}

function toEntryList(raw) {
  if (!raw || typeof raw !== 'object') return [];
  if (Array.isArray(raw)) return raw.map((item, idx) => ({ item, key: String(idx) }));
  return Object.keys(raw).map((k) => {
    const val = raw[k];
    return { item: isPlainObject(val) ? Object.assign({ _key: k }, val) : val, key: k };
  });
}

function sanitizeStatsMap(rawStats) {
  const out = {};
  if (!isPlainObject(rawStats)) return out;
  const keys = Object.keys(rawStats);
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || '').trim().toLowerCase();
    if (!k) continue;
    const n = Number(rawStats[keys[i]]);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

function pushWarning(warnings, msg, cap) {
  const limit = cap || 50;
  if (warnings.length < limit) warnings.push(msg);
}

function addLookupAliases(byId, record, keys) {
  for (let i = 0; i < keys.length; i++) {
    const raw = keys[i];
    if (!raw) continue;
    const lower = String(raw).trim().toLowerCase();
    const slug = normalizeKey(raw);
    if (lower && !Object.prototype.hasOwnProperty.call(byId, lower)) byId[lower] = record;
    if (slug && !Object.prototype.hasOwnProperty.call(byId, slug)) byId[slug] = record;
  }
}

function validateMonsterCatalog(raw) {
  const warnings = [];
  const entries = [];
  const byId = {};
  let skippedCount = 0;

  if (!raw || typeof raw !== 'object') {
    return { validCount: 0, skippedCount: 0, warnings: ['monster_catalog_missing'], entries, byId };
  }

  const list = toEntryList(raw);
  for (let i = 0; i < list.length; i++) {
    const e = list[i].item;
    if (!isPlainObject(e)) {
      skippedCount++;
      pushWarning(warnings, `monster_entry_invalid_type:${list[i].key}`);
      continue;
    }
    const id = String(e.id || e.aegis || e._key || '').trim();
    const hp = Number(e.hp);
    if (!id) {
      skippedCount++;
      pushWarning(warnings, `monster_entry_missing_id:${list[i].key}`);
      continue;
    }
    if (!Number.isFinite(hp) || hp <= 0) {
      skippedCount++;
      pushWarning(warnings, `monster_entry_invalid_hp:${id}`);
      continue;
    }

    const floorNum = e.floor !== undefined && e.floor !== null ? toFiniteNumber(e.floor, null) : null;
    const rec = {
      id,
      name: String(e.name || id).trim(),
      hp,
      def: Math.max(0, toFiniteNumber(e.def, 0)),
      mdef: Math.max(0, toFiniteNumber(e.mdef, 0)),
      atk: Math.max(0, toFiniteNumber(e.atk, 0)),
      matk: Math.max(0, toFiniteNumber(e.matk, 0)),
      element: String(e.element || 'neutral').trim().toLowerCase(),
      race: String(e.race || 'formless').trim().toLowerCase(),
      size: String(e.size || 'medium').trim().toLowerCase(),
      isBoss: e.isBoss === true || e.boss === true || String(e.tier || '').toLowerCase() === 'boss' || String(e.kind || '').toLowerCase() === 'boss',
      floor: floorNum !== null && floorNum > 0 ? Math.round(floorNum) : null,
      mode: String(e.mode || '').trim().toLowerCase(),
      tags: Array.isArray(e.tags) ? e.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [],
    };
    entries.push(rec);
    addLookupAliases(byId, rec, [rec.id, rec.name, e.aegis]);
  }

  return { validCount: entries.length, skippedCount, warnings, entries, byId };
}

function validateItemCatalog(raw) {
  const warnings = [];
  const entries = [];
  const byId = {};
  let skippedCount = 0;

  if (!raw || typeof raw !== 'object') {
    return { validCount: 0, skippedCount: 0, warnings: ['item_catalog_missing'], entries, byId };
  }

  const list = toEntryList(raw);
  for (let i = 0; i < list.length; i++) {
    const e = list[i].item;
    if (!isPlainObject(e)) {
      skippedCount++;
      pushWarning(warnings, `item_entry_invalid_type:${list[i].key}`);
      continue;
    }
    const id = String(e.id || e.aegis || e.defId || e._key || '').trim();
    if (!id) {
      skippedCount++;
      pushWarning(warnings, `item_entry_missing_id:${list[i].key}`);
      continue;
    }

    const rawKind = String(e.kind || e.type || e.category || 'equip').trim().toLowerCase();
    const rawSlot = e.slot || e.equipSlot || e.slotType || e.wearSlot || e.part || e.position || '';
    const slot = normalizeEquipSlot(rawSlot);
    const kind = /(card|carta)/.test(rawKind)
      ? 'card'
      : (/(gem|gema|rune|runa|jewel|orb)/.test(rawKind)
        ? 'gem'
        : (/(material|mat|consum|potion|etc|misc)/.test(rawKind) ? 'material' : 'equip'));

    const rec = {
      id,
      aegis: String(e.aegis || id).trim(),
      name: String(e.name || e.aegis || id).trim(),
      kind,
      slot,
      refineable: e.refineable !== false,
      maxCards: Math.max(0, Math.round(toFiniteNumber(e.maxCards !== undefined ? e.maxCards : e.slots, 0))),
      maxGems: Math.max(0, Math.round(toFiniteNumber(e.maxGems !== undefined ? e.maxGems : e.gemSlots, 0))),
      stats: sanitizeStatsMap(e.stats || e.affixes || e.bonuses),
    };
    entries.push(rec);
    addLookupAliases(byId, rec, [rec.id, rec.aegis, rec.name, e.defId]);
  }

  return { validCount: entries.length, skippedCount, warnings, entries, byId };
}

function validateCardCatalog(raw) {
  const warnings = [];
  const entries = [];
  const byId = {};
  let skippedCount = 0;

  if (!raw || typeof raw !== 'object') {
    return { validCount: 0, skippedCount: 0, warnings: ['card_catalog_missing'], entries, byId };
  }

  const list = toEntryList(raw);
  for (let i = 0; i < list.length; i++) {
    const e = list[i].item;
    if (!isPlainObject(e)) {
      skippedCount++;
      pushWarning(warnings, `card_entry_invalid_type:${list[i].key}`);
      continue;
    }
    const id = String(e.id || e.aegis || e.defId || e._key || '').trim();
    if (!id) {
      skippedCount++;
      pushWarning(warnings, `card_entry_missing_id:${list[i].key}`);
      continue;
    }
    const rawSlot = e.slotGroup || e.slot || e.equipSlot || e.targetSlot || e.compoundOn || e.location || '';
    const slotGroup = normalizeCardSlotGroup(rawSlot);
    if (!slotGroup || CANONICAL_CARD_SLOTS.indexOf(slotGroup) < 0) {
      skippedCount++;
      pushWarning(warnings, `card_entry_invalid_slot:${id}:${String(rawSlot || 'empty')}`);
      continue;
    }

    const rec = {
      id,
      aegis: String(e.aegis || id).trim(),
      name: String(e.name || e.aegis || id).trim(),
      slotGroup,
      stats: sanitizeStatsMap(e.stats || e.affixes || e.bonuses),
      tags: Array.isArray(e.tags) ? e.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : [],
    };
    entries.push(rec);
    addLookupAliases(byId, rec, [rec.id, rec.aegis, rec.name, e.defId]);
  }

  return { validCount: entries.length, skippedCount, warnings, entries, byId };
}

function validateSkillCatalog(raw) {
  const warnings = [];
  const entries = [];
  const byId = {};
  let skippedCount = 0;

  if (!raw || typeof raw !== 'object') {
    return { validCount: 0, skippedCount: 0, warnings: ['skill_catalog_missing'], entries, byId };
  }

  const list = toEntryList(raw);
  for (let i = 0; i < list.length; i++) {
    const e = list[i].item;
    if (!isPlainObject(e)) {
      skippedCount++;
      pushWarning(warnings, `skill_entry_invalid_type:${list[i].key}`);
      continue;
    }
    const id = String(e.id || e.aegis || e._key || '').trim();
    if (!id) {
      skippedCount++;
      pushWarning(warnings, `skill_entry_missing_id:${list[i].key}`);
      continue;
    }
    const roleRaw = String(e.roleHint || e.role || '').trim().toLowerCase();
    const roleHint = (roleRaw === 'dps' || roleRaw === 'tank' || roleRaw === 'support') ? roleRaw : '';
    const dmgRaw = String(e.damageType || e.elementType || '').trim().toLowerCase();
    const damageType = (dmgRaw === 'magic' || dmgRaw === 'magical') ? 'magic' : 'physical';

    const rec = {
      id,
      name: String(e.name || id).trim(),
      classId: String(e.classId || e.job || '').trim().toLowerCase(),
      roleHint,
      damageType,
      maxLevel: Math.max(1, Math.round(toFiniteNumber(e.maxLevel, 10))),
      multiplier: Math.max(0, toFiniteNumber(e.multiplier, 1)),
      cooldown: Math.max(0, toFiniteNumber(e.cooldown, 0)),
      isPartyBuff: e.isPartyBuff === true || e.partyBuff === true,
      isHeal: e.isHeal === true || e.heal === true,
    };
    entries.push(rec);
    addLookupAliases(byId, rec, [rec.id, rec.name, e.aegis]);
  }

  return { validCount: entries.length, skippedCount, warnings, entries, byId };
}

function validateGemRangesCatalog(raw) {
  const warnings = [];
  const entries = [];
  const byId = {};
  let skippedCount = 0;

  if (!raw || typeof raw !== 'object') {
    return { validCount: 0, skippedCount: 0, warnings: ['gem_ranges_catalog_missing'], entries, byId };
  }

  const list = toEntryList(raw);
  for (let i = 0; i < list.length; i++) {
    const e = list[i].item;
    if (!isPlainObject(e)) {
      skippedCount++;
      pushWarning(warnings, `gem_range_invalid_type:${list[i].key}`);
      continue;
    }
    const stat = String(e.stat || e.key || e.id || e._key || '').trim().toLowerCase();
    const id = String(e.id || e._key || stat).trim();
    const minVal = Number(e.min !== undefined ? e.min : 0);
    const maxVal = Number(e.max);
    if (!stat) {
      skippedCount++;
      pushWarning(warnings, `gem_range_missing_stat:${list[i].key}`);
      continue;
    }
    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= 0 || minVal > maxVal) {
      skippedCount++;
      pushWarning(warnings, `gem_range_invalid_bounds:${stat}`);
      continue;
    }

    const rec = {
      id,
      stat,
      min: minVal,
      max: maxVal,
      tier: Math.max(1, Math.round(toFiniteNumber(e.tier, 1))),
      unit: String(e.unit || 'flat').trim().toLowerCase(),
    };
    entries.push(rec);
    addLookupAliases(byId, rec, [rec.id, rec.stat]);
  }

  return { validCount: entries.length, skippedCount, warnings, entries, byId };
}

function evaluateCatalogCompleteness(domainReports, fileReportOpt, thresholdsOpt) {
  const dr = isPlainObject(domainReports) ? domainReports : {};
  const fr = isPlainObject(fileReportOpt) ? fileReportOpt : {};
  const th = isPlainObject(thresholdsOpt) ? thresholdsOpt : {};
  const minItems = Math.max(1, Math.round(toFiniteNumber(th.minItems, 1)));
  const minCards = Math.max(1, Math.round(toFiniteNumber(th.minCards, 1)));
  const minMonsters = Math.max(1, Math.round(toFiniteNumber(th.minMonsters, 1)));

  const counts = {
    monsters: dr.monsters ? toFiniteNumber(dr.monsters.validCount, 0) : 0,
    items: dr.items ? toFiniteNumber(dr.items.validCount, 0) : 0,
    cards: dr.cards ? toFiniteNumber(dr.cards.validCount, 0) : 0,
    skills: dr.skills ? toFiniteNumber(dr.skills.validCount, 0) : 0,
    gemRanges: dr.gemRanges ? toFiniteNumber(dr.gemRanges.validCount, 0) : 0,
  };
  const skippedCounts = {
    monsters: dr.monsters ? toFiniteNumber(dr.monsters.skippedCount, 0) : 0,
    items: dr.items ? toFiniteNumber(dr.items.skippedCount, 0) : 0,
    cards: dr.cards ? toFiniteNumber(dr.cards.skippedCount, 0) : 0,
    skills: dr.skills ? toFiniteNumber(dr.skills.skippedCount, 0) : 0,
    gemRanges: dr.gemRanges ? toFiniteNumber(dr.gemRanges.skippedCount, 0) : 0,
  };

  const hasMonsters = counts.monsters >= minMonsters;
  const hasItems = counts.items >= minItems;
  const hasCards = counts.cards >= minCards;
  const hasSkills = counts.skills >= 1;
  const hasGemRanges = counts.gemRanges >= 1;

  const missingDomains = [];
  if (!hasMonsters) missingDomains.push('monsters');
  if (!hasItems) missingDomains.push('items');
  if (!hasCards) missingDomains.push('cards');
  if (!hasSkills) missingDomains.push('skills');
  if (!hasGemRanges) missingDomains.push('gemRanges');

  const truncatedFiles = Array.isArray(fr.truncatedFiles) ? fr.truncatedFiles.slice() : [];
  const hasRequiredDomainTruncation = truncatedFiles.some((tf) => {
    const dom = String((tf && tf.domain) || '').trim();
    return !dom || dom === 'combined' || REQUIRED_DOMAINS.indexOf(dom) >= 0;
  });

  const warnings = [];
  for (let i = 0; i < ALL_DOMAINS.length; i++) {
    const d = ALL_DOMAINS[i];
    const dw = dr[d] && Array.isArray(dr[d].warnings) ? dr[d].warnings : [];
    for (let j = 0; j < dw.length && warnings.length < 60; j++) {
      warnings.push(`${d}:${dw[j]}`);
    }
  }
  if (hasRequiredDomainTruncation) {
    warnings.push('required_domain_truncated_json');
  }

  const partialSimulation = !hasItems || !hasCards || !hasMonsters || hasRequiredDomainTruncation;

  return {
    partialSimulation,
    hasItems,
    hasCards,
    hasMonsters,
    hasSkills,
    hasGemRanges,
    hasRequiredDomainTruncation,
    missingDomains,
    truncatedFiles,
    counts,
    skippedCounts,
    warnings,
  };
}

function normalizeCatalogBundle(rawBundle, fileReportOpt, thresholdsOpt) {
  const src = isPlainObject(rawBundle) ? rawBundle : {};
  const d = isPlainObject(src.domains) ? src.domains : src;

  const pickEntriesOrRaw = (val) => {
    if (isPlainObject(val) && Array.isArray(val.entries)) return val.entries;
    return val;
  };

  const monsters = validateMonsterCatalog(pickEntriesOrRaw(d.monsters || d.dummies || d.Ol || d.ol));
  const items = validateItemCatalog(pickEntriesOrRaw(d.items || d.itemCatalog));
  const cards = validateCardCatalog(pickEntriesOrRaw(d.cards || d.cardCatalog));
  const skills = validateSkillCatalog(pickEntriesOrRaw(d.skills || d.skillCatalog));
  const gemRanges = validateGemRangesCatalog(pickEntriesOrRaw(d.gemRanges || d.gems || d.gemCatalog));

  const fileReport = isPlainObject(fileReportOpt)
    ? fileReportOpt
    : (isPlainObject(src.report) ? src.report : {});

  const domains = { monsters, items, cards, skills, gemRanges };
  const status = evaluateCatalogCompleteness(domains, fileReport, thresholdsOpt);

  const report = {
    filesLoaded: Array.isArray(fileReport.filesLoaded) ? fileReport.filesLoaded.slice() : [],
    missingFiles: Array.isArray(fileReport.missingFiles) ? fileReport.missingFiles.slice() : [],
    truncatedFiles: status.truncatedFiles.slice(),
    counts: status.counts,
    skippedCounts: status.skippedCounts,
    warnings: status.warnings.slice(),
  };

  return {
    schemaVersion: 1,
    source: 'ref_local',
    normalizedAt: new Date().toISOString(),
    domains,
    report,
    status,
  };
}

module.exports = {
  CANONICAL_CARD_SLOTS,
  CANONICAL_EQUIP_SLOTS,
  REQUIRED_DOMAINS,
  ALL_DOMAINS,
  normalizeKey,
  normalizeCardSlotGroup,
  normalizeEquipSlot,
  validateMonsterCatalog,
  validateItemCatalog,
  validateCardCatalog,
  validateSkillCatalog,
  validateGemRangesCatalog,
  evaluateCatalogCompleteness,
  normalizeCatalogBundle,
};
