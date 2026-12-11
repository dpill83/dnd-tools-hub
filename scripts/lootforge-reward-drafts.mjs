/**
 * Draft the reward fields a LootForge save requires, for a small pilot set.
 * Rules text is copied from the item description. Nothing here writes the catalog.
 */
import { normalizeLootItem, splitAttunementRequirements } from '../tools/loot-box-tests/assets/js/loot-catalog.mjs';
import { draftConcreteBaseForm } from './lootforge-reward-forms.mjs';

const ATTUNEMENT_IN_TEXT = /(?<!\bnot\s)(?<!\bno\s)\brequires?\s+attunement\b(?:\s+by\s+(?:an?\s+)?([^)\r\n;]+))?/i;
const RULE_SENTENCE = /\b(you|your|bonus|damage|armor class|\bac\b|hit points?|saving throws?|advantage|disadvantage|actions?|resistance|immunity|spells?|hours?|minutes?|pounds?|attacks?|regains?|casts?|\d+d\d|\+\s*\d|feet|foot|-foot|conditions?|invisible|perception|stealth)\b/i;
const FLAVOR_SENTENCE = /\b(unguent|glimmers?|effervescent|rose-hued|thick and heavy|lined with|appears to be|resembles|crystal lenses|flows quickly|liquid glimmers|easy-to-miss bubble|looks empty but feels|agitating this potion|transparent liquid has floating)\b/i;
const OMIT_FROM_PILOT = new Set([3035, 3064]);
const FORM_OVERRIDE = new Map([[1477, 'A small glass vial']]);
const NOT_A_PERSON = new Set('giant giants healer healers druid druids wizard wizards witch witches dragon dragons devil devils hero heroes adventurer adventurers owl naga companion diviner herbalist seer orator performer vigilante charlatan locksmith bartender dwarf dwarven elf elven fowl shark sharks'.split(' '));
const PILOT_RARITY = new Set(['Common', 'Uncommon', 'Rare']);
const CONSUMABLE_QUOTA = [['potion', 10], ['dust', 3], ['scroll', 3], ['ammo', 4]];
const PERMANENT_QUOTA = [['ring', 5], ['worn', 5], ['weapon', 6], ['armor', 2], ['implement', 2]];

const asText = (value) => (typeof value === 'string' ? value : Array.isArray(value) ? value.filter((part) => typeof part === 'string').join('\n') : '');
const words = (value) => asText(value).match(/[\p{L}\p{N}]+/gu) || [];
const collapse = (value) => asText(value).replace(/\s+/g, ' ').trim();

export function suggestsUniqueOrSentient(name) {
  const text = String(name ?? '');
  if (/\b(sentient|intelligent)\b/i.test(text)) return true;
  if (/^the\s+/i.test(text) || /,\s+the\s+/i.test(text)) return true;
  for (const match of text.matchAll(/\b([\p{L}]+)['’]s(?![-–])/gu)) {
    if (!NOT_A_PERSON.has(match[1].toLowerCase())) return true;
  }
  return false;
}

function sentences(description) {
  return collapse(description).split(/(?<=[.!?])\s+/).filter(Boolean);
}

function isRuleSentence(sentence) {
  if (/\b(identify|reveals?|consumed|destroys?|causes?|no longer|ceases)\b/i.test(sentence)) return true;
  if (FLAVOR_SENTENCE.test(sentence) && !RULE_SENTENCE.test(sentence)) return false;
  return true;
}

/** Rule sentences copied verbatim. Flavor sentences are left out. */
export function extractRules(description) {
  return sentences(description).filter(isRuleSentence).join(' ');
}

function attunementMention(text) {
  const source = asText(text);
  if (/\b(does not require attunement|no attunement(?: required)?)\b/i.test(source)) {
    return { required: false };
  }
  const leading = splitAttunementRequirements(source).attunement;
  if (leading) return { required: leading.required, prerequisite: cleanPrerequisite(leading.prerequisite) };
  const match = source.match(ATTUNEMENT_IN_TEXT);
  if (!match) return null;
  return { required: true, prerequisite: cleanPrerequisite(match[1]) };
}

function cleanPrerequisite(value) {
  const text = asText(value).replace(/[.\s]+$/, '').trim();
  return text || undefined;
}

export function parseAttunement(item) {
  const fromDescription = attunementMention(item.description);
  const fromRequirements = attunementMention(item.requirements ?? item.requirement);
  const structured = typeof item.attunement?.required === 'boolean'
    ? { required: item.attunement.required, ...(item.attunement.prerequisite !== undefined
      ? { prerequisite: item.attunement.prerequisite } : {}) } : null;
  const notes = [];
  let chosen = fromDescription || fromRequirements || { required: false };
  if (fromDescription && fromRequirements && (fromDescription.required !== fromRequirements.required
    || (fromDescription.prerequisite || '') !== (fromRequirements.prerequisite || ''))) {
    notes.push('description and requirements disagree on attunement; draft follows the stored requirements');
    chosen = fromRequirements;
  } else if (!fromDescription && fromRequirements?.required) {
    notes.push('attunement is on the stored requirements, not in the description');
  }
  if (structured) {
    for (const [label, textual] of [['description', fromDescription], ['requirements', fromRequirements]]) {
      if (textual && (textual.required !== structured.required
        || (textual.prerequisite || '') !== (structured.prerequisite || ''))) {
        notes.push('structured attunement and ' + label + ' disagree; draft preserves structured attunement');
      }
    }
    chosen = structured;
  }
  if (/\brequires?\s+attunement\s+by\b/i.test(asText(item.description) + '\n' + asText(item.requirements ?? item.requirement)) && !chosen.prerequisite) {
    notes.push('an attunement prerequisite is mentioned but could not be parsed');
  }
  const attunement = { required: Boolean(chosen.required) };
  if (chosen.prerequisite) attunement.prerequisite = chosen.prerequisite;
  return { attunement, notes };
}

export function draftRewardFields(item, rewardType) {
  const rulesText = extractRules(item.description);
  const attunement = parseAttunement(item);
  const form = draftConcreteBaseForm(item);
  const notes = [...attunement.notes, ...form.notes];
  const forcedForm = FORM_OVERRIDE.get(item.id);
  if (forcedForm) {
    form.concreteBaseForm = forcedForm;
    const appearanceNote = 'description does not describe appearance; form is only the visible object';
    const index = notes.indexOf(appearanceNote);
    if (index !== -1) notes.splice(index, 1);
  }
  if (words(rulesText).length < 6) notes.push('description has no rule sentence long enough to save');
  if (rewardType === 'permanent' && /\bammunition\b/i.test(rulesText)) {
    notes.push('the rules describe ammunition, while the proposal says permanent');
  }
  if (/\btable below\b|\bas follows\b/i.test(asText(item.description))) notes.push('description refers to a table that is not in the text');
  const numbers = (rulesText.match(/\d+/g) || []).filter((number) => !collapse(item.description).includes(number));
  if (numbers.length) notes.push('rules text contains a number that is not in the description');
  return {
    rulesText,
    attunement: attunement.attunement,
    concreteBaseForm: form.concreteBaseForm,
    check: notes.join('; '),
    rewardType,
  };
}

function nameRejected(item) {
  const result = normalizeLootItem({
    ...item,
    rewardType: 'permanent',
    concreteBaseForm: 'Specific stitched sample',
    rulesText: 'You gain a stated benefit while the described condition applies to you.',
    attunement: { required: false },
    requirements: undefined,
    requirement: undefined,
  });
  return (result.errors || []).some((error) => /specific item a name/i.test(error));
}

function bucketFor(item, rewardType) {
  const name = item.name;
  if (rewardType === 'consumable') {
    if (/^(?:potion|oil|philter|philtre|elixir) of\b/i.test(name)) return 'potion';
    if (/^dust of\b/i.test(name)) return 'dust';
    if (/^scroll of protection\b/i.test(name) || /^spell scroll of\b/i.test(name)) return 'scroll';
    if (/^(?:arrows|crossbow bolts|sling bullets|firearm bullets),\s*\+\s*[1-3]\b/i.test(name)) return 'ammo';
    return null;
  }
  if (item.category === 'Ring' && /^ring of\b/i.test(name)) return 'ring';
  if (item.category === 'Armor' && /\+\s*[1-3]\b/.test(name)) return 'armor';
  if (item.category === 'Weapon' && /\+\s*[1-3]\b/.test(name) && !/\b(arrows?|bolts?|bullets?|needles?|ammunition)\b/i.test(name)) return 'weapon';
  if (/^(?:cloak|boots|gloves|gauntlets|amulet|helm|hat|headband|eyes|goggles|bag|belt|bracers|pearl|cape|circlet) of\b/i.test(name)) return 'worn';
  if (/^(?:wand|rod|staff) of\b/i.test(name) || /^immovable rod$/i.test(name)) return 'implement';
  return null;
}

function usableRules(item) {
  const rules = extractRules(item.description);
  return words(rules).length >= 6 && /\byou\b/i.test(rules);
}

function officialFirst(entry) {
  return /dungeon master|player['’]s handbook/i.test(asText(entry.item.author)) ? 0 : 1;
}

function takeQuota(entries, quotas) {
  const target = quotas.reduce((sum, [, count]) => sum + count, 0);
  const picked = [];
  const used = new Set();
  const ordered = (bucket) => entries
    .filter((entry) => entry.bucket === bucket && !used.has(entry.item.id))
    .sort((a, b) => officialFirst(a) - officialFirst(b) || a.item.id - b.item.id);
  for (const [bucket, count] of quotas) {
    for (const entry of ordered(bucket).slice(0, count)) {
      used.add(entry.item.id);
      picked.push(entry);
    }
  }
  for (const entry of entries.filter((row) => !used.has(row.item.id)).sort((a, b) => officialFirst(a) - officialFirst(b) || a.item.id - b.item.id)) {
    if (picked.length >= target) break;
    picked.push(entry);
  }
  return picked.slice(0, target);
}

export function selectPilotItems(proposals, items, { perType = 20 } = {}) {
  const byId = new Map(items.map((item) => [String(item.id), item]));
  const consumableQuota = scaleQuota(CONSUMABLE_QUOTA, perType);
  const permanentQuota = scaleQuota(PERMANENT_QUOTA, perType);
  const grouped = { consumable: [], permanent: [] };
  for (const row of proposals) {
    const rewardType = row['proposed rewardType'];
    if (rewardType !== 'permanent' && rewardType !== 'consumable') continue;
    if (row.confidence !== 'high' || row.flag) continue;
    if (!PILOT_RARITY.has(row.rarity)) continue;
    const item = byId.get(String(row.id));
    if (!item || item.archived === true || OMIT_FROM_PILOT.has(item.id)) continue;
    if (item.category === 'Armor' && !/\+\s*[1-3]\b/.test(item.name)) continue;
    if (suggestsUniqueOrSentient(item.name) || nameRejected(item) || !usableRules(item)) continue;
    const bucket = bucketFor(item, rewardType);
    if (!bucket) continue;
    grouped[rewardType].push({ item, rewardType, bucket });
  }
  return [...takeQuota(grouped.consumable, consumableQuota), ...takeQuota(grouped.permanent, permanentQuota)]
    .sort((a, b) => a.item.id - b.item.id);
}

function scaleQuota(quotas, perType) {
  const total = quotas.reduce((sum, [, count]) => sum + count, 0);
  if (perType === total) return quotas;
  let left = perType;
  return quotas.map(([bucket, count], index) => {
    const share = index === quotas.length - 1 ? left : Math.round(perType * count / total);
    const sized = Math.max(0, Math.min(left, share));
    left -= sized;
    return [bucket, sized];
  });
}

export function buildPilotDrafts(proposals, items, options) {
  return selectPilotItems(proposals, items, options)
    .map(({ item, rewardType }) => {
    const chosenType = rewardType;
    const draft = draftRewardFields(item, chosenType);
    return {
      id: item.id,
      name: item.name,
      rarity: item.rarity,
      rewardType: chosenType,
      'draft rulesText': draft.rulesText,
      'draft attunement': JSON.stringify(draft.attunement),
      'draft concreteBaseForm': draft.concreteBaseForm,
      check: draft.check,
      attunement: draft.attunement,
      rulesText: draft.rulesText,
      concreteBaseForm: draft.concreteBaseForm,
    };
  });
}

export function validateDraft(item, draft) {
  const result = normalizeLootItem({
    ...item,
    rewardType: draft.rewardType,
    rulesText: draft.rulesText ?? draft['draft rulesText'],
    concreteBaseForm: draft.concreteBaseForm ?? draft['draft concreteBaseForm'],
    attunement: draft.attunement ?? JSON.parse(draft['draft attunement']),
  });
  return { ok: Boolean(result.item), errors: result.errors || [] };
}

export function reviewDrafts(items, drafts) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const failures = [];
  let pass = 0;
  for (const draft of drafts) {
    const result = validateDraft(byId.get(draft.id), draft);
    if (result.ok) pass += 1;
    else failures.push({ id: draft.id, name: draft.name, errors: result.errors });
  }
  return { pass, fail: drafts.length - pass, total: drafts.length, failures };
}

export const DRAFT_COLUMNS = [
  'id', 'name', 'rarity', 'rewardType', 'draft rulesText', 'draft attunement', 'draft concreteBaseForm', 'check',
];
