import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPilotDrafts, draftRewardFields, extractRules, reviewDrafts, selectPilotItems, suggestsUniqueOrSentient,
} from './lootforge-reward-drafts.mjs';
import { planRewardDraftApply } from './apply-lootforge-reward-drafts.mjs';

const OIL = 'One vial of this oil can cover one Medium or smaller creature, along with the equipment it’s wearing and carrying. Applying the oil takes 10 minutes. The affected creature then gains the effect of the Freedom of Movement spell for 8 hours. This sticky, black unguent is thick and heavy, but it flows quickly when poured.';
const PHILTER = 'The next time you see a creature within 10 minutes after drinking this philter, you are charmed by that creature and have the Charmed condition for 1 hour. This rose-hued, effervescent liquid contains one easy-to-miss bubble shaped like a heart.';

function item(overrides) {
  return {
    id: 1, name: 'Potion of Thunder Resistance', rarity: 'Uncommon', category: 'Potion', value: 200,
    author: "Dungeon Master's Guide", rewardType: 'unclassified',
    description: 'When you drink this potion, you gain resistance to thunder damage for 1 hour.',
    ...overrides,
  };
}

function proposal(row, rewardType = 'consumable') {
  return {
    id: String(row.id), name: row.name, rarity: row.rarity, category: row.category,
    confidence: 'high', flag: '', 'proposed rewardType': rewardType,
  };
}

test('unique and sentient names are recognized, and ordinary item types are not', () => {
  assert.equal(suggestsUniqueOrSentient("Sream's Stoppered Oasis"), true);
  assert.equal(suggestsUniqueOrSentient('The Clegane Bowl'), true);
  assert.equal(suggestsUniqueOrSentient('Sentient Dagger'), true);
  assert.equal(suggestsUniqueOrSentient("Blacksalt's Luckmaker, the Last"), true);
  assert.equal(suggestsUniqueOrSentient("Bottle of Giant's Urine"), false);
  assert.equal(suggestsUniqueOrSentient("Bird's-Eye Bolt"), false);
  assert.equal(suggestsUniqueOrSentient('Boots of the Winterlands'), false);
  assert.equal(suggestsUniqueOrSentient('Potion of Healing'), false);
});

test('rules text keeps the rule sentences and drops appearance', () => {
  const rules = extractRules(OIL);
  assert.match(rules, /Freedom of Movement spell for 8 hours/);
  assert.doesNotMatch(rules, /unguents|unguent/i);
  assert.equal(extractRules(PHILTER).includes('rose-hued'), false);
  const ammo = 'You have a +1 bonus to attack and damage rolls made with this piece of magic ammunition. Once it hits a target, the ammunition is no longer magical.';
  assert.equal(extractRules(ammo), ammo);
  const disguised = 'Found in a small container, this powder resembles Dust of Disappearance, and Identify reveals it to be such.';
  assert.equal(extractRules(disguised), disguised);
  assert.match(extractRules(PHILTER), /Charmed condition for 1 hour/);
  const thunder = 'When you drink this potion, you gain resistance to thunder damage for 1 hour.';
  assert.equal(extractRules(thunder), thunder);
});

test('a draft does not add mechanics, and the form hides the effect', () => {
  const source = item({ description: OIL, name: 'Oil of Slipperiness' });
  const draft = draftRewardFields(source, 'consumable');
  assert.equal(draft.rulesText.includes('sticky'), false);
  assert.match(draft.rulesText, /8 hours/);
  assert.equal(draft.concreteBaseForm, 'Sticky black unguent');
  assert.doesNotMatch(draft.concreteBaseForm, /slipper|magic|\+1/i);
  for (const number of draft.rulesText.match(/\d+/g)) assert.ok(source.description.includes(number));

  const plain = draftRewardFields(item(), 'consumable');
  assert.equal(plain.concreteBaseForm, 'A small glass vial of liquid');
  assert.match(plain.check, /does not describe appearance/);
  assert.doesNotMatch(plain.concreteBaseForm, /thunder|resistance/i);
  assert.deepEqual(plain.attunement, { required: false });
});

test('attunement is parsed from requirements when the description is silent', () => {
  const source = item({
    id: 10, name: 'Wand of the War Mage, +1', category: 'Wondrous Item', rarity: 'Uncommon',
    description: 'While holding this wand, you gain a bonus to spell attack rolls determined by the wand’s rarity. In addition, you ignore Half Cover when making a spell attack roll.',
    requirements: 'requires attunement by a spellcaster',
  });
  const draft = draftRewardFields(source, 'permanent');
  assert.deepEqual(draft.attunement, { required: true, prerequisite: 'spellcaster' });
  assert.match(draft.check, /stored requirements/);
  assert.doesNotMatch(draft.concreteBaseForm, /war mage|bonus|spell/i);
});

test('reviewed potion wording drops appearance and keeps the rules', () => {
  const invisibility = draftRewardFields(item({
    id: 1477,
    name: 'Potion of Invisibility',
    rarity: 'Rare',
    description: 'This potion’s container looks empty but feels as though it holds liquid. When you drink the potion, you have the Invisible condition for 1 hour. The effect ends early if you make an attack roll, deal damage, or cast a spell.',
  }), 'consumable');
  assert.equal(invisibility.concreteBaseForm, 'A small glass vial');
  assert.doesNotMatch(invisibility.rulesText, /looks empty|full/);
  assert.match(invisibility.rulesText, /Invisible condition for 1 hour/);
  assert.match(invisibility.rulesText, /attack roll, deal damage, or cast a spell/);

  const friendship = draftRewardFields(item({
    id: 3162,
    name: 'Potion of Animal Friendship',
    description: 'When you drink this potion, you can cast the level 3 version of the Animal Friendship spell (save DC 13). Agitating this potion’s muddy liquid brings little bits into view: a fish scale, a hummingbird feather, a cat claw, or a squirrel hair.',
  }), 'consumable');
  assert.equal(friendship.rulesText, 'When you drink this potion, you can cast the level 3 version of the Animal Friendship spell (save DC 13).');

  const strength = draftRewardFields(item({
    id: 3167,
    name: 'Potion of Hill Giant Strength',
    description: "When you drink this potion, your Strength score changes to 21 for 1 hour. The potion has no effect on you if your Strength is equal to or greater than that score. This potion's transparent liquid has floating in it a sliver of fingernail from a hill giant.",
  }), 'consumable');
  assert.match(strength.rulesText, /Strength score changes to 21 for 1 hour/);
  assert.doesNotMatch(strength.rulesText, /fingernail|transparent liquid/);
});

test('the pilot skips armor without a bonus, flags, unique names, and rejected names', () => {
  const rows = [
    item({ id: 1, name: 'Leather Armor', category: 'Armor', description: 'You have a +1 bonus to AC while wearing this armor in the stated way.' }),
    item({ id: 2, name: 'Armor +1', category: 'Armor', description: 'You have a +1 bonus to AC while wearing this armor.' }),
    item({ id: 3, name: "Sream's Stoppered Oasis", category: 'Potion', description: 'When you drink this potion, you gain resistance to thunder damage for 1 hour.' }),
    item({ id: 4, name: 'Potion of Climbing', category: 'Potion', description: 'When you drink this potion, you gain a climbing speed equal to your walking speed for 1 hour.' }),
    item({ id: 5, name: 'Ring of Jumping', category: 'Ring', rarity: 'Uncommon', description: 'While wearing this ring, you can cast Jump from it, but can target only yourself when you do so.' }),
    item({ id: 6, name: 'Very Rare Ring', category: 'Ring', rarity: 'Very Rare', description: 'While wearing this ring, you can cast Jump from it and target only yourself when you do so.' }),
  ];
  const proposals = [
    proposal(rows[0], 'permanent'),
    proposal(rows[1], 'permanent'),
    proposal(rows[2], 'consumable'),
    proposal(rows[3], 'consumable'),
    { ...proposal(rows[4], 'permanent'), flag: 'charges' },
    proposal(rows[5], 'permanent'),
    { ...proposal(rows[4], 'permanent'), id: '5', confidence: 'low', flag: '' },
  ];
  const selected = selectPilotItems(proposals, rows, { perType: 2 });
  assert.deepEqual(selected.map((entry) => entry.item.name), ['Potion of Climbing']);
});

test('selection mixes both reward types and the save validator counts passes', () => {
  const climbing = item({ id: 4, name: 'Potion of Climbing' });
  const jumping = item({
    id: 5, name: 'Ring of Jumping', category: 'Ring',
    description: 'While wearing this ring, you can cast Jump from it, but can target only yourself when you do so.',
  });
  const mace = item({
    id: 8, name: 'Mace, +1', category: 'Weapon', rarity: 'Uncommon',
    description: 'You have a +1 bonus to attack and damage rolls made with this magic weapon.',
  });
  const rows = [climbing, jumping, mace];
  const proposals = [proposal(climbing), proposal(jumping, 'permanent'), proposal(mace, 'permanent')];
  const drafts = buildPilotDrafts(proposals, rows, { perType: 2 });
  assert.equal(drafts.length, 3);
  assert.ok(drafts.some((draft) => draft.rewardType === 'consumable'));
  assert.ok(drafts.some((draft) => draft.rewardType === 'permanent'));
  const again = buildPilotDrafts(proposals, rows, { perType: 2 });
  assert.deepEqual(drafts.map((draft) => draft.id), again.map((draft) => draft.id));
  const review = reviewDrafts(rows, drafts);
  assert.equal(review.pass, drafts.length);
  const broken = { ...drafts[0], rulesText: 'Too short.', attunement: { required: false }, concreteBaseForm: drafts[0].concreteBaseForm };
  assert.equal(reviewDrafts(rows, [broken]).pass, 0);
});

test('the apply plan updates only unclassified drafts and keeps every id', () => {
  const catalog = {
    meta: { nextId: 10, total: 3 },
    by_tier: { '2': [4] },
    items: [
      item({ id: 4, name: 'Potion of Climbing' }),
      item({ id: 3035, name: 'Antimatter Rifle, +1', category: 'Weapon', description: 'You have a +1 bonus to attack and damage rolls made with this magic weapon.' }),
      item({ id: 5, name: 'Ring of Jumping', category: 'Ring', rewardType: 'permanent', concreteBaseForm: 'A plain metal band', rulesText: 'While wearing this ring, you can cast Jump from it and target only yourself when you do so.', attunement: { required: false } }),
    ],
  };
  const drafts = [
    { id: 4, name: 'Potion of Climbing', rewardType: 'consumable', rulesText: catalog.items[0].description, concreteBaseForm: 'A small glass vial of liquid', attunement: { required: false } },
    { id: 3035, name: 'Antimatter Rifle, +1', rewardType: 'permanent', rulesText: catalog.items[1].description, concreteBaseForm: 'An antimatter rifle', attunement: { required: false } },
  ];
  const plan = planRewardDraftApply(catalog, drafts);
  assert.equal(plan.ok, false);
  assert.match(plan.problems.join('\n'), /3035/);
  const allowed = planRewardDraftApply(catalog, drafts.slice(0, 1));
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.changes, [{ id: 4, name: 'Potion of Climbing', rewardType: 'consumable' }]);
  assert.equal(allowed.body.items.find((row) => row.id === 3035).rewardType, 'unclassified');
  assert.equal(allowed.body.items.length, 3);
  assert.equal(allowed.body.by_tier['2'][0], 4);
  assert.equal(allowed.eligibleAfter, allowed.eligibleBefore + 1);
});

test('structured attunement and prerequisites survive drafting and save validation', () => {
  for (const attunement of [{ required: true }, { required: true, prerequisite: 'a wizard' }, { required: false }]) {
    const source = item({ name: 'Ring of Jumping', category: 'Ring', attunement });
    const draft = draftRewardFields(source, 'permanent');
    assert.deepEqual(draft.attunement, attunement);
    assert.equal(reviewDrafts([source], [{ ...draft, id: source.id, name: source.name }]).pass, 1);
    assert.doesNotMatch(draft.check, /disagree/);
  }
});

test('attunement conflicts preserve structured data and require review', () => {
  for (const fields of [
    { attunement: { required: true, prerequisite: 'a wizard' }, description: 'This ring does not require attunement and gives you a climbing speed.' },
    { attunement: { required: false }, requirements: 'requires attunement by a wizard' },
    { attunement: { required: true, prerequisite: 'a wizard' }, requirements: 'requires attunement by a cleric' },
  ]) {
    const draft = draftRewardFields(item(fields), 'permanent');
    assert.deepEqual(draft.attunement, fields.attunement);
    assert.match(draft.check, /disagree; draft preserves structured attunement/);
  }
  const legacy = draftRewardFields(item({ requirement: 'requires attunement by a wizard' }), 'permanent');
  assert.deepEqual(legacy.attunement, { required: true, prerequisite: 'wizard' });
});

test('excluded pilot IDs do not consume the selection quota', () => {
  const excluded = item({ id: 3064, name: 'Dust of Sneezing and Choking' });
  const replacement = item({ id: 4000, name: 'Potion of Climbing' });
  const drafts = buildPilotDrafts([proposal(excluded), proposal(replacement)], [excluded, replacement], { perType: 1 });
  assert.deepEqual(drafts.map((draft) => draft.id), [4000]);
});
