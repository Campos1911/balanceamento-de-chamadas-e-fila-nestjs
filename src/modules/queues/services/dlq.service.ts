import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { QUEUES, JOBS } from '../queues.constants';
import { DatabaseService } from '../../../common/database/database.service';

@Injectable()
export class DlqService {
  private readonly logger = new Logger(DlqService.name);

  constructor(
    @InjectQueue(QUEUES.PAYMENT_WEBHOOKS)
    private readonly primaryQueue: Queue,
    @InjectQueue(QUEUES.PAYMENT_DLQ)
    private readonly dlqQueue: Queue,
    private readonly db: DatabaseService,
  ) {}

  async listDlqJobs(page = 1, limit = 20) {
    const start = (page - 1) * limit;
    const end = start + limit - 1;
    const jobs = await this.dlqQueue.getJobs(
      ['waiting', 'delayed', 'failed', 'completed'],
      start,
      end,
    );

    return {
      total: await this.dlqQueue.count(),
      page,
      limit,
      jobs: jobs.map((job) => ({
        jobId: job.id,
        name: job.name,
        data: job.data,
        failedReason: job.failedReason,
        attemptsMade: job.attemptsMade,
        timestamp: new Date(job.timestamp).toISOString(),
      })),
    };
  }

  async replayJob(jobId: string) {
    const job = await this.dlqQueue.getJob(jobId);
    if (!job) {
      throw new NotFoundException(`Job ${jobId} não encontrado na DLQ.`);
    }

    // Reinserir na fila principal
    const newJobId = `${job.data.eventId}_replay_${Date.now()}`;
    await this.primaryQueue.add(JOBS.PROCESS_PAYMENT, job.data, {
      jobId: newJobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });

    // Atualiza o status no PostgreSQL
    await this.db.query(
      `UPDATE webhook_events 
       SET status = 'PROCESSING', updated_at = CURRENT_TIMESTAMP 
       WHERE event_id = $1`,
      [job.data.eventId],
    );

    // Remove da DLQ
    await job.remove();

    this.logger.log(
      `🔄 Job ${jobId} (eventId: ${job.data.eventId}) reprocessado da DLQ para a fila principal como ${newJobId}`,
    );

    return {
      status: 'REPLAYED',
      originalJobId: jobId,
      newJobId,
      eventId: job.data.eventId,
    };
  }

  async replayAll() {
    const jobs = await this.dlqQueue.getJobs([
      'waiting',
      'delayed',
      'failed',
      'completed',
    ]);
    let replayedCount = 0;

    for (const job of jobs) {
      if (job) {
        await this.replayJob(job.id as string);
        replayedCount++;
      }
    }

    return {
      status: 'ALL_REPLAYED',
      replayedCount,
    };
  }
}
