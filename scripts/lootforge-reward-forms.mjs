/**
 * Physical forms for unidentified loot. Words taken from a description stay.
 * A fallback names only the object a player can see, not the effect.
 */
const EFFECT_STOP = new Set('the with from this that your into and for over'.split(' '));
const FORM_STOP = new Set('a an of with on one end the and'.split(' '));
const words = (value) => String(value ?? '').match(/[\p{L}\p{N}]+/gu) || [];

const APPEARANCE = [
  [/small container/i, 'A small container'],
  [/sticky, black unguent/i, 'Sticky black unguent'],
  [/rose-hued, effervescent liquid/i, 'Rose-hued liquid'],
  [/clear red liquid/i, 'Clear red liquid'],
  [/red liquid glimmers/i, 'Red liquid'],
  [/crystal lenses/i, 'Crystal lenses'],
  [/iron rod has a button/i, 'Iron rod with a button on one end'],
  [/ceramic jug/i, 'A ceramic jug'],
  [/resembles fine sand/i, 'Fine sand'],
  [/dark candle/i, 'A dark candle'],
  [/pair of hide boots/i, 'A pair of hide boots'],
  [/small packet/i, 'A small packet'],
  [/orange liquid/i, 'Orange liquid'],
  [/blue liquid/i, 'Blue liquid'],
  [/green liquid/i, 'Green liquid'],
  [/black liquid/i, 'Black liquid'],
  [/syrupy liquid/i, 'Syrupy liquid'],
  [/glittering liquid/i, 'Glittering liquid'],
  [/cloudy liquid/i, 'Cloudy liquid'],
  [/effervescent liquid/i, 'Effervescent liquid'],
];

function effectTokens(name) {
  const effect = String(name).split(/\s+of\s+/i)[1] || '';
  return effect.toLowerCase().replace(/[()+]/g, ' ').split(/\s+/).filter((word) => word.length > 3 && !EFFECT_STOP.has(word));
}

function leaksIdentity(form, item) {
  const text = form.toLowerCase();
  if (text.includes(String(item.name).toLowerCase())) return true;
  if (/\b(magic|magical|spells?|enchanted|arcane)\b/i.test(form) || /\+\s*[1-3]/.test(form)) return true;
  return effectTokens(item.name).some((token) => new RegExp('\\b' + token + '\\b', 'i').test(form));
}

function wordsFromSource(form, description) {
  const source = description.toLowerCase();
  return words(form).filter((word) => !FORM_STOP.has(word.toLowerCase())).every((word) => source.includes(word.toLowerCase()));
}

function appearanceForm(description) {
  for (const [pattern, form] of APPEARANCE) {
    if (pattern.test(description) && wordsFromSource(form, description)) return form;
  }
  return null;
}

function fallbackForm(item) {
  const name = item.name;
  const armor = armorForm(name);
  if (item.category === 'Armor' && armor) return armor;
  if (/\barrows?\b/i.test(name)) return 'A single arrow';
  if (/\bbolts?\b/i.test(name)) return 'A single crossbow bolt';
  if (/\bneedles?\b/i.test(name)) return 'A bundle of blowgun needles';
  if (/\bfirearm\b/i.test(name)) return 'A single round bullet';
  if (/\bbullets?\b/i.test(name)) return 'A single sling bullet';
  if (item.category === 'Weapon') {
    const type = name.split(',')[0].trim();
    if (type && !/^weapon$/i.test(type)) return withArticle(type);
  }
  if (item.category === 'Ring' || /\bring\b/i.test(name)) return 'A plain metal band';
  const worn = wornForm(name);
  if (worn) return worn;
  if (/\boil\b/i.test(name)) return 'A small vial of oil';
  if (/\bdust\b/i.test(name)) return 'A small packet of powder';
  if (/\bscroll\b/i.test(name)) return 'A rolled sheet of parchment';
  if (item.category === 'Potion' || /\b(potion|philter|elixir)\b/i.test(name)) return 'A small glass vial of liquid';
  if (/\bwands?\b/i.test(name)) return 'A wand';
  if (/\brods?\b/i.test(name)) return 'A rod';
  if (/\bstaff\b|\bquarterstaff\b/i.test(name)) return 'A staff';
  return 'A small plain object';
}

function withArticle(type) {
  const lower = type.toLowerCase();
  return (/^[aeiou]/i.test(lower) ? 'An ' : 'A ') + lower;
}

function wornForm(name) {
  const head = name.split(/\s+of\s+/i)[0];
  if (/^amulets?\b/i.test(head)) return 'An amulet';
  if (/^belts?\b/i.test(head)) return 'A belt';
  if (/^boots\b/i.test(head)) return 'A pair of boots';
  if (/^cloaks?\b|^capes?\b/i.test(head)) return 'A cloak';
  if (/^gloves\b/i.test(head)) return 'A pair of gloves';
  if (/^gauntlets\b/i.test(head)) return 'A pair of gauntlets';
  if (/^helms?\b|^helmets?\b/i.test(head)) return 'A helm';
  if (/^hats?\b/i.test(head)) return 'A hat';
  if (/^headbands?\b/i.test(head)) return 'A headband';
  return null;
}

function armorForm(name) {
  const type = name.split(',')[0].trim();
  if (/shield/i.test(type)) return 'A held shield';
  if (/breastplate/i.test(type)) return 'A breastplate';
  if (/chain mail/i.test(type)) return 'A suit of chain mail';
  if (/chain shirt/i.test(type)) return 'A chain shirt';
  if (/half plate/i.test(type)) return 'A suit of half plate';
  if (/^plate\b/i.test(type)) return 'A suit of plate';
  if (/studded leather/i.test(type)) return 'A suit of studded leather';
  if (/leather/i.test(type)) return 'A suit of leather armor';
  if (/^hide\b/i.test(type)) return 'A suit of hide armor';
  if (/scale mail/i.test(type)) return 'A suit of scale mail';
  if (/splint/i.test(type)) return 'A suit of splint armor';
  if (/padded/i.test(type)) return 'A padded armor jacket';
  if (/ring mail/i.test(type)) return 'A suit of ring mail';
  return null;
}

export function draftConcreteBaseForm(item) {
  const description = typeof item.description === 'string' ? item.description : '';
  const fromText = appearanceForm(description);
  const form = fromText && !leaksIdentity(fromText, item) ? fromText : fallbackForm(item);
  const notes = [];
  if (!fromText || leaksIdentity(fromText, item)) notes.push('description does not describe appearance; form is only the visible object');
  if (leaksIdentity(form, item)) notes.push('form may reveal the item');
  return { concreteBaseForm: form, notes };
}
