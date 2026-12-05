export const SCHEMA_VERSION = 1;
export const RARITY_TO_TIER = Object.freeze({
  Unknown: 0,
  Mundane: 0,
  Common: 1,
  Uncommon: 2,
  Rare: 3,
  'Very Rare': 4,
  Legendary: 5,
});
export const RARITIES = Object.keys(RARITY_TO_TIER);
export const REWARD_TYPES = Object.freeze({
  unclassified: 'Unclassified',
  permanent: 'Permanent magic item',
  consumable: 'Consumable magic item',
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const trim = (value) => typeof value === 'string' ? value.trim() : '';
const isSpecified = (value) => Boolean(value) && !/^(?:unknown|unspecified|none|n\/a|tbd|todo|[-–—]+)[.!]?$/i.test(value);
const isGenericForm = (value) => /^(?:\+\d+\s*)?(?:(?:magic )?(?:weapon|armor|ammunition|item)|wondrous item|wand|ring|scroll|potion|staff|rod)(?:\s*,?\s*\+\d+|\s*\(any[^)]*\))?$/i.test(value)
  || /^any\b/i.test(value);

export function parseItemId(value) {
  return typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
}

function rewardErrors(item) {
  const errors = [];
  if (!isSpecified(item.name) || isGenericForm(item.name) || /^spell scroll(?:\s*\((?:cantrip|level \d+)\))?$/i.test(item.name)) {
    errors.push('give the item a concrete name');
  }
  if (!isSpecified(item.concreteBaseForm) || isGenericForm(item.concreteBaseForm)) {
    errors.push('specify a concrete physical form');
  }
  if (!RARITY_TO_TIER[item.rarity]) errors.push('choose a magic item rarity');
  if (!isSpecified(item.category)) errors.push('specify a category');
  if (!isSpecified(item.rulesText) || /^(?:see|refer to)\b[^\r\n]*$/i.test(item.rulesText)) {
    errors.push('write usable rules text');
  }
  const legacyAttunement = trim(item.requirements ?? item.requirement).match(/^requires?\s+attunement\b(?:\s+by\s+(.+))?/i);
  if (typeof item.attunement?.required !== 'boolean' || (legacyAttunement && !item.attunement.required)) {
    errors.push('give an explicit attunement answer consistent with the item requirements');
  } else if (legacyAttunement?.[1] && !item.attunement.prerequisite) {
    errors.push('specify the attunement prerequisite');
  }
  return errors;
}

export function isEligibleReward(item) {
  return !item.archived && (item.rewardType === 'permanent' || item.rewardType === 'consumable')
    && rewardErrors(item).length === 0;
}

export function normalizeLootItem(raw, { allowMissingId = false } = {}) {
  if (!isObject(raw)) return { errors: ['must be an object'] };
  const errors = [];
  const id = parseItemId(raw.id);
  const name = trim(raw.name);
  const rarity = trim(raw.rarity);
  const category = trim(raw.category);
  const value = trim(raw.value) ? Number(raw.value) : raw.value;
  const rewardType = raw.rewardType === undefined ? 'unclassified' : raw.rewardType;

  if (!(allowMissingId && id === undefined) && (!Number.isSafeInteger(id) || id < 0)) {
    errors.push('id must be a non-negative safe integer');
  }
  if (!name) errors.push('name is required');
  if (!RARITIES.includes(rarity)) errors.push('invalid rarity');
  if (!category) errors.push('category is required');
  if (!Number.isFinite(value) || value < 0) errors.push('value must be a non-negative number');
  if (typeof rewardType !== 'string' || !Object.hasOwn(REWARD_TYPES, rewardType)) errors.push('invalid reward type');

  const item = {
    ...raw, name, rarity, category, value, rewardType, tier: RARITY_TO_TIER[rarity],
    concreteBaseForm: trim(raw.concreteBaseForm) || null,
    rulesText: trim(raw.rulesText) || null,
    attunement: null,
  };
  if (id !== undefined) item.id = id;
  for (const field of ['concreteBaseForm', 'rulesText', 'specialRevealConditions']) {
    if (raw[field] != null && typeof raw[field] !== 'string') errors.push(field + ' must be text');
  }
  if (trim(raw.specialRevealConditions)) item.specialRevealConditions = raw.specialRevealConditions.trim();
  else delete item.specialRevealConditions;

  if (raw.attunement != null) {
    const { required, prerequisite } = raw.attunement;
    if (!isObject(raw.attunement) || typeof required !== 'boolean') {
      errors.push('attunement.required must be true or false');
    } else if (prerequisite !== undefined && (!required || !isSpecified(trim(prerequisite)))) {
      errors.push('an attunement prerequisite must be meaningful text and requires attunement');
    } else {
      item.attunement = { required };
      if (prerequisite !== undefined) item.attunement.prerequisite = prerequisite.trim();
    }
  }
  if (raw.archived !== undefined && typeof raw.archived !== 'boolean') errors.push('archived must be true or false');
  if (raw.archived === true) item.archived = true;
  else delete item.archived;

  if (!errors.length && rewardType !== 'unclassified') errors.push(...rewardErrors(item));
  return errors.length ? { errors } : { item };
}

export function validateAndNormalizeLootTable(body) {
  if (!isObject(body) || !Array.isArray(body.items) || !body.items.length || body.items.length > 50000) {
    return { ok: false, errors: ['Expected a catalog with 1 to 50000 items'] };
  }
  if (body.schemaVersion !== undefined && body.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, errors: ['Unsupported catalog schemaVersion'] };
  }
  const errors = [];
  const items = [];
  const seenIds = new Set();
  for (const [index, raw] of body.items.entries()) {
    const result = normalizeLootItem(raw);
    if (result.errors) {
      errors.push('items[' + index + ']: ' + result.errors.join(', '));
    } else if (seenIds.has(result.item.id)) {
      errors.push('items[' + index + ']: duplicate id ' + result.item.id);
    } else {
      seenIds.add(result.item.id);
      items.push(result.item);
    }
    if (errors.length >= 50) break;
  }
  if (errors.length) return { ok: false, errors };

  const data = { items };
  if (isObject(body.meta)) data.meta = body.meta;
  if (isObject(body.by_tier)) data.by_tier = body.by_tier;
  return { ok: true, data };
}

export async function catalogVersions(items) {
  // Catalog order and JSON property order do not affect the revision.
  const ordered = [...items].sort((a, b) => a.id - b.id);
  const canonical = JSON.stringify(ordered, (_key, value) => {
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  const contentRevision = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { schemaVersion: SCHEMA_VERSION, contentRevision };
}
