import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestGet, onRequestOptions, onRequestPut } from '../functions/api/loot-table.js';
import importer from '../tools/loot-box-tests/assets/js/loot-gsb-import.js';
import {
  catalogVersions, normalizeLootItem, validateAndNormalizeLootTable,
} from '../tools/loot-box-tests/assets/js/loot-catalog.mjs';

const scroll = {
  id: 1873, name: 'Scroll of Mapping (Uncommon)', rarity: 'Uncommon', category: 'Scroll',
  rewardType: 'permanent', concreteBaseForm: 'Parchment scroll',
  rulesText: 'Read as an action to create a permanent map of the surrounding mile.',
  attunement: { required: false }, value: 0,
};
const legacy = { id: 5, name: 'Old Item', rarity: 'Common', category: 'Wondrous Item', value: 35 };

test('legacy and classified imports preserve IDs and contract fields across export', async () => {
  const doc = { items: [{ ...legacy, id: 7, name: 'Other Item' }] };
  const archived = {
    ...scroll, id: 301, name: 'Sealed Map Scroll', archived: true,
    attunement: { required: true, prerequisite: 'Spellcaster' }, value: 123.5,
    specialRevealConditions: 'Identify does not reveal the curse.',
  };
  const merge = (payload) => importer.mergeImportIntoDoc(doc, payload, normalizeLootItem);
  const input = [legacy, scroll, archived, { ...legacy, id: undefined, name: 'New Item' }];
  assert.deepEqual(merge({ items: input }), { ok: true, added: 4, skipped: 0 });
  assert.deepEqual(doc.items.map((item) => item.id), [7, 5, 1873, 301, 1874]);
  assert.equal(doc.items[1].rewardType, 'unclassified');
  const { data } = validateAndNormalizeLootTable(doc);
  const versions = await catalogVersions(data.items);
  assert.deepEqual(await catalogVersions([...data.items].reverse()), versions);
  const exported = JSON.parse(JSON.stringify({ ...versions, items: data.items }));
  const reimport = { items: [] };
  assert.equal(importer.mergeImportIntoDoc(reimport, exported, normalizeLootItem).added, 5);
  assert.deepEqual(reimport.items.find((item) => item.id === 301), { ...archived, tier: 2 });
  assert.deepEqual(await catalogVersions(reimport.items), versions);
  assert.equal(merge({ items: [{ ...legacy, name: 'Conflicting Item' }] }).ok, false);
  assert.equal(doc.items.length, 5);
});

test('catalog validation rejects invalid fields and incomplete classified items', () => {
  for (const fields of [
    { rewardType: ['permanent'] }, { rewardType: 'maybe' }, { value: -5 }, { value: '' },
    { name: 'Weapon +2', concreteBaseForm: 'Weapon +2' }, { concreteBaseForm: null },
    { rulesText: 'TBD' }, { rulesText: 'See DMG p. 201.' }, { attunement: null },
    { attunement: { required: 'no' } }, { attunement: { required: false, prerequisite: 'Wizard' } },
    { attunement: { required: true }, requirements: 'Requires Attunement by a Spellcaster' },
    { id: null }, { specialRevealConditions: true },
  ]) {
    assert.equal(validateAndNormalizeLootTable({ items: [{ ...scroll, ...fields }] }).ok, false,
      JSON.stringify(fields));
  }
});

test('GET and conditional PUT use normalized data, matching revisions, and CORS', async () => {
  let content = JSON.stringify({ items: [legacy, scroll, { ...scroll, id: 201, archived: true }] });
  let version = 1;
  const etag = () => '"' + version + '"';
  const env = {
    LOOT_TABLE_BUCKET: {
      get: async () => ({ text: async () => content, httpEtag: etag() }),
      put: async (_key, value, { onlyIf }) => {
        if (onlyIf && onlyIf.get('If-Match') !== etag()) return null;
        content = value;
        version++;
        return { httpEtag: etag() };
      },
    },
  };
  const get = () => onRequestGet({ env });
  const put = (data, match) => onRequestPut({
    env,
    request: new Request('https://example.com/api/loot-table', {
      method: 'PUT', headers: { 'If-Match': match }, body: JSON.stringify(data),
    }),
  });

  const initialResponse = await get();
  const initial = await initialResponse.json();
  assert.equal(initialResponse.status, 200);
  assert.equal(initialResponse.headers.get('Access-Control-Allow-Origin'), '*');
  const initialEtag = initialResponse.headers.get('LootForge-ETag');
  assert.equal(initialEtag, etag());
  assert.match(initialResponse.headers.get('Access-Control-Expose-Headers'), /LootForge-ETag/);
  assert.match((await onRequestOptions()).headers.get('Access-Control-Allow-Methods'), /GET/);
  assert.deepEqual(initial.eligibleItems.map((item) => item.id), [1873]);
  assert.equal(initial.schemaVersion, 1);
  assert.match(initial.contentRevision, /^[a-f\d]{64}$/);

  initial.items[1].value = 40;
  const save = await put(initial, initialEtag);
  assert.equal(save.status, 200);
  assert.equal(save.headers.get('LootForge-ETag'), etag());
  const reloaded = await (await get()).json();
  assert.equal(reloaded.eligibleItems[0].value, 40);
  assert.equal(reloaded.contentRevision, (await save.json()).contentRevision);
  assert.notEqual(reloaded.contentRevision, initial.contentRevision);
  assert.equal((await put(initial, initialEtag)).status, 412);
  assert.equal((await put({ items: [{ ...scroll, rewardType: 'invalid' }] }, etag())).status, 400);
});
