# LootForge catalog contract

The public [catalog endpoint](https://dnd-tools-hub.pages.dev/api/loot-table) permits cross-origin GET requests without credentials. AdventureForge should read `eligibleItems` for reward candidates and retain `schemaVersion` and `contentRevision` alongside the items it uses. The full `items` array also includes archived and unclassified records used by the editor and existing catalog consumers.

## Catalog fields

- `schemaVersion` is the integer version of the wire contract, currently `1`.
- `contentRevision` is the lowercase SHA-256 hex digest of the normalized `items` array in numeric ID order. Object keys are serialized in sorted order. It includes archived and unclassified items and preserved item fields. View order and the top-level legacy `meta` and `by_tier` indexes do not affect the digest.
- `eligibleItems` contains complete classified items from `items` whose `archived` flag is absent or false. It is derived on read.

## Item fields

- `id` is the existing non-negative integer ID. Editing and archiving retain it. JSON import preserves IDs from catalog records and assigns IDs to source rows that lack a LootForge ID. Import skips an existing ID with the same name and rejects any ID collision with a different name before modifying the editor. Distinct IDs can share a name.
- `name` is the canonical name. `concreteBaseForm` is the actual item form, such as `+2 longsword` or `pair of hand wraps`. Give each variant a concrete name and form before classification.
- `rarity` uses LootForge's existing labels. The selectable magic item rarities are Common, Uncommon, Rare, Very Rare, and Legendary. `category` keeps the catalog's category label.
- `rewardType` is `permanent`, `consumable`, or `unclassified`. Older entries and imports with the field absent default to `unclassified`. Classification describes the item's actual use. The uncommon Scroll of Mapping remains usable as a map and is permanent.
- `rulesText` describes how to use the item and what it does. Include applicable actions, charges, durations, save DCs, targets, and limits. The legacy `description` and `properties` fields remain available for display.
- `attunement` is `{ "required": false }` or `{ "required": true }` with an optional `prerequisite` string, such as `"Spellcaster"`. Include any prerequisite from the item rules. Unreviewed records can have `null` for `concreteBaseForm`, `rulesText`, or `attunement`.
- `value` is LootForge's existing `valueGp` field name on the wire. It stores a non-negative number in GP, including zero where that is what the catalog has. TableForge owns Waterdeep rarity pricing and resale calculations.
- `specialRevealConditions` is optional text describing exceptions to ordinary identification, such as how a curse becomes known.
- `archived` is optional. A true value removes the item from `eligibleItems` and keeps its ID and classification.

## Editing and export

Open an item's ID in the [LootForge editor](https://dnd-tools-hub.pages.dev/tools/loot-box-tests/loot-editor.html) to review and set Reward type, then save the catalog. The editor and API validate the same fields. Classification requires a human check that the named variant and mechanics are accurate.

JSON and CSV export the rows matching the editor filters, across all pages. Set Status to All and clear other filters for a full export. The exported revision describes the exported rows. CSV repeats the two version fields per row and flattens attunement into `attunementRequired` and `attunementPrerequisite` columns. JSON is the editor's import format.

Catalog writes can provide the last `LootForge-ETag` response header as `If-Match`. It carries the storage ETag through response compression. A stale match returns HTTP 412. The editor sends this header so an older open edit cannot silently overwrite a newer save.

## Starter pool

The four starter groups each contain five existing items. The review uses the [2024 D&D magic item rules](https://www.dndbeyond.com/sources/dnd/br-2024/magic-items-a-z), [SRD 5.2.1](https://www.dndbeyond.com/srd), the existing catalog's cited Dungeon Master's Guide entries, and [The Griffon's Saddlebag Scroll of Mapping](https://www.patreon.com/the_griffons_saddlebag/posts/scroll-of-47583953). The migration matches reviewed items by ID, name and rarity and retains their stored GP values.

After deploying the Pages Function, run `node scripts/seed-lootforge-starter.mjs` to check the live rows and preview the counts. Pass `--apply` to save and verify the update against the live endpoint with the AdventureForge origin.
