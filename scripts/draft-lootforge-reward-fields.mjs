/**
 * Draft reward fields for 40 high-confidence LootForge proposals.
 * Writes a CSV beside the proposals file. Does not save the catalog.
 *
 * Usage: node scripts/draft-lootforge-reward-fields.mjs <loot-export.json> <reward-proposals.csv>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPilotDrafts, DRAFT_COLUMNS, reviewDrafts } from './lootforge-reward-drafts.mjs';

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

function csvEscape(value) {
  return '"' + String(value ?? '').replace(/\r?\n/g, ' ').replace(/"/g, '""') + '"';
}

function toCsv(drafts) {
  const lines = [DRAFT_COLUMNS.map(csvEscape).join(',')];
  for (const draft of drafts) lines.push(DRAFT_COLUMNS.map((column) => csvEscape(draft[column])).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function report(drafts, review, csvPath) {
  const byType = { permanent: 0, consumable: 0 };
  let doubts = 0;
  for (const draft of drafts) {
    byType[draft.rewardType] += 1;
    if (draft.check) doubts += 1;
  }
  const lines = [
    'LootForge reward-field pilot',
    'Drafts                     ' + drafts.length,
    'Permanent                  ' + byType.permanent,
    'Consumable                 ' + byType.consumable,
    'Rows with a check note     ' + doubts,
    'Would pass a save          ' + review.pass + ' of ' + review.total,
  ];
  for (const failure of review.failures) {
    lines.push('Fail ' + failure.id + ' ' + failure.name + ': ' + failure.errors.join('; '));
  }
  lines.push('CSV', csvPath);
  return lines.join('\n') + '\n';
}

function main() {
  const [exportArg, proposalsArg] = process.argv.slice(2);
  if (!exportArg || !proposalsArg) {
    console.error('Usage: node scripts/draft-lootforge-reward-fields.mjs <loot-export.json> <reward-proposals.csv>');
    process.exit(1);
  }
  const exportPath = resolve(exportArg);
  const proposalsPath = resolve(proposalsArg);
  const doc = JSON.parse(readFileSync(exportPath, 'utf8'));
  const proposals = parseCsv(readFileSync(proposalsPath, 'utf8'));
  const drafts = buildPilotDrafts(proposals, doc.items);
  const review = reviewDrafts(doc.items, drafts);
  const csvPath = join(dirname(proposalsPath), basename(proposalsPath).replace(/-reward-proposals\.csv$/i, '') + '-reward-drafts.csv');
  const summaryPath = csvPath.replace(/\.csv$/i, '.summary.txt');
  if (resolve(csvPath) === exportPath || resolve(csvPath) === proposalsPath) throw new Error('Refusing to overwrite an input');
  const summary = report(drafts, review, basename(csvPath));
  writeFileSync(csvPath, toCsv(drafts));
  writeFileSync(summaryPath, summary);
  console.log(summary);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
