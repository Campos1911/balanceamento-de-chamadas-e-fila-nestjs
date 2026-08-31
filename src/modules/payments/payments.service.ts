import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../common/database/database.service';
import {
  PaymentWebhookDto,
  WebhookEventType,
} from '../webhooks/dto/payment-webhook.dto';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(private readonly db: DatabaseService) {}

  async processWebhookEvent(
    dto: PaymentWebhookDto,
    attempt = 1,
  ): Promise<{ processed: boolean; reason?: string }> {
    // 🧪 Simulação de Falhas para Testes de Resiliência
    if (dto.data.customerEmail === 'fail.transient@retry.com' && attempt < 3) {
      this.logger.warn(
        `⚠️ [Simulação Falha Transitória] Tentativa ${attempt} falhou por timeout simulado de gateway externo.`,
      );
      throw new Error('GATEWAY_TIMEOUT_TRANSIENT_ERROR');
    }

    if (dto.data.customerEmail === 'fail.fatal@dlq.com') {
      this.logger.error(
        `🛑 [Simulação Falha Fatal] Erro irrecuperável forçado para envio à DLQ.`,
      );
      throw new Error('FATAL_UNRECOVERABLE_GATEWAY_ERROR');
    }

    return this.db.withTransaction(async (client) => {
      // 1. Checagem de Idempotência no PostgreSQL
      const existingEvent = await client.query(
        'SELECT id, status FROM webhook_events WHERE event_id = $1 FOR UPDATE',
        [dto.eventId],
      );

      if (existingEvent.rows.length > 0) {
        const event = existingEvent.rows[0];
        if (event.status === 'PROCESSED') {
          this.logger.warn(
            `[Idempotência Ativada] Evento ${dto.eventId} já foi processado anteriormente. Ignorando duplicação.`,
          );
          return { processed: false, reason: 'ALREADY_PROCESSED' };
        }
      } else {
        await client.query(
          `INSERT INTO webhook_events (event_id, event_type, payload, status, attempts)
           VALUES ($1, $2, $3, 'PROCESSING', $4)`,
          [dto.eventId, dto.eventType, JSON.stringify(dto), attempt],
        );
      }

      // 2. Mapeamento de Status do Pagamento
      let paymentStatus = 'PROCESSED';
      if (dto.eventType === WebhookEventType.PAYMENT_FAILED) {
        paymentStatus = 'FAILED';
      } else if (dto.eventType === WebhookEventType.PAYMENT_REFUNDED) {
        paymentStatus = 'REFUNDED';
      }

      // 3. Upsert do Pagamento
      const paymentResult = await client.query(
        `INSERT INTO payments (external_reference, amount_cents, currency, status, customer_email, updated_at)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
         ON CONFLICT (external_reference) 
         DO UPDATE SET 
           status = EXCLUDED.status,
           amount_cents = EXCLUDED.amount_cents,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id, status`,
        [
          dto.data.transactionId,
          dto.data.amountInCents,
          dto.data.currency,
          paymentStatus,
          dto.data.customerEmail,
        ],
      );

      const payment = paymentResult.rows[0];

      // 4. Inserção de Log de Auditoria
      await client.query(
        `INSERT INTO audit_logs (event_id, action, details)
         VALUES ($1, $2, $3)`,
        [
          dto.eventId,
          `PAYMENT_STATUS_UPDATED_TO_${paymentStatus}`,
          JSON.stringify({
            paymentId: payment.id,
            transactionId: dto.data.transactionId,
            amountInCents: dto.data.amountInCents,
          }),
        ],
      );

      // 5. Atualização do Status do Webhook para 'PROCESSED'
      await client.query(
        `UPDATE webhook_events 
         SET status = 'PROCESSED', attempts = $2, updated_at = CURRENT_TIMESTAMP 
         WHERE event_id = $1`,
        [dto.eventId, attempt],
      );

      this.logger.log(
        `✅ [Pagamento Liquidado] Evento: ${dto.eventId} | Transação: ${dto.data.transactionId} | Status: ${paymentStatus}`,
      );
      return { processed: true };
    });
  }

  async markAsDlq(eventId: string, error: string, attempts: number) {
    try {
      await this.db.query(
        `UPDATE webhook_events 
         SET status = 'DLQ', last_error = $2, attempts = $3, updated_at = CURRENT_TIMESTAMP 
         WHERE event_id = $1`,
        [eventId, error, attempts],
      );
    } catch (err) {
      this.logger.error(
        `Erro ao atualizar webhook para status DLQ no banco: ${err}`,
      );
    }
  }
}
