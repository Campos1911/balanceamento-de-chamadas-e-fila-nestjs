import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 5,
  duration: '10s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<30'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost';

export default function () {
  // Testa balanceamento pelo /health
  const healthRes = http.get(`${BASE_URL}/health`);
  check(healthRes, {
    'health status is 200': (r) => r.status === 200,
    'health returns UP': (r) => JSON.parse(r.body).status === 'UP',
  });

  // Envia webhook básico
  const payload = JSON.stringify({
    eventId: `smoke_evt_${__VU}_${__ITER}_${Date.now()}`,
    eventType: 'payment.succeeded',
    timestamp: Date.now(),
    data: {
      transactionId: `smoke_tx_${__VU}_${__ITER}_${Date.now()}`,
      amountInCents: 10000,
      currency: 'BRL',
      customerEmail: 'smoke@test.com',
    },
  });

  const res = http.post(`${BASE_URL}/webhooks/payments`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  check(res, {
    'webhook accepted (202)': (r) => r.status === 202,
  });

  sleep(0.5);
}
