import { createServer } from 'node:http';
import { AetherCoreRuntime } from '@aether/core';
import { AetherDatabase } from '@aether/database';
import { createDashboardModule } from '@aether/module-dashboard';
import { createFinanceModule } from '@aether/module-finance';
import { createHumanResourcesModule } from '@aether/module-human-resources';
import { AetherLogger, globalMetrics } from '@aether/observability';

const logger = new AetherLogger('aether-worker');

async function main(): Promise<void> {
  const db = AetherDatabase.fromEnv();
  const core = new AetherCoreRuntime(db);
  await core.bootstrap();

  await core.moduleEngine.registerModule(createDashboardModule());
  await core.moduleEngine.registerModule(createHumanResourcesModule().definition);
  await core.moduleEngine.registerModule(createFinanceModule().definition);

  let ticks = 0;
  let lastReport = { picked: 0, published: 0, retried: 0, deadLettered: 0, skippedIdempotent: 0 };

  const intervalMs = Number(process.env.WORKER_POLL_MS ?? 2500);
  const timer = setInterval(async () => {
    try {
      lastReport = await core.eventBus.dispatchPending({ limit: 50 });
      ticks += 1;
      if (lastReport.picked > 0) {
        logger.info('Outbox dispatch cycle completed', { ...lastReport, ticks });
      }
    } catch (err) {
      logger.error('Outbox dispatch error', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, intervalMs);

  const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);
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
