import {
  DomainEventEnvelopeSchema,
  EVENT_PAYLOAD_SCHEMAS,
  type DomainEventEnvelope,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import { AetherLogger, globalMetrics } from '@aether/observability';
import { uuidv7, ValidationError } from '@aether/validation';

export type EventHandler<TPayload extends Record<string, unknown> = Record<string, unknown>> = (
  event: DomainEventEnvelope<TPayload>,
  tx: SqlClient,
) => Promise<Record<string, unknown> | void>;

export interface SubscriberRegistration {
  consumerModule: string;
  eventType: string;
  handler: EventHandler;
}

export type ModuleEnabledChecker = (tenantId: string, moduleId: string) => Promise<boolean>;

export interface OutboxPublishInput<TPayload extends Record<string, unknown> = Record<string, unknown>> {
  type: string;
  version?: number;
  tenantId: string;
  companyId?: string | null;
  branchId?: string | null;
  sourceModule: string;
  correlationId: string;
  causationId?: string | null;
  payload: TPayload;
  metadata?: Record<string, unknown>;
  maxAttempts?: number;
}

export interface DispatchBatchReport {
  picked: number;
  published: number;
  retried: number;
  deadLettered: number;
  skippedIdempotent: number;
}

interface OutboxRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  company_id: string | null;
  branch_id: string | null;
  event_type: string;
  event_version: number;
  source_module: string;
  correlation_id: string;
  causation_id: string | null;
  payload: Record<string, unknown> | string;
  metadata: Record<string, unknown> | string;
  status: string;
  attempts: number;
  max_attempts: number;
  occurred_at: string | Date;
}

export class OutboxEventBus {
  private readonly logger = new AetherLogger('aether-event-bus');
  private readonly subscribers: SubscriberRegistration[] = [];
  private moduleEnabledChecker: ModuleEnabledChecker = async () => true;

  constructor(private readonly db: AetherDatabase) {}

  setModuleEnabledChecker(checker: ModuleEnabledChecker): void {
    this.moduleEnabledChecker = checker;
  }

  subscribe<TPayload extends Record<string, unknown> = Record<string, unknown>>(
    consumerModule: string,
    eventType: string,
    handler: EventHandler<TPayload>,
  ): void {
    this.subscribers.push({
      consumerModule,
      eventType,
      handler: handler as EventHandler,
    });
  }

  listSubscriptions(): Array<{ consumerModule: string; eventType: string }> {
    return this.subscribers.map((s) => ({
      consumerModule: s.consumerModule,
      eventType: s.eventType,
    }));
  }

  /**
   * Atomically persists a validated domain event inside the caller's database transaction
   * (Transactional Outbox Pattern — eliminates dual-write inconsistency).
   */
  async publishInTransaction<TPayload extends Record<string, unknown>>(
    tx: SqlClient,
    input: OutboxPublishInput<TPayload>,
  ): Promise<DomainEventEnvelope<TPayload>> {
    const version = input.version ?? 1;
    const envelope: DomainEventEnvelope<TPayload> = {
      id: uuidv7(),
      type: input.type,
      version,
      tenantId: input.tenantId,
      companyId: input.companyId ?? null,
      branchId: input.branchId ?? null,
      occurredAt: new Date().toISOString(),
      sourceModule: input.sourceModule,
      correlationId: input.correlationId,
      causationId: input.causationId ?? null,
      payload: input.payload,
      metadata: input.metadata ?? {},
    };

    const parsedEnvelope = DomainEventEnvelopeSchema.safeParse(envelope);
    if (!parsedEnvelope.success) {
      throw new ValidationError('Envelope de evento de domínio inválido', {
        issues: parsedEnvelope.error.issues,
      });
    }

    const payloadSchema = EVENT_PAYLOAD_SCHEMAS[input.type];
    if (payloadSchema) {
      const parsedPayload = payloadSchema.safeParse(input.payload);
      if (!parsedPayload.success) {
        throw new ValidationError(`Payload inválido para evento ${input.type}`, {
          issues: parsedPayload.error.issues,
        });
      }
    }

    await tx.query(
      `INSERT INTO integration.outbox_events (
        id, tenant_id, company_id, branch_id, event_type, event_version,
        source_module, correlation_id, causation_id, payload, metadata,
        status, attempts, max_attempts, next_attempt_at, occurred_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10::jsonb, $11::jsonb,
        'PENDING', 0, $12, NOW(), $13
      )`,
      [
        envelope.id,
        envelope.tenantId,
        envelope.companyId,
        envelope.branchId,
        envelope.type,
        envelope.version,
        envelope.sourceModule,
        envelope.correlationId,
        envelope.causationId,
        JSON.stringify(envelope.payload),
        JSON.stringify(envelope.metadata),
        input.maxAttempts ?? 5,
        envelope.occurredAt,
      ],
    );

    globalMetrics.incCounter('aether_outbox_enqueued_total', { event_type: envelope.type });
    return envelope;
  }

  /**
   * Polls pending/retryable outbox events and delivers them to active module subscribers
   * with idempotent inbox deduplication, exponential backoff retries, and Dead Letter Queue.
   */
  async dispatchPending(options: { limit?: number; ignoreBackoff?: boolean } = {}): Promise<DispatchBatchReport> {
    const limit = options.limit ?? 50;
    const report: DispatchBatchReport = {
      picked: 0,
      published: 0,
      retried: 0,
      deadLettered: 0,
      skippedIdempotent: 0,
    };

    const rows = await this.db.withSystem(async (tx) => {
      const whereTime = options.ignoreBackoff ? '' : 'AND next_attempt_at <= NOW()';
      const selected = await tx.query<OutboxRow>(
        `SELECT id, tenant_id, company_id, branch_id, event_type, event_version,
                source_module, correlation_id, causation_id, payload, metadata,
                status, attempts, max_attempts, occurred_at
         FROM integration.outbox_events
         WHERE status IN ('PENDING', 'FAILED') ${whereTime}
         ORDER BY occurred_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit],
      );

      for (const row of selected.rows) {
        await tx.query(
          `UPDATE integration.outbox_events SET status = 'PROCESSING' WHERE id = $1`,
          [row.id],
        );
      }
      return selected.rows;
    });

    report.picked = rows.length;

    for (const row of rows) {
      const payloadObj =
        typeof row.payload === 'string' ? (JSON.parse(row.payload) as Record<string, unknown>) : row.payload;
      const metaObj =
        typeof row.metadata === 'string' ? (JSON.parse(row.metadata) as Record<string, unknown>) : row.metadata;

      const envelope: DomainEventEnvelope = {
        id: row.id,
        type: row.event_type,
        version: Number(row.event_version),
        tenantId: row.tenant_id,
        companyId: row.company_id,
        branchId: row.branch_id,
        occurredAt: new Date(row.occurred_at).toISOString(),
        sourceModule: row.source_module,
        correlationId: row.correlation_id,
        causationId: row.causation_id,
        payload: payloadObj,
        metadata: metaObj,
      };

      const matchingSubs = this.subscribers.filter((s) => s.eventType === envelope.type);
      const failures: Array<{ consumerModule: string; error: string }> = [];

      for (const sub of matchingSubs) {
        const isActive = await this.moduleEnabledChecker(envelope.tenantId, sub.consumerModule);
        if (!isActive) {
          continue;
        }

        try {
          const outcome = await this.db.withTenant(envelope.tenantId, async (tenantTx) => {
            const existing = await tenantTx.query<{ id: string }>(
              `SELECT id FROM integration.processed_events
               WHERE tenant_id = $1 AND consumer_module = $2 AND event_id = $3`,
              [envelope.tenantId, sub.consumerModule, envelope.id],
            );
            if (existing.rows.length > 0) {
              return 'SKIPPED_IDEMPOTENT' as const;
            }

            const resultSummary = (await sub.handler(envelope, tenantTx)) ?? {};

            await tenantTx.query(
              `INSERT INTO integration.processed_events (
                id, tenant_id, consumer_module, event_id, event_type, result_summary
              ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
              [
                uuidv7(),
                envelope.tenantId,
                sub.consumerModule,
                envelope.id,
                envelope.type,
                JSON.stringify(resultSummary),
              ],
            );
            return 'PROCESSED' as const;
          });

          if (outcome === 'SKIPPED_IDEMPOTENT') {
            report.skippedIdempotent += 1;
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          failures.push({ consumerModule: sub.consumerModule, error: msg });
          this.logger.warn('Event consumer failed', {
            eventId: envelope.id,
            eventType: envelope.type,
            consumerModule: sub.consumerModule,
            error: msg,
          });
        }
      }

      if (failures.length === 0) {
        await this.db.withSystem(async (tx) => {
          await tx.query(
            `UPDATE integration.outbox_events
             SET status = 'PUBLISHED', published_at = NOW(), last_error = NULL
             WHERE id = $1`,
            [row.id],
          );
        });
        report.published += 1;
        globalMetrics.incCounter('aether_outbox_published_total', { event_type: envelope.type });
      } else {
        const nextAttempts = Number(row.attempts) + 1;
        const maxAttempts = Number(row.max_attempts);
        const combinedError = failures.map((f) => `[${f.consumerModule}] ${f.error}`).join('; ');

        if (nextAttempts >= maxAttempts) {
          await this.db.withSystem(async (tx) => {
            await tx.query(
              `UPDATE integration.outbox_events
               SET status = 'DEAD_LETTER', attempts = $2, last_error = $3
               WHERE id = $1`,
              [row.id, nextAttempts, combinedError],
            );
            for (const f of failures) {
              await tx.query(
                `INSERT INTO integration.dead_letter_events (
                  id, tenant_id, outbox_event_id, consumer_module, event_type,
                  payload, error_message, attempts
                ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
                [
                  uuidv7(),
                  envelope.tenantId,
                  row.id,
                  f.consumerModule,
                  envelope.type,
                  JSON.stringify(envelope.payload),
                  f.error,
                  nextAttempts,
                ],
              );
            }
          });
          report.deadLettered += 1;
          globalMetrics.incCounter('aether_outbox_dlq_total', { event_type: envelope.type });
        } else {
          const backoffSeconds = Math.min(300, 2 ** nextAttempts);
          await this.db.withSystem(async (tx) => {
            await tx.query(
              `UPDATE integration.outbox_events
               SET status = 'FAILED',
                   attempts = $2,
                   last_error = $3,
                   next_attempt_at = NOW() + ($4 || ' seconds')::interval
               WHERE id = $1`,
              [row.id, nextAttempts, combinedError, String(backoffSeconds)],
            );
          });
          report.retried += 1;
          globalMetrics.incCounter('aether_outbox_retried_total', { event_type: envelope.type });
        }
      }
    }

    return report;
  }

  async replayDeadLetter(tenantId: string, deadLetterId: string): Promise<void> {
    await this.db.withTenant(tenantId, async (tx) => {
      const dlq = await tx.query<{ outbox_event_id: string }>(
        `SELECT outbox_event_id FROM integration.dead_letter_events
         WHERE id = $1 AND tenant_id = $2`,
        [deadLetterId, tenantId],
      );
      const outboxId = dlq.rows[0]?.outbox_event_id;
      if (!outboxId) {
        throw new ValidationError('Evento em Dead Letter Queue não encontrado');
      }
      await tx.query(
        `UPDATE integration.dead_letter_events SET replayed_at = NOW() WHERE id = $1`,
        [deadLetterId],
      );
      await tx.query(
        `UPDATE integration.outbox_events
         SET status = 'PENDING', attempts = 0, next_attempt_at = NOW(), last_error = NULL
         WHERE id = $1`,
        [outboxId],
      );
    });
  }

  async getStats(tenantId: string): Promise<{
    pending: number;
    published: number;
    failed: number;
    deadLetter: number;
    processedCount: number;
  }> {
    return this.db.withTenant(tenantId, async (tx) => {
      const outbox = await tx.query<{ status: string; cnt: string }>(
        `SELECT status, COUNT(*)::text AS cnt
         FROM integration.outbox_events
         WHERE tenant_id = $1
         GROUP BY status`,
        [tenantId],
      );
      const processed = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM integration.processed_events WHERE tenant_id = $1`,
        [tenantId],
      );
      const counts = new Map(outbox.rows.map((r) => [r.status, Number(r.cnt)]));
      return {
        pending: counts.get('PENDING') ?? 0,
        published: counts.get('PUBLISHED') ?? 0,
        failed: counts.get('FAILED') ?? 0,
        deadLetter: counts.get('DEAD_LETTER') ?? 0,
        processedCount: Number(processed.rows[0]?.cnt ?? '0'),
      };
    });
  }
}
