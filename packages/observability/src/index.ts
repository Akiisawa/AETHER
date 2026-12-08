import { AsyncLocalStorage } from 'node:async_hooks';
import { uuidv7 } from '@aether/validation';

export interface TraceContext {
  correlationId: string;
  tenantId?: string;
  actorUserId?: string;
  module?: string;
}

const traceStorage = new AsyncLocalStorage<TraceContext>();

export function runWithTraceContext<T>(ctx: Partial<TraceContext>, fn: () => T): T {
  const parent = traceStorage.getStore();
  const merged: TraceContext = {
    correlationId: ctx.correlationId ?? parent?.correlationId ?? uuidv7(),
    tenantId: ctx.tenantId ?? parent?.tenantId,
    actorUserId: ctx.actorUserId ?? parent?.actorUserId,
    module: ctx.module ?? parent?.module,
  };
  return traceStorage.run(merged, fn);
}

export function getTraceContext(): TraceContext | undefined {
  return traceStorage.getStore();
}

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'token',
  'accesstoken',
  'refreshtoken',
  'refresh_token',
  'secret',
  'totpsecret',
  'authorization',
  'cookie',
  'privatekey',
  'private_key',
  'apikey',
  'api_key',
]);

export function redactSensitiveData(input: unknown, depth = 0): unknown {
  if (depth > 8 || input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSensitiveData(value, depth + 1);
      }
    }
    return out;
  }
  return input;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export class AetherLogger {
  private readonly service: string;
  private readonly minLevel: LogLevel;

  constructor(service: string, minLevel?: LogLevel) {
    this.service = service;
    const envLevel = (process.env.LOG_LEVEL ?? 'info').toLowerCase() as LogLevel;
    this.minLevel = minLevel ?? (LEVEL_WEIGHT[envLevel] ? envLevel : 'info');
  }

  private emit(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) {
      return;
    }
    if (process.env.VITEST && level === 'debug') {
      return;
    }
    const ctx = traceStorage.getStore();
    const record = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      correlationId: ctx?.correlationId,
      tenantId: ctx?.tenantId,
      actorUserId: ctx?.actorUserId,
      module: ctx?.module,
      message,
      ...(meta ? (redactSensitiveData(meta) as Record<string, unknown>) : {}),
    };
    const serialized = JSON.stringify(record);
    if (level === 'error') {
      process.stderr.write(`${serialized}\n`);
    } else if (!process.env.VITEST || process.env.AETHER_LOG_IN_TESTS === 'true') {
      process.stdout.write(`${serialized}\n`);
    }
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.emit('debug', message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.emit('info', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.emit('warn', message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.emit('error', message, meta);
  }
}

export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();

  private key(name: string, labels?: Record<string, string>): string {
    if (!labels || Object.keys(labels).length === 0) {
      return name;
    }
    const serialized = Object.entries(labels)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}="${v.replace(/"/g, '\\"')}"`)
      .join(',');
    return `${name}{${serialized}}`;
  }

  incCounter(name: string, labels?: Record<string, string>, delta = 1): void {
    const k = this.key(name, labels);
    this.counters.set(k, (this.counters.get(k) ?? 0) + delta);
  }

  setGauge(name: string, value: number, labels?: Record<string, string>): void {
    this.gauges.set(this.key(name, labels), value);
  }

  renderPrometheus(): string {
    const lines: string[] = [
      '# HELP aether_info AETHER platform build metadata',
      '# TYPE aether_info gauge',
      'aether_info{version="1.0.0",vendor="DOT"} 1',
    ];
    for (const [k, v] of this.counters.entries()) {
      lines.push(`${k} ${v}`);
    }
    for (const [k, v] of this.gauges.entries()) {
      lines.push(`${k} ${v}`);
    }
    return `${lines.join('\n')}\n`;
  }
}

export const globalMetrics = new MetricsRegistry();
