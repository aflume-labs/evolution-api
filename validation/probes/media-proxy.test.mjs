import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { getWAUploadToServer } from 'baileys';
import { mediaSocketConfig } from './session-lifecycle.mjs';
import { mediaFixture } from './media-fixture.mjs';

test('the image ships Baileys rc14', async () => {
  const manifest = await readFile('/evolution/node_modules/baileys/package.json', 'utf8');
  assert.equal(JSON.parse(manifest).version, '7.0.0-rc14');
});

async function upload(fixture, config) {
  // Trust only this fixture's certificate; preserve normal TLS verification.
  for (const agent of [config.agent, config.fetchAgent]) {
    if (agent?.options) agent.options.ca = fixture.ca;
  }
  const warnings = [];
  const logger = {
    debug: () => undefined,
    warn(value) {
      warnings.push(value.trace?.split('\n')[0]);
    },
  };
  const send = getWAUploadToServer(
    { ...config, customUploadHosts: [], logger },
    async () => ({
      auth: 'synthetic',
      hosts: [{ hostname: fixture.hostname }],
    }),
  );
  try {
    return await send(fixture.file, {
      mediaType: 'image',
      fileEncSha256B64: 'synthetic-image',
      timeoutMs: 2000,
    });
  } catch (error) {
    throw new Error(`${error.message}; ${warnings.join('; ')}`, {
      cause: error,
    });
  }
}

for (const protocol of ['http', 'socks5']) {
  test(
    `actual Evolution factory uploads an image through an authenticated ${protocol} proxy`,
    { timeout: 10000 },
    async (t) => {
      const fixture = await mediaFixture();
      t.after(() => fixture.close());
      const proxy = await fixture.proxy(protocol);
      const config = await mediaSocketConfig(proxy.config);
      t.after(async () => {
        for (const agent of new Set([config.agent, config.fetchAgent])) {
          if (agent?.destroy) await agent.destroy();
          else if (agent?.close) await agent.close();
        }
      });
      assert.deepEqual(await upload(fixture, config), {
        mediaUrl: 'https://localhost/synthetic-image',
        directPath: '/synthetic-image',
        meta_hmac: undefined,
        fbid: undefined,
        ts: undefined,
      });
      assert.equal(proxy.connections(), 1);
      assert.equal(proxy.authenticated(), 1);
      assert.equal(fixture.uploads.length, 1);
      assert.equal(fixture.uploads[0].method, 'POST');
      assert.equal(fixture.uploads[0].length, String(fixture.body.length));
      assert.deepEqual(fixture.uploads[0].body, fixture.body);
    },
  );

  test(
    `a refused ${protocol} proxy cannot fall back to a direct media upload`,
    { timeout: 10000 },
    async (t) => {
      const fixture = await mediaFixture();
      t.after(() => fixture.close());
      const proxy = await fixture.proxy(protocol, true);
      const config = await mediaSocketConfig(proxy.config);
      t.after(async () => {
        for (const agent of new Set([config.agent, config.fetchAgent])) {
          if (agent?.destroy) await agent.destroy();
          else if (agent?.close) await agent.close();
        }
      });
      await assert.rejects(
        upload(fixture, config),
        /Media upload failed on all hosts/,
      );
      assert.equal(proxy.connections(), 1);
      assert.equal(proxy.authenticated(), 1);
      assert.equal(fixture.uploads.length, 0);
    },
  );
}

test(
  'proxy-list selection supplies a Node-compatible upload agent',
  { timeout: 10000 },
  async (t) => {
    const fixture = await mediaFixture();
    t.after(() => fixture.close());
    const proxy = await fixture.proxy('http');
    const config = await mediaSocketConfig(
      { enabled: true, host: 'https://proxyscrape.invalid/synthetic' },
      `synthetic:synthetic@127.0.0.1:${proxy.config.port}`,
    );
    t.after(async () => {
      for (const agent of new Set([config.agent, config.fetchAgent])) {
        if (agent?.destroy) await agent.destroy();
        else if (agent?.close) await agent.close();
      }
    });
    await upload(fixture, config);
    assert.equal(proxy.authenticated(), 1);
    assert.equal(fixture.uploads.length, 1);
  },
);
