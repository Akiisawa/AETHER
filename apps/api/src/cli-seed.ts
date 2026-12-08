import 'reflect-metadata';
import { createAetherPlatform } from './platform.provider.js';
import { seedDemoEnvironment } from './seed.js';

async function main(): Promise<void> {
  const platform = await createAetherPlatform({ enableInProcessRelay: false });
  try {
    const res = await seedDemoEnvironment(platform);
    console.log(
      res.seeded
        ? `[AETHER SEED] Demo tenant "apex-industrial" seeded (tenantId=${res.tenantId})`
        : `[AETHER SEED] Demo tenant already exists (tenantId=${res.tenantId})`,
    );
  } finally {
    platform.stopBackgroundRelay();
    await platform.db.close();
  }
}

main().catch((err: unknown) => {
  console.error('[AETHER SEED] Failed:', err);
  process.exit(1);
});
