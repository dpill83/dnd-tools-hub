/**
 * GET/PUT /api/loot-table — single global loot table in R2 (key loot-table.json).
 *
 * PUT is unauthenticated by design for now (two trusted users). It is protected
 * against accidents instead: If-Match is required, existing IDs must survive
 * with their names, and IDs are never reused.
 *
 * GET serves the full catalog. GET ?view=rewards serves only the versions and
 * eligibleItems. Versions and the eligible list are computed when the catalog
 * is saved, and recomputed on read only for catalogs stored by older code.
 */

import {
  DERIVATION_VERSION,
  catalogContinuityErrors,
  deriveCatalog,
  nextItemId,
  readStoredCatalog,
  rewardsView,
  validateAndNormalizeLootTable,
} from '../../tools/loot-box-tests/assets/js/loot-catalog.mjs';

const R2_KEY = 'loot-table.json';
const REWARDS_KEY = 'loot-rewards.json';
const STORAGE_ETAG_HEADER = 'LootForge-ETag';
const READ_CACHE = 'public, max-age=60, stale-while-revalidate=300';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-Match, If-None-Match',
  'Access-Control-Expose-Headers': 'ETag, ' + STORAGE_ETAG_HEADER,
};

function withCors(headers = {}) {
  return { ...CORS, ...headers };
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: withCors({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }),
  });
}

const bareTag = (tag) => String(tag || '').trim().replace(/^W\//, '');

function matchesNoneMatch(request, etag) {
  const header = request?.headers?.get('If-None-Match');
  if (!header) return false;
  return header.split(',').some((tag) => tag.trim() === '*' || bareTag(tag) === bareTag(etag));
}

// The representation tag changes when the stored object or the derivation changes.
const fullEtag = (storageEtag) => '"' + bareTag(storageEtag).replace(/"/g, '') + '-d' + DERIVATION_VERSION + '"';
const rewardsEtag = (view) => '"rw' + DERIVATION_VERSION + '-' + view.contentRevision.slice(0, 20)
  + view.eligibleRevision.slice(0, 20) + '"';

function readHeaders(etag, storageEtag) {
  return { ETag: etag, [STORAGE_ETAG_HEADER]: storageEtag, 'Cache-Control': READ_CACHE };
}

function notModified(etag, storageEtag) {
  return new Response(null, { status: 304, headers: withCors(readHeaders(etag, storageEtag)) });
}

function isCurrent(object) {
  return object?.customMetadata?.derivation === String(DERIVATION_VERSION);
}

async function readStoredDocument(object) {
  let data;
  try {
    data = JSON.parse(await object.text());
  } catch {
    return { error: json({ error: 'Stored loot table is not valid JSON' }, 502) };
  }
  if (!Array.isArray(data?.items)) {
    return { error: json({ error: 'Stored loot table failed validation', errors: ['Stored catalog has no items array'] }, 502) };
  }
  return { data };
}

async function deriveFromStored(object) {
  const { data, error } = await readStoredDocument(object);
  if (error) return { error };
  return { catalog: await deriveCatalog(readStoredCatalog(data)) };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: withCors() });
}

export async function onRequestGet(context) {
  const bucket = context.env.LOOT_TABLE_BUCKET;
  if (!bucket) {
    return json({ error: 'R2 bucket LOOT_TABLE_BUCKET is not configured' }, 503);
  }
  const { request } = context;
  const view = request ? new URL(request.url).searchParams.get('view') : null;
  if (view !== null && view !== 'rewards') return json({ error: 'Unknown view. Use ?view=rewards or no view.' }, 400);

  try {
    const head = await bucket.head(R2_KEY);
    if (!head) {
      return json({ error: 'loot-table.json not found in R2; seed the bucket' }, 404);
    }

    if (view === 'rewards') {
      const cached = await bucket.get(REWARDS_KEY);
      let payload;
      if (cached && isCurrent(cached) && cached.customMetadata.sourceEtag === head.httpEtag) {
        try {
          payload = JSON.parse(await cached.text());
        } catch {
          payload = undefined;
        }
      }
      let storageEtag = head.httpEtag;
      if (!payload) {
        const obj = await bucket.get(R2_KEY);
        if (!obj) return json({ error: 'loot-table.json not found in R2; seed the bucket' }, 404);
        const { catalog, error } = await deriveFromStored(obj);
        if (error) return error;
        payload = rewardsView(catalog);
        storageEtag = obj.httpEtag;
      }
      const etag = rewardsEtag(payload);
      if (matchesNoneMatch(request, etag)) return notModified(etag, storageEtag);
      return json(payload, 200, readHeaders(etag, storageEtag));
    }

    if (matchesNoneMatch(request, fullEtag(head.httpEtag))) return notModified(fullEtag(head.httpEtag), head.httpEtag);
    const obj = await bucket.get(R2_KEY);
    if (!obj) {
      return json({ error: 'loot-table.json not found in R2; seed the bucket' }, 404);
    }
    const headers = readHeaders(fullEtag(obj.httpEtag), obj.httpEtag);
    if (isCurrent(obj)) {
      // Saved by this code: the stored document is already the response.
      return new Response(obj.body, { status: 200, headers: withCors({ 'Content-Type': 'application/json', ...headers }) });
    }
    const { catalog, error } = await deriveFromStored(obj);
    if (error) return error;
    return json(catalog, 200, headers);
  } catch (e) {
    const msg = String(e?.message || e || 'read failed');
    return json({ error: 'Failed to read loot table from R2', details: msg }, 502);
  }
}

export async function onRequestPut(context) {
  const bucket = context.env.LOOT_TABLE_BUCKET;
  if (!bucket) {
    return json({ error: 'R2 bucket LOOT_TABLE_BUCKET is not configured' }, 503);
  }

  const match = context.request.headers.get('If-Match');
  if (!match) {
    return json({
      error: 'If-Match is required. Send the LootForge-ETag header from your last read of the catalog.',
    }, 428);
  }

  const stale = () => json({ error: 'The catalog changed since you loaded it. Reload before saving.' }, 412);
  const expectedTag = bareTag(match);
  let current;
  try {
    // R2 returns metadata without the body when the condition fails.
    current = await bucket.get(R2_KEY, { onlyIf: new Headers({ 'If-Match': expectedTag }) });
  } catch (e) {
    return json({ error: 'Failed to read loot table from R2', details: String(e?.message || e) }, 502);
  }
  // An existing catalog needs its actual tag, even if R2 accepts "*".
  if (current ? expectedTag !== bareTag(current.httpEtag) : expectedTag !== '*') return stale();

  let body;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  const result = validateAndNormalizeLootTable(body);
  if (!result.ok) {
    return json({ error: 'Validation failed', errors: result.errors }, 400);
  }

  let floorNextId = 0;
  let previousByTier;
  if (current) {
    const { data: previous, error } = await readStoredDocument(current);
    if (error) return error;
    const previousNextId = nextItemId(previous.items, previous.meta);
    const continuity = catalogContinuityErrors(previous.items, result.data.items, previousNextId);
    if (continuity.length) {
      return json({ error: 'The save would change existing item IDs', errors: continuity }, 409);
    }
    floorNextId = previousNextId;
    previousByTier = previous.by_tier;
  }

  // by_tier is passed through, not rebuilt: the loot-box chests draw from it.
  const catalog = await deriveCatalog({
    items: result.data.items,
    meta: result.data.meta,
    by_tier: result.data.by_tier ?? previousByTier,
    floorNextId,
  });
  let stored;
  try {
    stored = await bucket.put(R2_KEY, JSON.stringify(catalog), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { derivation: String(DERIVATION_VERSION) },
      onlyIf: current ? new Headers({ 'If-Match': current.httpEtag }) : undefined,
    });
  } catch (e) {
    const msg = String(e?.message || e || 'write failed');
    return json({ error: 'Failed to write loot table to R2', details: msg }, 502);
  }
  if (!stored) return stale();

  try {
    await bucket.put(REWARDS_KEY, JSON.stringify(rewardsView(catalog)), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { derivation: String(DERIVATION_VERSION), sourceEtag: stored.httpEtag },
    });
  } catch {
    // Reads detect the stale rewards object by its sourceEtag and recompute.
  }

  return json({
    ok: true,
    itemCount: catalog.items.length,
    schemaVersion: catalog.schemaVersion,
    contentRevision: catalog.contentRevision,
    eligibleRevision: catalog.eligibleRevision,
    nextId: catalog.meta.nextId,
  }, 200, { ETag: fullEtag(stored.httpEtag), [STORAGE_ETAG_HEADER]: stored.httpEtag });
}
