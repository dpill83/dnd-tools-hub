/**
 * Apply reviewed LootForge reward drafts in one If-Match PUT.
 * Dry run unless --apply is present. IDs 3035 and 3064 stay unclassified.
 *
 * Usage: node scripts/apply-lootforge-reward-drafts.mjs <reward-drafts.csv>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogContinuityErrors, isEligibleReward, nameKey, normalizeLootItem, SCHEMA_VERSION,
  validateAndNormalizeLootTable,
} from '../tools/loot-box-tests/assets/js/loot-catalog.mjs';

const LIVE_ENDPOINT = 'https://dnd-tools-hub.pages.dev/api/loot-table';
const STAYS_UNCLASSIFIED = new Set([3035, 3064]);
const EXPECTED_ELIGIBLE_REVISION = 'a924d10c15a88db61d0f9aecf96b7a790e694152e795ef9ae43d2d050c2e7e7e';

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (char !== '\r') field += char;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((cells) => cells.some((cell) => cell !== ''));
  return body.map((cells) => Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ''])));
}

function draftFields(draft) {
  return {
    rewardType: draft.rewardType,
    rulesText: draft.rulesText ?? draft['draft rulesText'],
    concreteBaseForm: draft.concreteBaseForm ?? draft['draft concreteBaseForm'],
    attunement: draft.attunement ?? JSON.parse(draft['draft attunement']),
  };
}

/** Merge reviewed drafts onto a catalog. Does not add, remove, or rename items. */
export function planRewardDraftApply(catalog, drafts) {
  const problems = [];
  const changes = [];
  const byId = new Map(catalog.items.map((item) => [Number(item.id), item]));
  for (const draft of drafts) {
    const id = Number(draft.id);
    if (STAYS_UNCLASSIFIED.has(id)) {
      problems.push('ID ' + id + ' stays unclassified and is not in this batch');
      continue;
    }
    const current = byId.get(id);
    if (!current) {
      problems.push('ID ' + id + ' is not in the catalog');
      continue;
    }
    if (nameKey(current.name) !== nameKey(draft.name)) {
      problems.push('ID ' + id + ' is "' + current.name + '", not "' + draft.name + '"');
      continue;
    }
    if (current.archived) {
      problems.push('ID ' + id + ' is archived');
      continue;
    }
    if (current.rewardType && current.rewardType !== 'unclassified') {
      problems.push('ID ' + id + ' is already ' + current.rewardType);
      continue;
    }
    const fields = draftFields(draft);
    const normalized = normalizeLootItem({ ...current, ...fields });
    if (!normalized.item) {
      problems.push('ID ' + id + ': ' + normalized.errors.join('; '));
      continue;
    }
    byId.set(id, normalized.item);
    changes.push({ id, name: current.name, rewardType: fields.rewardType });
  }
  const items = catalog.items.map((item) => byId.get(Number(item.id)));
  const continuity = catalogContinuityErrors(catalog.items, items, catalog.meta?.nextId);
  const validated = validateAndNormalizeLootTable({
    items,
    ...(catalog.meta ? { meta: catalog.meta } : {}),
    ...(catalog.by_tier ? { by_tier: catalog.by_tier } : {}),
  });
  if (continuity.length) problems.push(...continuity);
  if (!validated.ok) problems.push(...validated.errors);
  const eligibleBefore = catalog.items.filter(isEligibleReward).length;
  const eligibleAfter = validated.ok ? validated.data.items.filter(isEligibleReward).length : null;
  return {
    ok: problems.length === 0,
    problems,
    changes,
    body: validated.ok ? validated.data : null,
    eligibleBefore,
    eligibleAfter,
  };
}

function summarize(plan) {
  const counts = { permanent: 0, consumable: 0 };
  for (const change of plan.changes) counts[change.rewardType] = (counts[change.rewardType] || 0) + 1;
  const lines = [
    'LootForge reward-draft apply',
    'Would update                ' + plan.changes.length,
    'Permanent                   ' + (counts.permanent || 0),
    'Consumable                  ' + (counts.consumable || 0),
    'Eligible before             ' + plan.eligibleBefore,
    'Eligible after              ' + plan.eligibleAfter,
    'Left unclassified           3035 Antimatter Rifle, +1; 3064 Dust of Sneezing and Choking',
  ];
  if (plan.problems.length) lines.push('Problems', ...plan.problems.map((problem) => '- ' + problem));
  return lines.join('\n');
}

async function main() {
  const csvArg = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  const apply = process.argv.includes('--apply');
  if (!csvArg) {
    console.error('Usage: node scripts/apply-lootforge-reward-drafts.mjs <reward-drafts.csv> [--apply]');
    process.exit(1);
  }
  const drafts = parseCsv(readFileSync(resolve(csvArg), 'utf8'));
  const response = await fetch(LIVE_ENDPOINT);
  if (!response.ok) throw new Error('Live GET failed: ' + response.status);
  const liveText = await response.text();
  const live = JSON.parse(liveText);
  const etag = response.headers.get('LootForge-ETag');
  if (live.schemaVersion !== SCHEMA_VERSION || !etag || !Array.isArray(live.items)) {
    throw new Error('The live catalog did not return a schema, items, and LootForge-ETag');
  }
  if (live.eligibleRevision !== EXPECTED_ELIGIBLE_REVISION) {
    throw new Error('Live eligibleRevision is ' + live.eligibleRevision + ', not the expected baseline. Nothing was written.');
  }
  const plan = planRewardDraftApply(live, drafts);
  console.log(summarize(plan));
  if (!plan.ok) process.exit(1);
  if (!apply) {
    console.log('Dry run only. Nothing was written. Re-run with --apply to save.');
    return;
  }
  const backupPath = resolve('tools/loot-box-tests/loot-catalog-backup-before-reward-drafts-2026-12-06.json');
  writeFileSync(backupPath, liveText);
  console.log('Backup ' + backupPath);
  const saved = await fetch(LIVE_ENDPOINT, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': etag },
    body: JSON.stringify(plan.body),
  });
  if (!saved.ok) throw new Error('Live PUT failed: ' + saved.status + ' ' + await saved.text());
  const receipt = await saved.json();
  const verified = await fetch(LIVE_ENDPOINT);
  if (!verified.ok) throw new Error('Verify GET failed: ' + verified.status);
  const after = await verified.json();
  const idList = (items) => items.map((item) => item.id).join(',');
  const sameIds = idList(live.items) === idList(after.items);
  const sameNextId = live.meta?.nextId === after.meta?.nextId;
  const sameByTier = JSON.stringify(live.by_tier) === JSON.stringify(after.by_tier);
  const counts = {};
  for (const item of after.eligibleItems) {
    const key = item.rewardType + ' / ' + item.rarity;
    counts[key] = (counts[key] || 0) + 1;
  }
  console.log('Saved.');
  console.log('eligibleRevision            ' + receipt.eligibleRevision);
  console.log('verified eligibleRevision   ' + after.eligibleRevision);
  console.log('eligible items              ' + after.eligibleItems.length);
  for (const key of Object.keys(counts).sort()) console.log('  ' + key.padEnd(28) + counts[key]);
  console.log('IDs unchanged               ' + sameIds);
  console.log('meta.nextId                 ' + after.meta?.nextId + (sameNextId ? ' unchanged' : ' CHANGED from ' + live.meta?.nextId));
  console.log('by_tier untouched           ' + sameByTier);
  const left = [3035, 3064].map((id) => {
    const item = after.items.find((row) => row.id === id);
    return id + ' ' + (item ? item.rewardType : 'missing');
  });
  console.log('Still unclassified          ' + left.join('; '));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
