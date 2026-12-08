import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { AetherLogger } from '@aether/observability';
import { AetherError } from '@aether/validation';
import type { AetherRequest } from './guards.js';

@Catch()
export class AetherExceptionFilter implements ExceptionFilter {
  private readonly logger = new AetherLogger('aether-http-error');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AetherRequest>();
    const correlationId = req.correlationId ?? 'unknown';

    if (exception instanceof AetherError) {
      res.status(exception.statusCode).json({
        error: {
          code: exception.code,
          message: exception.message,
          details: exception.details,
          correlationId,
        },
      });
      return;
    }

    if (exception instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dados de entrada inválidos',
          details: exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          correlationId,
        },
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json({
        error: {
          code: `HTTP_${status}`,
          message: exception.message,
          correlationId,
        },
      });
      return;
    }

    this.logger.error('Unhandled API error', {
      correlationId,
      path: req.path,
      error: exception instanceof Error ? exception.message : String(exception),
    });

    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Erro interno inesperado. Consulte o identificador de correlação.',
        correlationId,
      },
    });
  }
}
