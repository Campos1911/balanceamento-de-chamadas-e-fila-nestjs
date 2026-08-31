import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { QUEUES } from './queues.constants';
import { PaymentWebhookProcessor } from './processors/payment-webhook.processor';
import { DlqService } from './services/dlq.service';
import { DlqController } from './controllers/dlq.controller';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get<string>('redis.host', 'localhost'),
          port: configService.get<number>('redis.port', 6379),
        },
        defaultJobOptions: {
          attempts: 5,
          backoff: {
            type: 'exponential',
            delay: 1000,
          },
          removeOnComplete: {
            age: 3600,
            count: 1000,
          },
          removeOnFail: false,
        },
      }),
    }),
    BullModule.registerQueue(
      { name: QUEUES.PAYMENT_WEBHOOKS },
      { name: QUEUES.PAYMENT_DLQ },
    ),
    PaymentsModule,
  ],
  controllers: [DlqController],
  providers: [PaymentWebhookProcessor, DlqService],
  exports: [BullModule, DlqService],
})
export class QueuesModule {}
