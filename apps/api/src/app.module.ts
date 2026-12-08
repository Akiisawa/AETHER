import { Module, type DynamicModule } from '@nestjs/common';
import { AuthController } from './controllers/auth.controller.js';
import { CoreController } from './controllers/core.controller.js';
import { DashboardController } from './controllers/dashboard.controller.js';
import { DotConsoleController } from './controllers/dot-console.controller.js';
import { FinanceController } from './controllers/finance.controller.js';
import { HealthController } from './controllers/health.controller.js';
import { HrController } from './controllers/hr.controller.js';
import { InventoryController } from './controllers/inventory.controller.js';
import { ServiceOrdersController } from './controllers/service-orders.controller.js';
import { AETHER_PLATFORM, type AetherPlatform } from './platform.provider.js';
import { AetherAuthGuard, DotOperatorGuard } from './security/guards.js';

@Module({})
export class AppModule {
  static register(platform: AetherPlatform): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        CoreController,
        DashboardController,
        HrController,
        FinanceController,
        InventoryController,
        ServiceOrdersController,
        DotConsoleController,
      ],
      providers: [
        { provide: AETHER_PLATFORM, useValue: platform },
        AetherAuthGuard,
        DotOperatorGuard,
      ],
    };
  }
}
