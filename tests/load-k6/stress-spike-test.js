import http from 'k6/http';
import { check } from 'k6';

export const options = {
  stages: [
    { duration: '5s', target: 50 },    // Aquecimento rápido
    { duration: '15s', target: 250 },  // Rajada alta (Spike)
    { duration: '10s', target: 500 },  // Carga máxima simultânea
    { duration: '5s', target: 0 },     // Desaceleração
  ],
  thresholds: {
    http_req_failed: ['rate<0.001'],    // Menos de 0.1% de falhas
    http_req_duration: ['p(95)<25'],    // 95% das respostas abaixo de 25ms
    http_req_duration: ['p(99)<60'],    // 99% das respostas abaixo de 60ms
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost';

export default function () {
  const uniqueId = `evt_${__VU}_${__ITER}_${Date.now()}_${Math.random().toString(36).substring(7)}`;

  const payload = JSON.stringify({
    eventId: uniqueId,
    eventType: 'payment.succeeded',
    timestamp: Date.now(),
    data: {
      transactionId: `tx_${uniqueId}`,
      amountInCents: Math.floor(Math.random() * 50000) + 1000,
      currency: 'BRL',
      customerEmail: `user_${__VU}@stress-test.com`,
    },
  });

  const res = http.post(`${BASE_URL}/webhooks/payments`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  check(res, {
    'status is 202': (r) => r.status === 202,
  });
}
