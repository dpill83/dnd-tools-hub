/**
 * GET/PUT /api/loot-table — single global loot table in R2 (key loot-table.json).
 * No authentication; PUT validates JSON shape only.
 */

import {
  catalogVersions,
  isEligibleReward,
  validateAndNormalizeLootTable,
} from '../../tools/loot-box-tests/assets/js/loot-catalog.mjs';

const R2_KEY = 'loot-table.json';
const STORAGE_ETAG_HEADER = 'LootForge-ETag';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, If-Match',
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

function catalogHeaders(object) {
  // Cloudflare can weaken the HTTP ETag when it compresses a response.
  return { ETag: object.httpEtag, [STORAGE_ETAG_HEADER]: object.httpEtag };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: withCors() });
}

export async function onRequestGet(context) {
  const bucket = context.env.LOOT_TABLE_BUCKET;
  if (!bucket) {
    return json({ error: 'R2 bucket LOOT_TABLE_BUCKET is not configured' }, 503);
  }

  try {
    const obj = await bucket.get(R2_KEY);
    if (!obj) {
      return json({ error: 'loot-table.json not found in R2; seed the bucket' }, 404);
    }
    const text = await obj.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return json({ error: 'Stored loot table is not valid JSON' }, 502);
    }
    const result = validateAndNormalizeLootTable(parsed);
    if (!result.ok) return json({ error: 'Stored loot table failed validation', errors: result.errors }, 502);
    const { data } = result;
    return json({
      ...data,
      ...await catalogVersions(data.items),
      eligibleItems: data.items.filter(isEligibleReward),
    }, 200, catalogHeaders(obj));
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

  const versions = await catalogVersions(result.data.items);
  const payload = JSON.stringify({ ...result.data, ...versions });
  let stored;
  try {
    const match = context.request.headers.get('If-Match');
    stored = await bucket.put(R2_KEY, payload, {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: match ? new Headers({ 'If-Match': match }) : undefined,
    });
  } catch (e) {
    const msg = String(e?.message || e || 'write failed');
    return json({ error: 'Failed to write loot table to R2', details: msg }, 502);
  }

  if (!stored) return json({ error: 'The catalog changed. Export your edits before reloading.' }, 412);
  return json({ ok: true, itemCount: result.data.items.length, ...versions }, 200, catalogHeaders(stored));
}
