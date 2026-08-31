export const QUEUES = {
  PAYMENT_WEBHOOKS: 'payment-webhooks',
  PAYMENT_DLQ: 'payment-webhooks-dlq',
} as const;

export const JOBS = {
  PROCESS_PAYMENT: 'process-payment',
} as const;
