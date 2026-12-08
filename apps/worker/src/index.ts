import { createServer } from 'node:http';
import { AetherCoreRuntime } from '@aether/core';
import { AetherDatabase } from '@aether/database';
import { createDashboardModule } from '@aether/module-dashboard';
import { createFinanceModule } from '@aether/module-finance';
import { createHumanResourcesModule } from '@aether/module-human-resources';
import { createInventoryModule } from '@aether/module-inventory';
import { createServiceOrdersModule } from '@aether/module-service-orders';
import { AetherLogger, globalMetrics } from '@aether/observability';

const logger = new AetherLogger('aether-worker');

async function main(): Promise<void> {
  const db = AetherDatabase.fromEnv();
  const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);

  // PGlite is an embedded single-process WASM PostgreSQL engine and cannot be mounted
  // concurrently by @aether/api and @aether/worker on the same directory.
  // In PGlite dev mode, @aether/api already executes the in-process Outbox Relay every 2s.
  if (db.driver === 'pglite' && process.env.AETHER_WORKER_FORCE_PGLITE !== 'true') {
    const server = createServer((req, res) => {
      if (req.url === '/metrics') {
        res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
        res.end(globalMetrics.renderPrometheus());
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          service: 'aether-worker',
          vendor: 'DOT',
          status: 'standby',
          mode: 'delegated-to-api-in-process',
          dbDriver: 'pglite',
          reason:
            'PGlite embedded dev mode uses single-process storage; Outbox relay is running in-process inside @aether/api. Set AETHER_DB_DRIVER=postgres for multi-process worker.',
        }),
      );
    });

    server.listen(port, () => {
      logger.info('AETHER Worker online in standby mode (PGlite single-process dev)', {
        port,
        dbDriver: 'pglite',
        note: 'Outbox relay runs in-process inside @aether/api; use AETHER_DB_DRIVER=postgres for dedicated multi-process worker.',
      });
    });

    const shutdown = () => {
      server.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const core = new AetherCoreRuntime(db);
  await core.bootstrap();

  await core.moduleEngine.registerModule(createDashboardModule());
  await core.moduleEngine.registerModule(createHumanResourcesModule().definition);
  await core.moduleEngine.registerModule(createFinanceModule().definition);
  await core.moduleEngine.registerModule(createInventoryModule().definition);
  await core.moduleEngine.registerModule(createServiceOrdersModule().definition);

  const workerId = `aether-worker:${process.pid}`;
  const leaseSeconds = Number(process.env.WORKER_LEASE_SECONDS ?? 60);
  let ticks = 0;
  let lastReport = {
    picked: 0,
    recoveredExpiredLeases: 0,
    published: 0,
    retried: 0,
    deadLettered: 0,
    skippedIdempotent: 0,
    staleFenceAborts: 0,
  };

  const intervalMs = Number(process.env.WORKER_POLL_MS ?? 2500);
  const timer = setInterval(async () => {
    try {
      lastReport = await core.eventBus.dispatchPending({
        limit: 50,
        workerId,
        leaseSeconds,
      });
      ticks += 1;
      if (lastReport.picked > 0 || lastReport.recoveredExpiredLeases > 0) {
        logger.info('Outbox dispatch cycle completed', { ...lastReport, workerId, ticks });
      }
    } catch (err) {
      logger.error('Outbox dispatch error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, intervalMs);

  const server = createServer(async (req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      res.end(globalMetrics.renderPrometheus());
      return;
    }
    const dbHealth = await db.healthCheck();
    res.writeHead(dbHealth.ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        service: 'aether-worker',
        vendor: 'DOT',
        status: dbHealth.ok ? 'healthy' : 'degraded',
        db: dbHealth,
        ticks,
        lastReport,
      }),
    );
  });

  server.listen(port, () => {
    logger.info('AETHER Worker online', { port, intervalMs, dbDriver: db.driver });
  });

  const shutdown = async () => {
    clearInterval(timer);
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error('Worker fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
