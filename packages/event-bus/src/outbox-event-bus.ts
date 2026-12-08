import {
  DomainEventEnvelopeSchema,
  EVENT_PAYLOAD_SCHEMAS,
  type DomainEventEnvelope,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import { AetherLogger, globalMetrics } from '@aether/observability';
import { uuidv7, ValidationError } from '@aether/validation';

export interface EventPayloadValidator {
  safeParse(data: unknown): {
    success: boolean;
    error?: { issues: unknown[] };
  };
}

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

export interface DispatchOptions {
  limit?: number;
  ignoreBackoff?: boolean;
  tenantId?: string;
  workerId?: string;
  leaseSeconds?: number;
}

export interface DispatchBatchReport {
  picked: number;
  recoveredExpiredLeases: number;
  published: number;
  retried: number;
  deadLettered: number;
  skippedIdempotent: number;
  staleFenceAborts: number;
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
  was_expired_lease?: boolean;
}

export class OutboxEventBus {
  private readonly logger = new AetherLogger('aether-event-bus');
  private readonly subscribers: SubscriberRegistration[] = [];
  private readonly payloadSchemas = new Map<string, EventPayloadValidator>(
    Object.entries(EVENT_PAYLOAD_SCHEMAS),
  );
  private moduleEnabledChecker: ModuleEnabledChecker = async () => true;
  private strictSchemaValidation = false;

  constructor(private readonly db: AetherDatabase) {}

  setModuleEnabledChecker(checker: ModuleEnabledChecker): void {
    this.moduleEnabledChecker = checker;
  }

  registerPayloadSchema(eventType: string, schema: EventPayloadValidator): void {
    this.payloadSchemas.set(eventType, schema);
  }

  setStrictSchemaValidation(enabled: boolean): void {
    this.strictSchemaValidation = enabled;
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

    const payloadSchema = this.payloadSchemas.get(input.type);
    if (payloadSchema) {
      const parsedPayload = payloadSchema.safeParse(input.payload);
      if (!parsedPayload.success) {
        throw new ValidationError(`Payload inválido para evento ${input.type}`, {
          issues: parsedPayload.error?.issues ?? [],
        });
      }
    } else if (this.strictSchemaValidation) {
      throw new ValidationError(`Schema de payload não registrado para o evento "${input.type}"`);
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
   * Claims pending/retryable events AND reclaims stuck PROCESSING rows whose lease has expired,
   * using a unique fencing token (`lease_token`) so stale workers cannot finalize reclaimed work.
   */
  async dispatchPending(options: DispatchOptions = {}): Promise<DispatchBatchReport> {
    const limit = options.limit ?? 50;
    const workerId = options.workerId ?? `worker-${process.pid}`;
    const leaseSeconds = Math.max(1, options.leaseSeconds ?? 60);
    const claimToken = uuidv7();

    const report: DispatchBatchReport = {
      picked: 0,
      recoveredExpiredLeases: 0,
      published: 0,
      retried: 0,
      deadLettered: 0,
      skippedIdempotent: 0,
      staleFenceAborts: 0,
    };

    const claimQuery = async (tx: SqlClient): Promise<OutboxRow[]> => {
      const params: unknown[] = [];
      const tenantFilter = options.tenantId
        ? (() => {
            params.push(options.tenantId);
            return `AND tenant_id = $${params.length}`;
          })()
        : '';

      const dueCondition = options.ignoreBackoff
        ? `(status IN ('PENDING', 'FAILED') OR (status = 'PROCESSING' AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())))`
        : `((status IN ('PENDING', 'FAILED') AND next_attempt_at <= NOW()) OR (status = 'PROCESSING' AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())))`;

      params.push(limit);
      const limitParam = `$${params.length}`;

      const selected = await tx.query<OutboxRow>(
        `SELECT id, tenant_id, company_id, branch_id, event_type, event_version,
                source_module, correlation_id, causation_id, payload, metadata,
                status, attempts, max_attempts, occurred_at,
                (status = 'PROCESSING') AS was_expired_lease
         FROM integration.outbox_events
         WHERE ${dueCondition} ${tenantFilter}
         ORDER BY occurred_at ASC
         LIMIT ${limitParam}
         FOR UPDATE SKIP LOCKED`,
        params,
      );

      for (const row of selected.rows) {
        await tx.query(
          `UPDATE integration.outbox_events
           SET status = 'PROCESSING',
               lease_owner = $2,
               lease_token = $3,
               lease_expires_at = NOW() + ($4 || ' seconds')::interval
           WHERE id = $1`,
          [row.id, workerId, claimToken, String(leaseSeconds)],
        );
      }

      return selected.rows;
    };

    const rows = options.tenantId
      ? await this.db.withTenant(options.tenantId, claimQuery)
      : await this.db.withSystem(claimQuery);

    report.picked = rows.length;
    report.recoveredExpiredLeases = rows.filter((r) => Boolean(r.was_expired_lease)).length;

    if (report.recoveredExpiredLeases > 0) {
      globalMetrics.incCounter(
        'aether_outbox_leases_recovered_total',
        { worker_id: workerId },
        report.recoveredExpiredLeases,
      );
      this.logger.warn('Recovered stuck PROCESSING outbox events via expired lease', {
        workerId,
        recoveredExpiredLeases: report.recoveredExpiredLeases,
      });
    }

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
            // Re-verify fencing token inside transaction before executing side effects
            const leaseCheck = await tenantTx.query<{ lease_token: string | null }>(
              `SELECT lease_token FROM integration.outbox_events WHERE id = $1 AND tenant_id = $2`,
              [envelope.id, envelope.tenantId],
            );
            if (leaseCheck.rows[0]?.lease_token !== claimToken) {
              return 'STALE_FENCE' as const;
            }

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
          } else if (outcome === 'STALE_FENCE') {
            report.staleFenceAborts += 1;
            break;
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
        const finalized = await this.db.withTenant(envelope.tenantId, async (tx) => {
          const res = await tx.query(
            `UPDATE integration.outbox_events
             SET status = 'PUBLISHED',
                 published_at = NOW(),
                 last_error = NULL,
                 lease_owner = NULL,
                 lease_token = NULL,
                 lease_expires_at = NULL
             WHERE id = $1 AND tenant_id = $2 AND lease_token = $3`,
            [row.id, envelope.tenantId, claimToken],
          );
          return res.rowCount;
        });

        if (finalized > 0) {
          report.published += 1;
          globalMetrics.incCounter('aether_outbox_published_total', { event_type: envelope.type });
        } else {
          report.staleFenceAborts += 1;
        }
      } else {
        const nextAttempts = Number(row.attempts) + 1;
        const maxAttempts = Number(row.max_attempts);
        const combinedError = failures.map((f) => `[${f.consumerModule}] ${f.error}`).join('; ');

        if (nextAttempts >= maxAttempts) {
          const deadLettered = await this.db.withTenant(envelope.tenantId, async (tx) => {
            const upd = await tx.query(
              `UPDATE integration.outbox_events
               SET status = 'DEAD_LETTER',
                   attempts = $3,
                   last_error = $4,
                   lease_owner = NULL,
                   lease_token = NULL,
                   lease_expires_at = NULL
               WHERE id = $1 AND tenant_id = $2 AND lease_token = $5`,
              [row.id, envelope.tenantId, nextAttempts, combinedError, claimToken],
            );
            if (upd.rowCount === 0) return 0;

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
            return 1;
          });
          if (deadLettered > 0) {
            report.deadLettered += 1;
            globalMetrics.incCounter('aether_outbox_dlq_total', { event_type: envelope.type });
          } else {
            report.staleFenceAborts += 1;
          }
        } else {
          const backoffSeconds = Math.min(300, 2 ** nextAttempts);
          const retried = await this.db.withTenant(envelope.tenantId, async (tx) => {
            const upd = await tx.query(
              `UPDATE integration.outbox_events
               SET status = 'FAILED',
                   attempts = $3,
                   last_error = $4,
                   next_attempt_at = NOW() + ($5 || ' seconds')::interval,
                   lease_owner = NULL,
                   lease_token = NULL,
                   lease_expires_at = NULL
               WHERE id = $1 AND tenant_id = $2 AND lease_token = $6`,
              [row.id, envelope.tenantId, nextAttempts, combinedError, String(backoffSeconds), claimToken],
            );
            return upd.rowCount;
          });
          if (retried > 0) {
            report.retried += 1;
            globalMetrics.incCounter('aether_outbox_retried_total', { event_type: envelope.type });
          } else {
            report.staleFenceAborts += 1;
          }
        }
      }
    }

    return report;
  }

  async listDeadLetters(tenantId: string, limit = 50): Promise<
    Array<{
      id: string;
      outboxEventId: string;
      eventType: string;
      consumerModule: string;
      errorMessage: string;
      attempts: number;
      failedAt: string;
      replayedAt: string | null;
    }>
  > {
    const safeLimit = Math.min(100, Math.max(1, limit));
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        outbox_event_id: string;
        event_type: string;
        consumer_module: string;
        error_message: string;
        attempts: number;
        created_at: string | Date;
        replayed_at: string | Date | null;
      }>(
        `SELECT id, outbox_event_id, event_type, consumer_module, error_message, attempts, created_at, replayed_at
         FROM integration.dead_letter_events
         WHERE tenant_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [tenantId, safeLimit],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        outboxEventId: String(r.outbox_event_id),
        eventType: String(r.event_type),
        consumerModule: String(r.consumer_module),
        errorMessage: String(r.error_message),
        attempts: Number(r.attempts),
        failedAt: new Date(r.created_at).toISOString(),
        replayedAt: r.replayed_at ? new Date(r.replayed_at).toISOString() : null,
      }));
    });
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
        `UPDATE integration.dead_letter_events SET replayed_at = NOW() WHERE id = $1 AND tenant_id = $2`,
        [deadLetterId, tenantId],
      );
      await tx.query(
        `UPDATE integration.outbox_events
         SET status = 'PENDING',
             attempts = 0,
             next_attempt_at = NOW(),
             last_error = NULL,
             lease_owner = NULL,
             lease_token = NULL,
             lease_expires_at = NULL
         WHERE id = $1 AND tenant_id = $2`,
        [outboxId, tenantId],
      );
    });
  }

  async getStats(tenantId: string): Promise<{
    pending: number;
    processing: number;
    expiredLeases: number;
    published: number;
    failed: number;
    deadLetter: number;
    processedCount: number;
  }> {
    return this.db.withTenant(tenantId, async (tx) => {
      const [outbox, expiredRes, processed] = await Promise.all([
        tx.query<{ status: string; cnt: string }>(
          `SELECT status, COUNT(*)::text AS cnt
           FROM integration.outbox_events
           WHERE tenant_id = $1
           GROUP BY status`,
          [tenantId],
        ),
        tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
           FROM integration.outbox_events
           WHERE tenant_id = $1 AND status = 'PROCESSING' AND (lease_expires_at IS NULL OR lease_expires_at <= NOW())`,
          [tenantId],
        ),
        tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM integration.processed_events WHERE tenant_id = $1`,
          [tenantId],
        ),
      ]);
      const counts = new Map(outbox.rows.map((r) => [r.status, Number(r.cnt)]));
      return {
        pending: counts.get('PENDING') ?? 0,
        processing: counts.get('PROCESSING') ?? 0,
        expiredLeases: Number(expiredRes.rows[0]?.cnt ?? '0'),
        published: counts.get('PUBLISHED') ?? 0,
        failed: counts.get('FAILED') ?? 0,
        deadLetter: counts.get('DEAD_LETTER') ?? 0,
        processedCount: Number(processed.rows[0]?.cnt ?? '0'),
      };
    });
  }
}
