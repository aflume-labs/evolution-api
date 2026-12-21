import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const { PrismaClient } = createRequire('/evolution/package.json')(
  '@prisma/client',
);
const prisma = new PrismaClient();
const origin = 'http://127.0.0.1:8080';
const instanceName = `synthetic-lid-${randomUUID()}`;
const phone = '5511999990000@s.whatsapp.net';
const lid = '100000000000001@lid';
async function request(path, options = {}) {
  return fetch(`${origin}${path}`, {
    headers: {
      apikey: 'synthetic-validation-only',
      'content-type': 'application/json',
    },
    signal: AbortSignal.timeout(10000),
    ...options,
  });
}
try {
  assert.equal(
    (
      await request('/instance/create', {
        method: 'POST',
        body: JSON.stringify({
          instanceName,
          integration: 'WHATSAPP-BAILEYS',
          qrcode: false,
        }),
      })
    ).status,
    201,
  );
  await prisma.isOnWhatsapp.create({
    data: { remoteJid: phone, jidOptions: `${phone},${lid}`, lid: 'lid' },
  });
  for (const number of [lid, phone]) {
    const response = await request(`/chat/whatsappNumbers/${instanceName}`, {
      method: 'POST',
      body: JSON.stringify({ numbers: [number] }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(
      result[0].jid,
      number,
      'The actual API must preserve an explicitly requested LID.',
    );
    assert.equal(result[0].exists, true);
  }
  process.stdout.write(
    'PASS actual HTTP resolver with real PostgreSQL cache preserves explicit LID and phone identities\n',
  );
} finally {
  await prisma.isOnWhatsapp.deleteMany({ where: { remoteJid: phone } });
  await request(`/instance/delete/${instanceName}`, { method: 'DELETE' });
  await prisma.$disconnect();
}
