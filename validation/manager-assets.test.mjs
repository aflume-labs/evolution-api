import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, test } from 'node:test';

const origin = process.env.MANAGER_BASE_URL ?? 'http://127.0.0.1:8080';
let html;
let entry;
let bundle;
async function request(path) {
  return fetch(new URL(path, origin), {
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
}
async function png(path) {
  const response = await request(path);
  assert.equal(response.status, 200, `Image must load: ${path}`);
  assert.match(response.headers.get('content-type') ?? '', /^image\/png\b/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual(
    bytes.subarray(0, 8),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  assert.ok(
    bytes.length > 1000,
    'Image must contain the official asset, not an empty placeholder.',
  );
}
before(async () => {
  const index = await request('/manager/');
  assert.equal(index.status, 200);
  html = await index.text();
  const match = html.match(/<script[^>]+src="([^"]+)"/);
  assert.ok(match);
  entry = match[1];
  const response = await request(entry);
  assert.equal(response.status, 200);
  bundle = await response.text();
});

test('the Manager serves official light and dark logos from its own origin', async () => {
  const logos = [
    ...new Set(
      bundle.match(/\/images\/evolution-manager-logo(?:-white)?\.png/g),
    ),
  ];
  assert.equal(logos.length, 2, 'Both theme logos must use local assets.');
  assert.equal(
    bundle.includes('https://evolution-api.com/files/evo/evolution-logo'),
    false,
  );
  for (const logo of logos) await png(logo);
});

test('the Manager favicon loads locally', async () => {
  const favicon = html.match(/<link[^>]+rel="icon"[^>]+href="([^"]+)"/);
  assert.ok(favicon);
  assert.equal(new URL(favicon[1], origin).origin, new URL(origin).origin);
  await png(favicon[1]);
});

test('the updated module has a fresh content fingerprint for browser caches', () => {
  const fingerprint = createHash('sha256')
    .update(bundle)
    .digest('hex')
    .slice(0, 12);
  assert.ok(entry.endsWith(`/index-${fingerprint}.js`));
});
