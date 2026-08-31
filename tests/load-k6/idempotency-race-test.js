import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 50,
  duration: '10s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost';

// Pool limitado de 10 IDs para forçar concorrência e duplicidade extrema
const FIXED_EVENT_IDS = Array.from({ length: 10 }, (_, i) => `concurrency_race_evt_00${i}`);

export default function () {
  const selectedEventId = FIXED_EVENT_IDS[Math.floor(Math.random() * FIXED_EVENT_IDS.length)];

  const payload = JSON.stringify({
    eventId: selectedEventId,
    eventType: 'payment.succeeded',
    timestamp: Date.now(),
    data: {
      transactionId: `tx_${selectedEventId}`,
      amountInCents: 99900,
      currency: 'BRL',
      customerEmail: 'race_test@empresa.com',
    },
  });

  const res = http.post(`${BASE_URL}/webhooks/payments`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });

  check(res, {
    'accepted 202': (r) => r.status === 202,
  });
}
