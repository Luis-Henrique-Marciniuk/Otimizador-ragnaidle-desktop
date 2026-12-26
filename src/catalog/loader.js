'use strict';

/**
 * Local-first Node catalog loader reading JSON files from ref/ (outside the release ZIP)
 * and emitting normalized catalog bundles + validation reports.
 * Zero obfuscation, zero dynamic code execution, zero network calls.
 */

const fs = require('fs');
const path = require('path');
const { ALL_DOMAINS, normalizeCatalogBundle } = require('./schema');

const DEFAULT_DOMAIN_FILES = Object.freeze({
  monsters: Object.freeze(['monsters.json', 'dummies.json', 'ol.json', 'monstros.json']),
  items: Object.freeze(['items.json', 'itens.json', 'equips.json']),
  cards: Object.freeze(['cards.json', 'cartas.json']),
  skills: Object.freeze(['skills.json', 'habilidades.json']),
  gemRanges: Object.freeze(['gem-ranges.json', 'gems.json', 'gemas.json', 'faixas-gema.json']),
});

const COMBINED_FILES = Object.freeze(['catalog.json', 'ref-catalog.json']);

function safeReadJsonFile(filePath) {
  let exists = false;
  try {
    exists = fs.existsSync(filePath);
  } catch (err) {
    return { ok: false, status: 'read_error', data: null, error: String(err && err.message ? err.message : err), bytes: 0 };
  }
  if (!exists) {
    return { ok: false, status: 'missing', data: null, error: 'file_not_found', bytes: 0 };
  }

  let raw = '';
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return { ok: false, status: 'read_error', data: null, error: String(err && err.message ? err.message : err), bytes: 0 };
  }

  const bytes = Buffer.byteLength(raw, 'utf8');
  const cleaned = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
  if (!cleaned.trim()) {
    return { ok: false, status: 'empty_file', data: null, error: 'empty_json_file', bytes };
  }

  try {
    const parsed = JSON.parse(cleaned);
    return { ok: true, status: 'ok', data: parsed, error: '', bytes };
  } catch (err) {
    return {
      ok: false,
      status: 'truncated_json',
      data: null,
      error: String(err && err.message ? err.message : err),
      bytes,
    };
  }
}

function buildCompactSerializableBundle(bundle) {
  const srcDomains = bundle && bundle.domains && typeof bundle.domains === 'object' ? bundle.domains : {};
  const compactDomains = {};
  for (const k of Object.keys(srcDomains)) {
    const dom = srcDomains[k];
    if (!dom || typeof dom !== 'object') {
      compactDomains[k] = dom;
      continue;
    }
    compactDomains[k] = {
      validCount: dom.validCount,
      skippedCount: dom.skippedCount,
      warnings: Array.isArray(dom.warnings) ? dom.warnings.slice(0, 20) : [],
      entries: Array.isArray(dom.entries) ? dom.entries : [],
    };
  }
  const outCompact = {
    schemaVersion: bundle.schemaVersion,
    source: bundle.source,
    normalizedAt: bundle.normalizedAt,
    domains: compactDomains,
    report: bundle.report,
    status: bundle.status,
  };
  if (Array.isArray(bundle.ascensionNodes) && bundle.ascensionNodes.length > 0) {
    outCompact.ascensionNodes = bundle.ascensionNodes;
  }
  if (bundle.combatRules && typeof bundle.combatRules === 'object') {
    outCompact.combatRules = bundle.combatRules;
  }
  return outCompact;
}

function writeJsonAtomic(outPath, payload) {
  const dir = path.dirname(outPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${outPath}.tmp`;
  const serializable = buildCompactSerializableBundle(payload);
  fs.writeFileSync(tmpPath, JSON.stringify(serializable) + '\n', 'utf8');
  fs.renameSync(tmpPath, outPath);
}

function loadCatalogFromRef(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const refDir = path.resolve(opts.refDir || path.resolve(__dirname, '..', '..', 'ref'));
  const writeOutput = opts.writeOutput === true || Boolean(opts.outFile);
  const outFile = opts.outFile ? path.resolve(opts.outFile) : path.join(__dirname, 'normalized-catalog.json');

  const filesLoaded = [];
  const missingFiles = [];
  const truncatedFiles = [];
  const rawDomains = {
    monsters: null,
    items: null,
    cards: null,
    skills: null,
    gemRanges: null,
  };

  let refExists = false;
  try {
    refExists = fs.existsSync(refDir) && fs.statSync(refDir).isDirectory();
  } catch (_) {
    refExists = false;
  }

  if (!refExists) {
    for (let i = 0; i < ALL_DOMAINS.length; i++) {
      const domain = ALL_DOMAINS[i];
      missingFiles.push({ domain, file: DEFAULT_DOMAIN_FILES[domain][0], status: 'missing_dir' });
    }
    const emptyBundle = normalizeCatalogBundle(rawDomains, {
      filesLoaded,
      missingFiles,
      truncatedFiles,
    }, opts.thresholds);
    emptyBundle.report.refDir = refDir;
    emptyBundle.report.refDirExists = false;
    if (writeOutput) writeJsonAtomic(outFile, emptyBundle);
    return emptyBundle;
  }

  // Optional combined bundle file (does not overwrite dedicated domain files loaded later).
  for (let i = 0; i < COMBINED_FILES.length; i++) {
    const fileName = COMBINED_FILES[i];
    const fullPath = path.join(refDir, fileName);
    const res = safeReadJsonFile(fullPath);
    if (res.status === 'missing') continue;
    if (res.ok && res.data && typeof res.data === 'object') {
      filesLoaded.push({ domain: 'combined', file: fileName, bytes: res.bytes });
      const src = res.data.domains && typeof res.data.domains === 'object' ? res.data.domains : res.data;
      if (rawDomains.monsters === null && (src.monsters || src.dummies || src.Ol || src.ol)) {
        rawDomains.monsters = src.monsters || src.dummies || src.Ol || src.ol;
      }
      if (rawDomains.items === null && (src.items || src.itemCatalog)) {
        rawDomains.items = src.items || src.itemCatalog;
      }
      if (rawDomains.cards === null && (src.cards || src.cardCatalog)) {
        rawDomains.cards = src.cards || src.cardCatalog;
      }
      if (rawDomains.skills === null && (src.skills || src.skillCatalog)) {
        rawDomains.skills = src.skills || src.skillCatalog;
      }
      if (rawDomains.gemRanges === null && (src.gemRanges || src.gems || src.gemCatalog)) {
        rawDomains.gemRanges = src.gemRanges || src.gems || src.gemCatalog;
      }
      break;
    }
    truncatedFiles.push({
      domain: 'combined',
      file: fileName,
      status: res.status,
      error: res.error,
      bytes: res.bytes,
    });
  }

  // Dedicated per-domain JSON files.
  for (let i = 0; i < ALL_DOMAINS.length; i++) {
    const domain = ALL_DOMAINS[i];
    const candidates = DEFAULT_DOMAIN_FILES[domain];
    let foundAnyFile = false;
    for (let j = 0; j < candidates.length; j++) {
      const fileName = candidates[j];
      const fullPath = path.join(refDir, fileName);
      const res = safeReadJsonFile(fullPath);
      if (res.status === 'missing') continue;
      foundAnyFile = true;
      if (res.ok) {
        rawDomains[domain] = res.data;
        filesLoaded.push({ domain, file: fileName, bytes: res.bytes });
        break;
      }
      truncatedFiles.push({
        domain,
        file: fileName,
        status: res.status,
        error: res.error,
        bytes: res.bytes,
      });
    }
    if (!foundAnyFile && rawDomains[domain] === null) {
      missingFiles.push({ domain, file: candidates[0], status: 'missing' });
    }
  }

  // Optional official equip-rules.json overlay (onlyClass/onlyLine/effects/ascensionNodes)
  const equipRulesRes = safeReadJsonFile(path.join(refDir, 'equip-rules.json'));
  if (equipRulesRes.status !== 'missing') {
    if (equipRulesRes.ok && equipRulesRes.data && typeof equipRulesRes.data === 'object') {
      rawDomains.equipRules = equipRulesRes.data;
      filesLoaded.push({ domain: 'equipRules', file: 'equip-rules.json', bytes: equipRulesRes.bytes });
    } else {
      truncatedFiles.push({
        domain: 'equipRules',
        file: 'equip-rules.json',
        status: equipRulesRes.status,
        error: equipRulesRes.error,
        bytes: equipRulesRes.bytes,
      });
    }
  }

  // Optional official card-and-combat-rules.json overlay (petTables / cardEffects)
  const combatRulesRes = safeReadJsonFile(path.join(refDir, 'card-and-combat-rules.json'));
  if (combatRulesRes.status !== 'missing') {
    if (combatRulesRes.ok && combatRulesRes.data && typeof combatRulesRes.data === 'object') {
      rawDomains.combatRulesRaw = combatRulesRes.data;
      filesLoaded.push({ domain: 'combatRules', file: 'card-and-combat-rules.json', bytes: combatRulesRes.bytes });
    } else {
      truncatedFiles.push({
        domain: 'combatRules',
        file: 'card-and-combat-rules.json',
        status: combatRulesRes.status,
        error: combatRulesRes.error,
        bytes: combatRulesRes.bytes,
      });
    }
  }

  const bundle = normalizeCatalogBundle(rawDomains, {
    filesLoaded,
    missingFiles,
    truncatedFiles,
  }, opts.thresholds);
  bundle.report.refDir = refDir;
  bundle.report.refDirExists = true;

  if (writeOutput) {
    writeJsonAtomic(outFile, bundle);
    bundle.report.outFile = outFile;
  }

  return bundle;
}

function parseCliArgs(argv) {
  const out = { refDir: null, outFile: path.join(__dirname, 'normalized-catalog.json') };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ref' && argv[i + 1]) {
      out.refDir = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      out.outFile = argv[++i];
    }
  }
  return out;
}

if (require.main === module) {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = loadCatalogFromRef({
    refDir: cli.refDir || undefined,
    outFile: cli.outFile,
    writeOutput: true,
  });
  process.stdout.write(JSON.stringify({
    partialSimulation: result.status.partialSimulation,
    counts: result.status.counts,
    skippedCounts: result.status.skippedCounts,
    missingDomains: result.status.missingDomains,
    truncatedFiles: result.report.truncatedFiles,
    filesLoaded: result.report.filesLoaded,
    outFile: result.report.outFile || cli.outFile,
  }, null, 2) + '\n');
}

module.exports = {
  DEFAULT_DOMAIN_FILES,
  COMBINED_FILES,
  safeReadJsonFile,
  loadCatalogFromRef,
};
