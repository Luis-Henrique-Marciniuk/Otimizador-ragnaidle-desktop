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
  if (s === 'righthand' || s === 'right_hand' || s === 'both_hand' || s === 'weapon' || s === 'mainhand' || s === 'arma') return 'rightHand';
  if (s === 'lefthand' || s === 'left_hand' || s === 'shield' || s === 'offhand' || s === 'escudo') return 'leftHand';
  if (s === 'garment' || s === 'robe' || s === 'cloak' || s === 'manteau' || s === 'capa') return 'garment';
  if (s === 'shoes' || s === 'footgear' || s === 'boots' || s === 'botas') return 'shoes';
  if (s === 'head' || s === 'headtop' || s === 'head_top' || s === 'costume_head_top' || s === 'headmid' || s === 'head_mid' || s === 'headlow' || s === 'head_low' || s === 'headgear' || s === 'helm' || s === 'topo') return 'headTop';
  if (s === 'acc' || s === 'acc1' || s === 'acc2' || s === 'accessory' || s === 'accessories' || s === 'both_accessory' || s === 'right_accessory' || s === 'left_accessory' || s === 'acessorio') return 'acc';
  return '';
}

function normalizeEquipSlot(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  if (s === 'righthand' || s === 'right_hand' || s === 'both_hand' || s === 'weapon' || s === 'mainhand' || s === 'arma') return 'rightHand';
  if (s === 'lefthand' || s === 'left_hand' || s === 'shield' || s === 'offhand' || s === 'escudo') return 'leftHand';
  if (s === 'armor' || s === 'armour' || s === 'body' || s === 'armadura') return 'armor';
  if (s === 'garment' || s === 'robe' || s === 'cloak' || s === 'manteau' || s === 'capa') return 'garment';
  if (s === 'shoes' || s === 'footgear' || s === 'boots' || s === 'botas') return 'shoes';
  if (s === 'headtop' || s === 'head_top' || s === 'costume_head_top' || s === 'head' || s === 'headgear' || s === 'helm' || s === 'topo') return 'headTop';
  if (s === 'headmid' || s === 'head_mid' || s === 'mid' || s === 'meio') return 'headMid';
  if (s === 'headlow' || s === 'head_low' || s === 'low' || s === 'baixo') return 'headLow';
  if (s === 'acc1' || s === 'accessory1' || s === 'ring1' || s === 'both_accessory' || s === 'right_accessory') return 'acc1';
  if (s === 'acc2' || s === 'accessory2' || s === 'ring2' || s === 'left_accessory') return 'acc2';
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
      drops: Array.isArray(e.drops)
        ? e.drops.map((d) => (typeof d === 'string' ? d.trim() : (d && d.item ? String(d.item).trim() : ''))).filter(Boolean).slice(0, 8)
        : [],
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
    const rawSlot = e.slot || e.equipSlot || e.loc || e.slotType || e.wearSlot || e.part || e.position || '';
    const slot = normalizeEquipSlot(rawSlot);
    const kind = /(card|carta)/.test(rawKind)
      ? 'card'
      : (/(gem|gema|rune|runa|jewel|orb)/.test(rawKind)
        ? 'gem'
        : (/(material|mat|consum|potion|etc|misc|healing|usable|delayconsume|ammo|cash|petarmor)/.test(rawKind) ? 'material' : 'equip'));

    const stats = sanitizeStatsMap(e.stats || e.affixes || e.bonuses);
    const topNumericKeys = ['atk', 'matk', 'def', 'mdef'];
    for (let ti = 0; ti < topNumericKeys.length; ti++) {
      const tk = topNumericKeys[ti];
      const nv = Number(e[tk]);
      if (stats[tk] === undefined && Number.isFinite(nv) && nv > 0) stats[tk] = nv;
    }

    const rec = {
      id,
      aegis: String(e.aegis || id).trim(),
      name: String(e.name || e.aegis || id).trim(),
      kind,
      slot,
      loc: e.loc ? String(e.loc).trim() : '',
      subType: e.subType ? String(e.subType).trim() : (e.sub ? String(e.sub).trim() : ''),
      rarity: e.rarity ? String(e.rarity).trim().toLowerCase() : '',
      reqLv: Math.max(0, Math.round(toFiniteNumber(e.reqLv, 0))),
      refineable: e.refineable !== false,
      maxCards: Math.max(0, Math.round(toFiniteNumber(e.maxCards !== undefined ? e.maxCards : e.slots, 0))),
      maxGems: Math.max(0, Math.round(toFiniteNumber(e.maxGems !== undefined ? e.maxGems : e.gemSlots, 0))),
      stats,
    };
    if (e.onlyClass) rec.onlyClass = String(e.onlyClass).trim();
    if (e.onlyLine) rec.onlyLine = String(e.onlyLine).trim();
    if (e.isCurated === true) rec.isCurated = true;
    if (e.nameEn) rec.nameEn = String(e.nameEn).trim();
    if (isPlainObject(e.effects)) {
      const fx = sanitizeStatsMap(e.effects);
      if (Object.keys(fx).length > 0) rec.effects = fx;
    }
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
    const rawSlot = e.slotGroup || e.slot || e.equipSlot || e.loc || e.targetSlot || e.compoundOn || e.location || '';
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
    // Skip map objects accidentally matched as skills (e.g., gamedata::M has biome + mobs[])
    if (e.biome !== undefined && Array.isArray(e.mobs) && e.skill_id === undefined && e.max_lv === undefined && e.cooldown_s === undefined) {
      skippedCount++;
      pushWarning(warnings, `skill_entry_is_map_object:${list[i].key}`);
      continue;
    }
    const id = String(e.skill_id || e.id || e.aegis || e._key || '').trim();
    if (!id) {
      skippedCount++;
      pushWarning(warnings, `skill_entry_missing_id:${list[i].key}`);
      continue;
    }
    const roleRaw = String(e.roleHint || e.role || '').trim().toLowerCase();
    const roleHint = (roleRaw === 'dps' || roleRaw === 'tank' || roleRaw === 'support') ? roleRaw : '';
    const dmgRaw = String(e.damageType || e.dmg_type || e.elementType || '').trim().toLowerCase();
    const damageType = (dmgRaw === 'magic' || dmgRaw === 'magical' || dmgRaw === 'matk') ? 'magic' : 'physical';
    const maxLevel = Math.max(1, Math.round(toFiniteNumber(e.maxLevel !== undefined ? e.maxLevel : e.max_lv, 10)));
    const baseModPct = toFiniteNumber(e.base_mod_pct, null);
    const perLevelPct = toFiniteNumber(e.per_level_pct, 0);
    const computedMul = baseModPct !== null
      ? Math.max(0, (baseModPct + perLevelPct * Math.max(0, maxLevel - 1)) / 100)
      : Math.max(0, toFiniteNumber(e.multiplier, 1));

    const rawSlot = String(e.slot || '').trim().toUpperCase();
    const slot = (rawSlot === 'CORE' || rawSlot === 'ENGINE' || rawSlot === 'SPICE') ? rawSlot : '';
    const scope = String(e.scope || '').trim().toLowerCase();
    const class3 = String(e.class3 || '').trim().toUpperCase();
    const classT = String(e.classT || '').trim().toUpperCase();
    const class2 = String(e.class2 || '').trim().toUpperCase();
    const tier = e.tier !== undefined && e.tier !== null ? String(e.tier).trim().toUpperCase() : '';
    const duration = Math.max(0, toFiniteNumber(e.duration_s, 0));
    const costPerLv = Array.isArray(e.cost_per_lv)
      ? e.cost_per_lv.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n >= 0)
      : [];
    const effects = [];
    if (Array.isArray(e.effects)) {
      for (let ei = 0; ei < e.effects.length; ei++) {
        const ef = e.effects[ei];
        if (!isPlainObject(ef) || !ef.stat) continue;
        const perLv = Number(ef.per_lv !== undefined ? ef.per_lv : ef.perLv);
        if (!Number.isFinite(perLv) || perLv === 0) continue;
        effects.push({ stat: String(ef.stat).trim().toLowerCase(), perLv });
      }
    }

    const rec = {
      id,
      name: String(e.name || id).trim(),
      classId: String(e.classId || e.base_class || e.job || '').trim().toLowerCase(),
      branch: e.branch ? String(e.branch).trim() : '',
      roleHint,
      damageType,
      element: e.element ? String(e.element).trim().toLowerCase() : '',
      archetype: e.archetype ? String(e.archetype).trim().toLowerCase() : '',
      scalingStat: e.scaling_stat ? String(e.scaling_stat).trim().toLowerCase() : '',
      hits: Math.max(1, Math.round(toFiniteNumber(e.hits, 1))),
      maxLevel,
      multiplier: Number(computedMul.toFixed(4)),
      cooldown: Math.max(0, toFiniteNumber(e.cooldown !== undefined ? e.cooldown : e.cooldown_s, 0)),
      spCost: Math.max(0, toFiniteNumber(e.sp_cost, 0)),
      isPartyBuff: e.isPartyBuff === true || e.partyBuff === true || scope === 'party',
      isHeal: e.isHeal === true || e.heal === true,
    };
    if (slot) rec.slot = slot;
    if (class3) rec.class3 = class3;
    if (classT) rec.classT = classT;
    if (class2) rec.class2 = class2;
    if (tier) rec.tier = tier;
    if (scope) rec.scope = scope;
    if (duration > 0) rec.duration = duration;
    if (costPerLv.length > 0) rec.costPerLv = costPerLv;
    if (effects.length > 0) rec.effects = effects;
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
    const stat = String(e.stat || e.key || e.s || e.id || e._key || '').trim().toLowerCase();
    const id = String(e.id || e._key || stat).trim();
    let minVal = Number(e.min !== undefined ? e.min : 0);
    let maxVal = Number(e.max);
    let byRarity = null;
    // Support official RagnaIdle gamedata::ge (`faixa: [min, max]`, `{ min, max }`, or `{ rare: [1,3], epic: [2,5], legendary: [4,8], mythic: [6,12] }`) and gemasFaixas::Q (`normal: [min, max]`)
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
          const rarityMap = {};
          const fKeys = Object.keys(faixa);
          for (let fi = 0; fi < fKeys.length; fi++) {
            const fk = fKeys[fi];
            const pair = faixa[fk];
            if (Array.isArray(pair) && pair.length >= 2) {
              const p0 = Number(pair[0]);
              const p1 = Number(pair[1]);
              if (Number.isFinite(p0) && Number.isFinite(p1) && p0 <= p1) {
                rarityMap[String(fk).toLowerCase()] = [p0, p1];
                if (p0 < lo) lo = p0;
                if (p1 > hi) hi = p1;
              }
            }
          }
          if (Object.keys(rarityMap).length > 0 && Number.isFinite(lo) && Number.isFinite(hi)) {
            minVal = lo;
            maxVal = hi;
            byRarity = rarityMap;
          }
        }
      }
    }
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
      unit: String(e.unit || e.un || 'flat').trim().toLowerCase(),
    };
    if (byRarity) rec.byRarity = byRarity;
    if (Array.isArray(e.tipos)) rec.tipos = e.tipos.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    if (e.grupo) rec.grupo = String(e.grupo).trim().toLowerCase();
    if (e.motor) rec.motor = String(e.motor).trim().toLowerCase();
    if (e.nome) rec.nome = String(e.nome).trim();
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

  const rawItemsInput = pickEntriesOrRaw(d.items || d.itemCatalog);
  const monsters = validateMonsterCatalog(pickEntriesOrRaw(d.monsters || d.dummies || d.Ol || d.ol));
  const items = validateItemCatalog(rawItemsInput);
  let cardsSource = pickEntriesOrRaw(d.cards || d.cardCatalog);
  if ((!cardsSource || typeof cardsSource !== 'object') && rawItemsInput && typeof rawItemsInput === 'object') {
    const itemList = toEntryList(rawItemsInput);
    const extractedCards = [];
    for (let i = 0; i < itemList.length; i++) {
      const it = itemList[i].item;
      if (!isPlainObject(it)) continue;
      const t = String(it.type || it.kind || '').trim().toLowerCase();
      if (t === 'card' || t === 'carta') extractedCards.push(it);
    }
    if (extractedCards.length > 0) cardsSource = extractedCards;
  }
  const cards = validateCardCatalog(cardsSource);
  const skills = validateSkillCatalog(pickEntriesOrRaw(d.skills || d.skillCatalog));
  const gemRanges = validateGemRangesCatalog(pickEntriesOrRaw(d.gemRanges || d.gems || d.gemCatalog));

  // Optional official equip-rules.json overlay (onlyClass / onlyLine / effects / refineFx / 28 ascensionNodes)
  const equipRules = isPlainObject(d.equipRules) ? d.equipRules : null;
  let ascensionNodes = [];
  if (equipRules) {
    const sp = isPlainObject(equipRules.specialItems) ? equipRules.specialItems : null;
    const spItems = sp && isPlainObject(sp.items) ? sp.items : null;
    const spEffects = sp && isPlainObject(sp.effects) ? sp.effects : {};
    const spEffectsNin = sp && isPlainObject(sp.effectsNin) ? sp.effectsNin : {};
    const spRefineFx = sp && isPlainObject(sp.refineFx) ? sp.refineFx : {};
    const spRefineFxNin = sp && isPlainObject(sp.refineFxNin) ? sp.refineFxNin : {};
    if (spItems) {
      const spKeys = Object.keys(spItems);
      for (let i = 0; i < spKeys.length; i++) {
        const aegis = spKeys[i];
        const ov = spItems[aegis];
        if (!isPlainObject(ov)) continue;
        const low = aegis.trim().toLowerCase();
        const existing = items.byId[low] || items.byId[normalizeKey(aegis)];
        const fxRaw = isPlainObject(spEffects[aegis])
          ? spEffects[aegis]
          : (isPlainObject(spEffectsNin[aegis]) ? spEffectsNin[aegis] : null);
        const fxClean = fxRaw ? flattenEffectObj(fxRaw) : null;
        const rfxRaw = Array.isArray(spRefineFx[aegis])
          ? spRefineFx[aegis]
          : (Array.isArray(spRefineFxNin[aegis]) ? spRefineFxNin[aegis] : null);
        const rfxClean = rfxRaw ? extractRefineFxMilestones(rfxRaw) : null;
        if (existing) {
          existing.isCurated = true;
          if (ov.name) {
            const ptName = String(ov.name).trim();
            if (existing.name && existing.name !== ptName && !existing.nameEn) existing.nameEn = existing.name;
            existing.name = ptName;
          }
          if (ov.onlyClass) existing.onlyClass = String(ov.onlyClass).trim();
          if (ov.onlyLine) existing.onlyLine = String(ov.onlyLine).trim();
          if (ov.sub && !existing.subType) existing.subType = String(ov.sub).trim();
          if (numOk(ov.reqLv) && ov.reqLv > existing.reqLv) existing.reqLv = Math.round(ov.reqLv);
          if (ov.rarity) existing.rarity = String(ov.rarity).trim().toLowerCase();
          if (numOk(ov.atk) && ov.atk > 0) existing.stats.atk = ov.atk;
          if (numOk(ov.matk) && ov.matk > 0) existing.stats.matk = ov.matk;
          if (fxClean && Object.keys(fxClean).length > 0) existing.effects = fxClean;
          if (rfxClean) existing.refineFx = rfxClean;
        } else {
          const stats = {};
          if (numOk(ov.atk) && ov.atk > 0) stats.atk = ov.atk;
          if (numOk(ov.matk) && ov.matk > 0) stats.matk = ov.matk;
          if (numOk(ov.def) && ov.def > 0) stats.def = ov.def;
          const added = {
            id: aegis,
            aegis,
            name: String(ov.name || aegis).trim(),
            kind: 'equip',
            slot: normalizeEquipSlot(ov.slot || ov.loc || (ov.sub ? 'rightHand' : '')),
            loc: ov.loc ? String(ov.loc).trim() : '',
            subType: ov.sub ? String(ov.sub).trim() : '',
            rarity: ov.rarity ? String(ov.rarity).trim().toLowerCase() : '',
            reqLv: Math.max(0, Math.round(toFiniteNumber(ov.reqLv, 0))),
            refineable: true,
            maxCards: Math.max(0, Math.round(toFiniteNumber(ov.slots, 0))),
            maxGems: 0,
            isCurated: true,
            stats,
          };
          if (ov.onlyClass) added.onlyClass = String(ov.onlyClass).trim();
          if (ov.onlyLine) added.onlyLine = String(ov.onlyLine).trim();
          if (fxClean && Object.keys(fxClean).length > 0) added.effects = fxClean;
          if (rfxClean) added.refineFx = rfxClean;
          items.entries.push(added);
          items.validCount = items.entries.length;
          addLookupAliases(items.byId, added, [added.id, added.aegis, added.name]);
        }
      }
    }
    if (Array.isArray(equipRules.ascensionNodes)) {
      ascensionNodes = equipRules.ascensionNodes
        .filter((n) => isPlainObject(n) && n.id)
        .map((n) => ({
          id: String(n.id).trim(),
          name: String(n.name || n.id).trim(),
          kind: String(n.kind || 'combat').trim(),
          ch: String(n.ch || '').trim(),
          per: toFiniteNumber(n.per, 0),
          max: Math.max(1, Math.round(toFiniteNumber(n.max, 10))),
          baseCost: Math.max(1, Math.round(toFiniteNumber(n.baseCost, 5))),
          step: Math.max(0, Math.round(toFiniteNumber(n.step, 1))),
        }));
    }
  }

  function numOk(v) { return typeof v === 'number' && Number.isFinite(v); }
  function flattenEffectObj(rawObj) {
    const out = sanitizeStatsMap(rawObj);
    if (isPlainObject(rawObj) && isPlainObject(rawObj.skillAtk)) {
      let sum = 0;
      const skKeys = Object.keys(rawObj.skillAtk);
      for (let i = 0; i < skKeys.length; i++) {
        const v = Number(rawObj.skillAtk[skKeys[i]]);
        if (Number.isFinite(v) && v > 0) sum += v;
      }
      if (sum > 0) out.skillatkpct = (out.skillatkpct || 0) + sum;
    }
    return out;
  }
  function extractRefineFxMilestones(arr) {
    const tiers = [5, 10, 15, 20];
    const out = {};
    let count = 0;
    for (let i = 0; i < tiers.length; i++) {
      const idx = tiers[i];
      if (!isPlainObject(arr[idx])) continue;
      const flat = flattenEffectObj(arr[idx]);
      if (Object.keys(flat).length > 0) {
        out[idx] = flat;
        count++;
      }
    }
    return count > 0 ? out : null;
  }

  // Optional official card-and-combat-rules.json overlay (petTables / cardEffects)
  const combatRules = { pets: {} };
  if (isPlainObject(d.combatRules) && isPlainObject(d.combatRules.pets)) {
    const pKeys = Object.keys(d.combatRules.pets);
    for (let i = 0; i < pKeys.length; i++) {
      const pk = pKeys[i];
      const pv = d.combatRules.pets[pk];
      if (!isPlainObject(pv)) continue;
      const buffs = sanitizeStatsMap(pv.buffs || pv);
      if (Object.keys(buffs).length > 0) {
        combatRules.pets[pk] = { name: String(pv.name || pk).trim(), buffs };
      }
    }
  }
  if (isPlainObject(d.combatRulesRaw)) {
    const cr = d.combatRulesRaw;
    if (Array.isArray(cr.petTables)) {
      for (let ti = 0; ti < cr.petTables.length; ti++) {
        const tbl = cr.petTables[ti];
        const petData = tbl && isPlainObject(tbl.data) ? tbl.data : null;
        if (!petData) continue;
        const pKeys = Object.keys(petData);
        for (let pi = 0; pi < pKeys.length; pi++) {
          const pk = pKeys[pi];
          const pv = petData[pk];
          if (!isPlainObject(pv)) continue;
          const buffs = sanitizeStatsMap(pv.buffs);
          if (Object.keys(buffs).length > 0) {
            combatRules.pets[pk] = { name: String(pv.name || pk).trim(), buffs };
          }
        }
      }
    }
    if (isPlainObject(cr.cardEffects)) {
      const ceKeys = Object.keys(cr.cardEffects);
      for (let ci = 0; ci < ceKeys.length; ci++) {
        const cId = ceKeys[ci];
        const rawEff = cr.cardEffects[cId];
        if (!isPlainObject(rawEff)) continue;
        const filtered = {};
        const ekList = Object.keys(rawEff);
        for (let ei = 0; ei < ekList.length; ei++) {
          const ek = ekList[ei];
          if (ek === 'identified') continue;
          const ev = Number(rawEff[ek]);
          if (Number.isFinite(ev) && ev !== 0) filtered[ek] = ev;
        }
        if (Object.keys(filtered).length === 0) continue;
        const cleanStats = sanitizeStatsMap(filtered);
        const low = cId.trim().toLowerCase();
        const cardHit = cards.byId[low] || cards.byId[normalizeKey(cId)];
        if (cardHit && isPlainObject(cardHit)) {
          cardHit.stats = Object.assign({}, isPlainObject(cardHit.stats) ? cardHit.stats : {}, cleanStats);
        }
      }
    }
  }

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

  const outBundle = {
    schemaVersion: 1,
    source: 'ref_local',
    normalizedAt: new Date().toISOString(),
    domains,
    report,
    status,
  };
  if (ascensionNodes.length > 0) outBundle.ascensionNodes = ascensionNodes;
  if (Object.keys(combatRules.pets).length > 0) outBundle.combatRules = combatRules;
  return outBundle;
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
