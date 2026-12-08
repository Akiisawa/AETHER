import { AetherDatabase } from './database.js';

async function main(): Promise<void> {
  const db = AetherDatabase.fromEnv();
  try {
    const applied = await db.runMigrations();
    console.log(`[AETHER DB] Migrations completed (${db.driver}). Newly applied: ${applied.length}`);
    for (const m of applied) {
      console.log(`  - ${m}`);
    }
  } finally {
    await db.close();
  }
}

main().catch((err: unknown) => {
  console.error('[AETHER DB] Migration failed:', err);
  process.exit(1);
});
