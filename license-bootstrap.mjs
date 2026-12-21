import { createRequire } from 'node:module';

const { PrismaClient } = createRequire('/evolution/package.json')(
  '@prisma/client',
);

// Provision only a license obtained from the official registration API.
// Keep the existing HTTP authentication key independent of the license key.
const key = process.env.EVOLUTION_LICENSE_KEY;
if (key) {
  const instanceId = process.env.EVOLUTION_LICENSE_INSTANCE_ID ?? '';
  const tier = process.env.EVOLUTION_LICENSE_TIER ?? 'community';
  const customerId = process.env.EVOLUTION_LICENSE_CUSTOMER_ID ?? '0';
  const valid =
    /^[a-f0-9]{64}$/i.test(key) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      instanceId,
    ) &&
    /^[a-z][a-z0-9-]{0,63}$/.test(tier) &&
    /^\d{1,15}$/.test(customerId);
  if (!valid) {
    process.stderr.write('Invalid license provisioning configuration.\n');
    process.exitCode = 1;
  } else {
    const database = new PrismaClient();
    try {
      await database.$transaction(async (tx) => {
        const existing = await tx.runtimeConfig.findUnique({
          where: { key: 'instance_id' },
        });
        if (existing && existing.value !== instanceId)
          throw new Error(
            'License instance identity conflicts with persisted state.',
          );
        for (const [name, value] of Object.entries({
          instance_id: instanceId,
          api_key: key,
          tier,
          customer_id: customerId,
        })) {
          await tx.runtimeConfig.upsert({
            where: { key: name },
            create: { key: name, value },
            update: { value },
          });
        }
      });
      process.stdout.write(
        'Registered license provisioned; HTTP authentication is unchanged.\n',
      );
    } catch {
      // Prisma errors can contain query parameters; never print their contents.
      process.stderr.write(
        'License provisioning failed; check configuration and persisted identity.\n',
      );
      process.exitCode = 1;
    } finally {
      await database.$disconnect();
    }
  }
}
