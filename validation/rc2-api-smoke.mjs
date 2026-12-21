import assert from 'node:assert/strict';

const expected = process.argv[2];
const origin = 'http://127.0.0.1:8080';
const status = await fetch(`${origin}/license/status`);
assert.equal(status.status, 200);
const license = await status.json();
assert.equal(license.status, expected);
const credentials = await fetch(`${origin}/verify-creds`, {
  method: 'POST',
  headers: { apikey: 'synthetic-validation-only' },
});
const instances = await fetch(`${origin}/instance/fetchInstances`, {
  headers: { apikey: 'synthetic-validation-only' },
});
if (expected === 'inactive') {
  assert.equal(credentials.status, 503);
  assert.equal(instances.status, 503);
  assert.equal((await instances.json()).code, 'LICENSE_REQUIRED');
} else {
  assert.equal(license.instance_id, process.env.SYNTHETIC_LICENSE_INSTANCE_ID);
  assert.equal(credentials.status, 200);
  assert.equal((await credentials.json()).message, 'Credentials are valid');
  assert.equal(instances.status, 200);
  assert.deepEqual(await instances.json(), []);
  const wrongAuthentication = await fetch(`${origin}/instance/fetchInstances`, {
    headers: { apikey: 'a'.repeat(64) },
  });
  assert.equal(wrongAuthentication.status, 401);
}
process.stdout.write(
  `PASS ${expected} license gate and independent HTTP authentication\n`,
);
