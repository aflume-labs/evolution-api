import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const [manager, publicRoot, assets] = process.argv.slice(2);
assert.ok(
  manager && publicRoot && assets,
  'Provide manager, public and asset directories.',
);
const indexPath = join(manager, 'index.html');
const index = await readFile(indexPath, 'utf8');
const entry = index.match(/<script[^>]+src="([^"]+)"/);
assert.ok(entry, 'Manager module entry is missing.');
const entryPath = join(manager, 'assets', basename(entry[1]));
const original = await readFile(entryPath, 'utf8');
assert.equal(
  createHash('sha256').update(original).digest('hex'),
  '5ac8fe1c0003a565366bf15e21f5dbbe121e2ea8638f65a1393ed6d512cc1e27',
  'Unexpected Manager bundle; review before changing its asset references.',
);
let bundle = original;
for (const [remote, local] of [
  ['evolution-logo-white.svg', 'evolution-manager-logo-white.png'],
  ['evolution-logo.svg', 'evolution-manager-logo.png'],
]) {
  const url = `https://evolution-api.com/files/evo/${remote}`;
  assert.ok(bundle.includes(url), `Missing expected logo reference: ${remote}`);
  bundle = bundle.replaceAll(url, `/images/${local}`);
}
const fingerprint = createHash('sha256')
  .update(bundle)
  .digest('hex')
  .slice(0, 12);
const entryName = `index-${fingerprint}.js`;
const favicon = 'https://evolution-api.com/files/evo/favicon.svg';
assert.ok(index.includes(favicon), 'Missing expected favicon reference.');
const updatedIndex = index
  .replace(basename(entry[1]), entryName)
  .replace(favicon, '/images/evolution-manager-favicon.png');
await mkdir(join(publicRoot, 'images'), { recursive: true });
for (const asset of [
  'evolution-manager-logo.png',
  'evolution-manager-logo-white.png',
  'evolution-manager-favicon.png',
]) {
  await copyFile(join(assets, asset), join(publicRoot, 'images', asset));
}
await writeFile(join(manager, 'assets', entryName), bundle);
await writeFile(indexPath, updatedIndex);
await unlink(entryPath);
process.stdout.write(
  `Manager logos and favicon are local; module entry: ${entryName}\n`,
);
