import type {
  DashboardWidgetProviderContract,
  ModuleSearchProviderContract,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import type { EventHandler, OutboxEventBus } from '@aether/event-bus';
import type { AetherLogger } from '@aether/observability';
import type { ExecutionContext } from '@aether/validation';
import type { ModuleManifest } from './manifest.js';

export interface AuditWriteInput {
  ctx: ExecutionContext;
  moduleId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  result?: 'SUCCESS' | 'FAILURE' | 'DENIED';
  justification?: string | null;
  source?: string;
}

export interface AuditWriterPort {
  recordInTransaction(tx: SqlClient, input: AuditWriteInput): Promise<void>;
  record(input: AuditWriteInput): Promise<void>;
}

export interface DocumentSequencePort {
  nextNumber(
    tx: SqlClient,
    input: { tenantId: string; companyId: string; sequenceKey: string; prefix: string; padding?: number },
  ): Promise<string>;
}

export interface CapabilityAccessorPort {
  register<T>(capabilityId: string, ownerModuleId: string, provider: T): void;
  resolve<T>(tenantId: string, capabilityId: string): Promise<T | null>;
}

export interface ModuleRegistrationContext {
  db: AetherDatabase;
  eventBus: OutboxEventBus;
  audit: AuditWriterPort;
  sequences: DocumentSequencePort;
  capabilities: CapabilityAccessorPort;
  logger: AetherLogger;
  registerWidgetProvider(provider: DashboardWidgetProviderContract): void;
  registerSearchProvider(provider: ModuleSearchProviderContract): void;
  subscribe<TPayload extends Record<string, unknown>>(
    eventType: string,
    handler: EventHandler<TPayload>,
  ): void;
}

export interface ModuleHealthStatus {
  moduleId: string;
  version: string;
  healthy: boolean;
  details?: string;
}

export interface AetherModuleDefinition {
  readonly manifest: ModuleManifest;
  register(context: ModuleRegistrationContext): Promise<void> | void;
  healthCheck?(db: AetherDatabase): Promise<ModuleHealthStatus>;
}

export function defineAetherModule(definition: AetherModuleDefinition): AetherModuleDefinition {
  return definition;
}
