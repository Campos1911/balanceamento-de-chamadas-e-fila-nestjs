import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller('health')
export class HealthController {
  constructor(private readonly configService: ConfigService) {}

  @Get()
  checkHealth() {
    return {
      status: 'UP',
      instanceId: this.configService.get<string>('instanceId', 'standalone'),
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    };
  }
}
