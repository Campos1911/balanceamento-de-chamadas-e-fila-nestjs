import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PaymentWebhookDto } from './dto/payment-webhook.dto';
import { QUEUES, JOBS } from '../queues/queues.constants';

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    @InjectQueue(QUEUES.PAYMENT_WEBHOOKS)
    private readonly paymentQueue: Queue,
  ) {}

  async enqueuePaymentEvent(dto: PaymentWebhookDto) {
    const startTime = Date.now();

    // Enfileira com jobId determinístico (impede jobs duplicados na mesma fila enquanto pendentes)
    const job = await this.paymentQueue.add(
      JOBS.PROCESS_PAYMENT,
      dto,
      {
        jobId: dto.eventId,
      },
    );

    const elapsedMs = Date.now() - startTime;
    this.logger.log(`[Webhook Enqueued] eventId=${dto.eventId} jobId=${job.id} (${elapsedMs}ms)`);

    return {
      status: 'ACCEPTED',
      eventId: dto.eventId,
      jobId: job.id,
      receivedAt: new Date().toISOString(),
    };
  }
}
