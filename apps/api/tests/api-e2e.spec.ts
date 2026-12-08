import 'reflect-metadata';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Express } from 'express';
import { describe, expect, it } from 'vitest';
import { AetherDatabase } from '@aether/database';
import { AppModule } from '../dist/app.module.js';
import { createAetherPlatform } from '../dist/platform.provider.js';
import { seedDemoEnvironment } from '../dist/seed.js';
import { AetherExceptionFilter } from '../dist/security/exception-filter.js';
import { correlationAndRateLimitMiddleware } from '../dist/security/rate-limit.middleware.js';

/**
 * In-memory HTTP injector exercising the full Express + NestJS middleware,
 * guard, controller, and exception filter pipeline without opening TCP ports.
 */
async function injectHttp(
  expressApp: Express,
  opts: {
    method?: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<{ status: number; json: unknown; headers: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = opts.method ?? 'GET';
    req.url = opts.url;

    const rawBody = opts.body !== undefined ? Buffer.from(JSON.stringify(opts.body), 'utf8') : null;
    const normalizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      normalizedHeaders[k.toLowerCase()] = v;
    }
    if (rawBody) {
      normalizedHeaders['content-type'] = normalizedHeaders['content-type'] ?? 'application/json';
      normalizedHeaders['content-length'] = String(rawBody.length);
    }
    req.headers = normalizedHeaders;

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const out = (origEnd as (...a: unknown[]) => ServerResponse)(chunk, ...rest);
      const rawText = Buffer.concat(chunks).toString('utf8');
      let parsed: unknown = rawText;
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        parsed = rawText;
      }
      resolve({
        status: res.statusCode,
        json: parsed,
        headers: res.getHeaders() as Record<string, unknown>,
      });
      return out;
    }) as typeof res.end;

    expressApp(req as never, res as never, (err?: unknown) => {
      if (err) reject(err);
    });

    if (rawBody) {
      req.push(rawBody);
    }
    req.push(null);
  });
}

describe('@aether/api — Real NestJS HTTP End-to-End Pipeline & Security Guards', () => {
  it('serves health, OpenAPI docs, JWT Auth, Executive Dashboard, HR, Finance, ModuleActiveGuard, DOT Console, and blocks cross-tenant spoofing (403)', async () => {
    const db = new AetherDatabase({ driver: 'pglite', pgliteDataDir: 'memory://' });
    const platform = await createAetherPlatform({ db, enableInProcessRelay: false });
    await seedDemoEnvironment(platform);

    const app = await NestFactory.create(AppModule.register(platform), { logger: false });
    app.use(correlationAndRateLimitMiddleware);
    app.useGlobalFilters(new AetherExceptionFilter());

    const swaggerDoc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('AETHER ERP API').setVersion('1.0.0').addBearerAuth().build(),
    );
    SwaggerModule.setup('api/docs', app, swaggerDoc);
    await app.init();

    const expressApp = app.getHttpAdapter().getInstance() as Express;

    try {
      // 1. Health & OpenAPI Spec
      const healthRes = await injectHttp(expressApp, { url: '/api/v1/health' });
      expect(healthRes.status).toBe(200);
      expect((healthRes.json as Record<string, unknown>).product).toBe('AETHER');
      expect(healthRes.headers['x-correlation-id']).toBeTruthy();

      expect(Object.keys(swaggerDoc.paths).length).toBeGreaterThan(30);

      // 2. Enterprise User Login
      const loginRes = await injectHttp(expressApp, {
        method: 'POST',
        url: '/api/v1/auth/login',
        body: { email: 'admin@apexindustrial.com.br', password: 'Aether#2026!' },
      });
      expect(loginRes.status).toBe(201);
      const login = loginRes.json as { accessToken: string; user: { tenantId: string } };
      expect(login.accessToken).toBeTruthy();

      const authHeaders = {
        Authorization: `Bearer ${login.accessToken}`,
        'X-Tenant-Id': login.user.tenantId,
      };

      // 3. /auth/me + Company Context
      const meRes = await injectHttp(expressApp, { url: '/api/v1/auth/me', headers: authHeaders });
      expect(meRes.status).toBe(200);
      const me = meRes.json as {
        enabledModules: string[];
        organization: { companies: Array<{ id: string }> };
      };
      expect(me.enabledModules).toContain('dashboard');
      expect(me.enabledModules).toContain('human-resources');
      expect(me.enabledModules).toContain('finance');

      const companyId = me.organization.companies[0]!.id;
      const scopedHeaders = { ...authHeaders, 'X-Company-Id': companyId };

      // 4. Executive Dashboard Projection
      const dashRes = await injectHttp(expressApp, {
        url: `/api/v1/dashboard/executive?companyId=${companyId}&periodMonths=6`,
        headers: scopedHeaders,
      });
      expect(dashRes.status).toBe(200);
      const dash = dashRes.json as { metrics: unknown[]; charts: unknown[] };
      expect(dash.metrics.length).toBeGreaterThanOrEqual(5);
      expect(dash.charts.length).toBeGreaterThanOrEqual(2);

      // 5. HR & Finance endpoints
      const empsRes = await injectHttp(expressApp, {
        url: `/api/v1/hr/employees?companyId=${companyId}`,
        headers: scopedHeaders,
      });
      expect(empsRes.status).toBe(200);
      expect((empsRes.json as unknown[]).length).toBe(6);

      const dreRes = await injectHttp(expressApp, {
        url: `/api/v1/finance/dre?companyId=${companyId}&year=2026`,
        headers: scopedHeaders,
      });
      expect(dreRes.status).toBe(200);
      expect(Number((dreRes.json as { totalRevenue: string }).totalRevenue)).toBeGreaterThan(0);

      // 6. Security: Cross-tenant X-Tenant-Id spoofing MUST return 403 FORBIDDEN
      const spoofRes = await injectHttp(expressApp, {
        url: `/api/v1/hr/employees?companyId=${companyId}`,
        headers: {
          Authorization: `Bearer ${login.accessToken}`,
          'X-Tenant-Id': '00000000-0000-0000-0000-000000000999',
        },
      });
      expect(spoofRes.status).toBe(403);

      // 7. ModuleActiveGuard: Disabling Finance blocks Finance routes (403 MODULE_DISABLED) while HR stays 200
      const disableRes = await injectHttp(expressApp, {
        method: 'POST',
        url: '/api/v1/core/modules/finance/disable',
        headers: scopedHeaders,
      });
      expect(disableRes.status).toBe(201);

      const finBlocked = await injectHttp(expressApp, {
        url: `/api/v1/finance/payables?companyId=${companyId}`,
        headers: scopedHeaders,
      });
      expect(finBlocked.status).toBe(403);

      const hrStillOk = await injectHttp(expressApp, {
        url: `/api/v1/hr/employees?companyId=${companyId}`,
        headers: scopedHeaders,
      });
      expect(hrStillOk.status).toBe(200);

      // 7b. P0 HTTP security hardening assertions:
      // Reject header vs query companyId mismatch (403)
      const scopeMismatchRes = await injectHttp(expressApp, {
        url: `/api/v1/hr/employees?companyId=00000000-0000-0000-0000-000000000099`,
        headers: scopedHeaders,
      });
      expect(scopeMismatchRes.status).toBe(403);

      // Operational employee directory exposes ZERO CPF/phone/salary
      const directoryRes = await injectHttp(expressApp, {
        url: `/api/v1/hr/directory?companyId=${companyId}`,
        headers: scopedHeaders,
      });
      expect(directoryRes.status).toBe(200);
      const dirRows = directoryRes.json as Array<Record<string, unknown>>;
      expect(dirRows.length).toBeGreaterThanOrEqual(6);
      expect(dirRows[0]).not.toHaveProperty('documentNumber');
      expect(dirRows[0]).not.toHaveProperty('baseSalary');
      expect(dirRows[0]).not.toHaveProperty('phone');

      // Payroll rule versions endpoint exposes structured reference tables
      const rulesRes = await injectHttp(expressApp, {
        url: '/api/v1/hr/payroll-rules',
        headers: scopedHeaders,
      });
      expect(rulesRes.status).toBe(200);
      expect(
        (rulesRes.json as { builtinReferenceDrafts: Array<{ versionCode: string }> })
          .builtinReferenceDrafts.some((r) => r.versionCode === 'BR_CLT_2026_DRAFT'),
      ).toBe(true);

      // /api/v1/auth/sessions returns ONLY the authenticated holder's own sessions
      const camilaLogin = await injectHttp(expressApp, {
        method: 'POST',
        url: '/api/v1/auth/login',
        body: { email: 'camila.rh@apexindustrial.com.br', password: 'Aether#2026!' },
      });
      expect(camilaLogin.status).toBe(201);
      const camilaToken = (camilaLogin.json as { accessToken: string }).accessToken;
      const camilaSessions = await injectHttp(expressApp, {
        url: '/api/v1/auth/sessions',
        headers: { Authorization: `Bearer ${camilaToken}` },
      });
      expect(camilaSessions.status).toBe(200);
      const sessionEmails = (camilaSessions.json as Array<{ email: string }>).map((s) => s.email);
      expect(sessionEmails.length).toBeGreaterThanOrEqual(1);
      expect(sessionEmails.every((e) => e === 'camila.rh@apexindustrial.com.br')).toBe(true);

      // 8. Independent DOT Console authentication & tenant isolation
      const dotLoginRes = await injectHttp(expressApp, {
        method: 'POST',
        url: '/api/v1/dot/auth/login',
        body: { email: 'ops@dot.tech', password: 'DotConsole#2026!' },
      });
      expect(dotLoginRes.status).toBe(201);
      const dotToken = (dotLoginRes.json as { accessToken: string }).accessToken;

      const dotTenantsRes = await injectHttp(expressApp, {
        url: '/api/v1/dot/tenants',
        headers: { Authorization: `Bearer ${dotToken}` },
      });
      expect(dotTenantsRes.status).toBe(200);
      expect(
        (dotTenantsRes.json as Array<{ slug: string }>).some((t) => t.slug === 'apex-industrial'),
      ).toBe(true);

      // ERP user token MUST be rejected on DOT Console endpoints (401)
      const crossKindRes = await injectHttp(expressApp, {
        url: '/api/v1/dot/tenants',
        headers: { Authorization: `Bearer ${login.accessToken}` },
      });
      expect(crossKindRes.status).toBe(401);
    } finally {
      platform.stopBackgroundRelay();
      await app.close();
      await db.close();
    }
  });
});
