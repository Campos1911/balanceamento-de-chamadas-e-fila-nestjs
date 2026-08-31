import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { QUEUES, JOBS } from '../queues.constants';
import { PaymentWebhookDto } from '../../webhooks/dto/payment-webhook.dto';
import { PaymentsService } from '../../payments/payments.service';
import { RedisLockService } from '../../../common/redis/redis-lock.service';

@Processor(QUEUES.PAYMENT_WEBHOOKS)
export class PaymentWebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentWebhookProcessor.name);

  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly redisLockService: RedisLockService,
    @InjectQueue(QUEUES.PAYMENT_DLQ)
    private readonly dlqQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<PaymentWebhookDto, any, string>): Promise<any> {
    if (job.name !== JOBS.PROCESS_PAYMENT) {
      return;
    }

    const payload = job.data;
    const lockKey = `event:${payload.eventId}`;

    const lockToken = await this.redisLockService.acquireLock(lockKey, 15);
    if (!lockToken) {
      this.logger.warn(
        `[Concorrência Detectada] Evento ${payload.eventId} já sob processamento.`,
      );
      return { skipped: true, reason: 'CONCURRENT_PROCESSING_LOCKED' };
    }

    try {
      const result = await this.paymentsService.processWebhookEvent(
        payload,
        job.attemptsMade + 1,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `❌ [Falha Tentativa ${job.attemptsMade + 1}/${job.opts.attempts || 5}] Webhook ${payload.eventId}: ${error}`,
      );
      throw error;
    } finally {
      await this.redisLockService.releaseLock(lockKey, lockToken);
    }
  }

  @OnWorkerEvent('failed')
  async onJobFailed(job: Job<PaymentWebhookDto>, error: Error) {
    const maxAttempts = job.opts.attempts || 5;

    // Se esgotou todas as tentativas, move para a Dead Letter Queue (DLQ)
    if (job.attemptsMade >= maxAttempts) {
      this.logger.error(
        `🚨 [ESGOTADO] Job ${job.id} (eventId: ${job.data.eventId}) esgotou ${maxAttempts} tentativas. Movendo para a DLQ!`,
      );

      await this.dlqQueue.add(
        `dlq-${job.name}`,
        {
          ...job.data,
          failedReason: error.message,
          stackTrace: error.stack,
          originalJobId: job.id,
          exhaustedAt: new Date().toISOString(),
        },
        {
          jobId: `dlq_${job.data.eventId}`,
        },
      );

      await this.paymentsService.markAsDlq(
        job.data.eventId,
        error.message,
        job.attemptsMade,
      );
    }
  }
}
