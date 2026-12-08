#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function main() {
  const [command, arg1, ...rest] = process.argv.slice(2);

  if (command !== 'module:create' || !arg1) {
    console.log('AETHER CLI — Developed by DOT');
    console.log('Uso:');
    console.log('  pnpm aether module:create <module-id> ["Nome Comercial"]');
    process.exit(command ? 1 : 0);
  }

  const sdkDist = resolve(process.cwd(), 'packages/module-sdk/dist/index.js');
  if (!existsSync(sdkDist)) {
    console.error('SDK não compilado. Execute `pnpm --filter @aether/module-sdk build` primeiro.');
    process.exit(1);
  }

  const sdk = await import(pathToFileURL(sdkDist).href);
  const displayName = rest.length > 0 ? rest.join(' ') : undefined;
  const result = sdk.scaffoldModule(process.cwd(), arg1, displayName);

  console.log(`[AETHER SDK] Módulo "${result.moduleId}" criado com sucesso em ${result.moduleDir}`);
  for (const f of result.createdFiles) {
    console.log(`  + ${f}`);
  }
}

main().catch((err) => {
  console.error('[AETHER CLI] Erro:', err instanceof Error ? err.message : err);
  process.exit(1);
});
