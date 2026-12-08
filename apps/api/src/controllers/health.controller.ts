import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { globalMetrics } from '@aether/observability';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';

@ApiTags('Health & Observability')
@Controller('api/v1')
export class HealthController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  @Get('health')
  liveness() {
    return {
      status: 'ok',
      product: 'AETHER',
      vendor: 'DOT — Design, Operação e Tecnologia',
      coreVersion: this.platform.core.moduleEngine.coreVersion,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('health/ready')
  async readiness() {
    const db = await this.platform.db.healthCheck();
    return {
      status: db.ok ? 'ready' : 'degraded',
      db,
      modulesInstalled: this.platform.core.moduleEngine.listRegisteredManifests().map((m) => ({
        id: m.id,
        version: m.version,
      })),
    };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  metrics(): string {
    return globalMetrics.renderPrometheus();
  }
}
