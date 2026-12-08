import type { NextFunction, Response } from 'express';
import { globalMetrics, runWithTraceContext } from '@aether/observability';
import { uuidv7 } from '@aether/validation';
import type { AetherRequest } from './guards.js';

const buckets = new Map<string, { count: number; resetAt: number }>();

export function correlationAndRateLimitMiddleware(
  req: AetherRequest,
  res: Response,
  next: NextFunction,
): void {
  const incomingCorr = req.headers['x-correlation-id'];
  const correlationId =
    typeof incomingCorr === 'string' && incomingCorr.length >= 4 ? incomingCorr : uuidv7();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);

  const isAuthLogin = req.path.includes('/auth/login');
  const limit = isAuthLogin ? 25 : 400;
  const windowMs = 60_000;
  const key = `${req.ip ?? 'local'}:${isAuthLogin ? 'auth' : 'api'}`;
  const now = Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
  } else {
    bucket.count += 1;
    if (bucket.count > limit) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Limite de requisições excedido. Aguarde antes de tentar novamente.',
          correlationId,
        },
      });
      return;
    }
  }

  res.on('finish', () => {
    globalMetrics.incCounter('aether_http_requests_total', {
      method: req.method,
      status: String(res.statusCode),
    });
  });

  runWithTraceContext({ correlationId }, () => next());
}
