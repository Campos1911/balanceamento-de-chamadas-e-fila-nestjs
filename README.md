<div align="center">

# ⚡ Motor Resiliente de Alta Vazão para Processamento de Webhooks de Pagamento

[![NestJS](https://img.shields.io/badge/NestJS-11.0-E0234E?style=for-the-badge&logo=nestjs&logoColor=white)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![BullMQ](https://img.shields.io/badge/BullMQ-5.6-CC292B?style=for-the-badge&logo=redis&logoColor=white)](https://bullmq.io/)
[![Redis](https://img.shields.io/badge/Redis-7.0-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16.0-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Nginx](https://img.shields.io/badge/Nginx-Load_Balancer-009639?style=for-the-badge&logo=nginx&logoColor=white)](https://nginx.org/)
[![Docker](https://img.shields.io/badge/Docker_Compose-Multi_Container-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)
[![k6](https://img.shields.io/badge/k6-Load_Testing-7D64FF?style=for-the-badge&logo=k6&logoColor=white)](https://k6.io/)

<p align="center">
  <strong>Estudo de Caso de Engenharia Backend:</strong> Ingestão desacoplada em alta concorrência, idempotência em duas camadas, recuperação de falhas via DLQ e balanceamento de carga L7.
</p>

</div>

---

## 📑 Sumário
1. [Contexto & O Desafio de Engenharia](#-1-contexto--o-desafio-de-engenharia)
2. [Topologia da Arquitetura](#-2-topologia-da-arquitetura)
3. [Decisões Arquiteturais & Engenharia de Detalhe](#-3-decisões-arquiteturais--engenharia-de-detalhe)
   - [A. Ingestão Ultrarrápida (Producer HTTP 202)](#a-ingestão-ultrarrápida-producer-http-202-accepted)
   - [B. Idempotência em Duas Camadas (Prevenção de Double-Charge)](#b-idempotência-em-duas-camadas-prevenção-de-double-charge)
   - [C. Resiliência: Exponential Backoff & Dead Letter Queue (DLQ)](#c-resiliência-exponential-backoff--dead-letter-queue-dlq)
   - [D. Segurança: Assinatura Criptográfica HMAC SHA-256](#d-segurança-validação-criptográfica-hmac-sha-256)
4. [Resultados de Benchmark & Testes de Carga (k6)](#-4-resultados-de-benchmark--testes-de-carga-k6)
   - [Cenário 1: Stress & Spike Test (80k requisições @ 500 VUs)](#cenário-1-stress--spike-test-rajada-extrema-de-concorrência)
   - [Cenário 2: Race Condition & Idempotency Test (18k requisições @ 50 VUs)](#cenário-2-race-condition--sustained-concurrency-test)
   - [Cenário 3: Verificação de Integridade Transacional no PostgreSQL](#cenário-3-verificação-de-integridade-transacional-no-postgresql)
5. [Análise de Gargalos & Trade-offs](#-5-análise-de-gargalos--trade-offs)
6. [Guia de Execução & Reprodução](#-6-guia-de-execução--reprodução)

---

## 🎯 1. Contexto & O Desafio de Engenharia

Em ecossistemas de pagamentos e e-commerce de grande porte (Black Friday, liquidações relâmpago, renovações em lote), os gateways de pagamento disparam rajadas imprevisíveis de notificações via **Webhooks**. 

### Os principais problemas em arquiteturas ingênuas:
1. **Gargalo de Conexões no Banco de Dados (DB Starvation):** Processar o webhook de forma síncrona abrindo transações no PostgreSQL bloqueia threads da API, esgota o pool de conexões e derruba o serviço sob rajadas (*Spikes*).
2. **Duplicação de Cobrança (Race Conditions & Double-Spending):** Gateways aplicam retentativas agressivas quando a rede oscila. Se duas requisições com o mesmo evento chegam no mesmo milissegundo, ocorrem condições de corrida onde clientes podem ser cobrados ou reembolsados duas vezes.
3. **Falhas Transitórias vs. Fatais:** Falhas momentâneas de rede não podem descartar dinheiro, mas também não podem bloquear a fila inteira em loops infinitos de erro (*Head-of-Line Blocking*).

---

## 🏛️ 2. Topologia da Arquitetura

O sistema foi desenhado sob o padrão **Producer-Consumer desacoplado**, 100% conteinerizado via Docker:

```
                               [ Gateway Externo / k6 Load Generator ]
                                                 │
                                                 │ (Rajada de Requisições HTTP POST)
                                                 ▼
                                     [ Nginx (Load Balancer) ]
                                    (Algoritmo: least_conn :80)
                                    ┌────────────┴────────────┐
                                    ▼                         ▼
                          [ API Webhook (api-1) ]   [ API Webhook (api-2) ]
                          (NestJS Producer :3000)   (NestJS Producer :3000)
                                    └────────────┬────────────┘
                                                 │
                                                 ├─► Resposta Imediata: HTTP 202 Accepted (< 30ms)
                                                 │   Job Enfileirado com jobId determinístico
                                                 ▼
                                     [ Redis 7 / BullMQ ]
                                 ┌───────────────┴───────────────┐
                                 ▼                               ▼
                      [ payment-webhooks Queue ]    [ payment-webhooks-dlq (DLQ) ]
                                 │                               ▲
                                 │ Consumo Assíncrono            │ (Após 5 falhas consecutivas)
                                 ▼                               │
                     [ Background Worker (Consumer) ]────────────┘
                     (NestJS Standalone Engine)
                                 │
                 ┌───────────────┴───────────────┐
                 ▼                               ▼
       [ Redis Lock (Fast-Check) ]      [ PostgreSQL 16 ]
       - SET lock:key NX EX 15          ├─ Transação ACID com Row-Level Lock
       - Liberação atômica via Lua       ├─ webhook_events (event_id UNIQUE)
                                        ├─ payments (external_reference UNIQUE)
                                        └─ audit_logs (Append-Only)
```

---

## 💡 3. Decisões Arquiteturais & Engenharia de Detalhe

### A. Ingestão Ultrarrápida (Producer HTTP `202 Accepted`)
* O controller HTTP atua como um **ingestor puro**. Nenhuma query no PostgreSQL ou chamada externa pesada é feita no ciclo da requisição HTTP.
* Valida a integridade do payload com DTOs tipados e enfileira o evento no **BullMQ** com `jobId: eventId`. 
* A resposta imediata **`202 Accepted`** libera o socket HTTP em milissegundos, permitindo que a API suporte milhares de requisições por segundo mesmo com poucos recursos de hardware.

### B. Idempotência em Duas Camadas (Prevenção de Double-Charge)

A consistência transacional e a proteção contra duplicações são garantidas através de uma estratégia em duas barreiras:

```
Requisição ──► [ Camada 1: Redis Lock ] ──► [ Camada 2: Postgres ACID ] ──► Sucesso
                     │                                │
                     ▼ (Lock ativo)                   ▼ (Status = PROCESSED)
                Descarta Job                    Ignora com Log
```

1. **Camada 1 — Memória & Lock Distribuído (Redis `SET NX EX`):**
   - Ao retirar o job da fila, o Worker adquire um lock atômico: `SET lock:event:<id> <token> EX 15 NX`.
   - Se outro worker tentar processar o mesmo ID concorrentemente, o lock é negado imediatamente, evitando processamento simultâneo em memória.
   - A liberação do lock utiliza **Lua Script** para garantir que o worker só delete o lock se o token ainda pertencer a ele (prevenindo que um lock expirado delete a chave de outro processo).

2. **Camada 2 — Banco Relacional & Bloqueio Transacional (PostgreSQL):**
   - Execução dentro de transação ACID com `SELECT ... FOR UPDATE` na tabela `webhook_events`.
   - Se o status for `PROCESSED`, a liquidação é abortada com log de auditoria idempotente.
   - Atualizações de saldo e status utilizam `INSERT INTO payments ... ON CONFLICT (external_reference) DO UPDATE`.
   - Registro de histórico na tabela imutável `audit_logs`.

### C. Resiliência: Exponential Backoff & Dead Letter Queue (DLQ)
* **Backoff Exponencial:** Para falhas transitórias (ex: oscilação de rede simulada com o email `fail.transient@retry.com`), o BullMQ aplica retries automáticos com atraso progressivo: `1s, 2s, 4s, 8s, 16s`.
* **Roteamento Automático para DLQ:** Se o evento atingir o limite máximo de 5 tentativas sem sucesso (simulado com `fail.fatal@dlq.com`), ele é automaticamente interceptado pelo listener de eventos do BullMQ, transferido para a fila `payment-webhooks-dlq` e marcado no PostgreSQL com status `DLQ` junto com o rastreamento do erro (`last_error`).
* **API Administrativa de Replay:**
  - `GET /admin/queues/dlq`: Inspeção de jobs com falha.
  - `POST /admin/queues/dlq/replay/:jobId`: Reenfileira um evento corrigido de volta para a fila principal.
  - `POST /admin/queues/dlq/replay-all`: Reenfileira todos os itens retidos em lote.

### D. Segurança: Validação Criptográfica HMAC SHA-256
Para simular a segurança dos gateways modernos (Stripe, Mercado Pago), as requisições podem ser assinadas via header `x-signature`, calculado através de:

```
Signature = HMAC-SHA256(JSON_PAYLOAD, WEBHOOK_SECRET)
```

A validação no NestJS utiliza `crypto.timingSafeEqual` para prevenir ataques de temporização (*Timing Attacks*).

---

## 📊 4. Resultados de Benchmark & Testes de Carga (k6)

Os testes foram executados utilizando o **Grafana k6** disparando rajadas de alta concorrência contra o cluster Nginx conteinerizado.

### Cenário 1: Stress & Spike Test (Rajada Extrema de Concorrência)
* **Configuração:** Ramp-up rápido até **500 Virtual Users (VUs)** simultâneos durante 35 segundos.
* **Objetivo:** Avaliar a capacidade de throughput, resiliência do balanceamento Nginx e taxa de aceitação sob estresse máximo.

```text
  █ TOTAL RESULTS 
    checks_total.......: 80957   2312.95/s
    checks_succeeded...: 100.00% 80957 out of 80957
    checks_failed......: 0.00%   0 out of 80957

    ✓ status is 202

    HTTP
    http_reqs......................: 80957  2312.95/s
    http_req_failed................: 0.00%  (0 erros em 80.957 requisições)
    http_req_duration..............: avg=93.11ms med=66.36ms p(90)=111.07ms p(95)=131.91ms

    EXECUTION
    vus............................: 500 max
    data_received..................: 31 MB (896 kB/s)
```

---

### Cenário 2: Race Condition & Sustained Concurrency Test
* **Configuração:** 50 VUs sustentados disparando continuamente requisições para validação de latência em regime fechado.
* **Objetivo:** Medir a latência p95 em condições de carga nominal sustentada e verificar se o lock distribuído lida com chamadas paralelas.

```text
  █ TOTAL RESULTS 
    checks_total.......: 18033   1798.96/s
    checks_succeeded...: 100.00% 18033 out of 18033
    checks_failed......: 0.00%   0 out of 18033

    ✓ accepted 202

    HTTP
    http_reqs......................: 18033  1798.96/s
    http_req_failed................: 0.00%
    http_req_duration..............: avg=27.48ms med=26.42ms p(90)=35.66ms p(95)=39.74ms max=214.48ms
```

---

### Cenário 3: Verificação de Integridade Transacional no PostgreSQL

Após a ingestão de dezenas de milhares de eventos concorrentes, o script de auditoria (`npm run verify:integrity`) confirmou a integridade física do banco de dados:

```text
🔍 Executando verificação de integridade no PostgreSQL...

📊 Status dos Webhooks Processados:
┌─────────┬─────────────┬────────┐
│ (index) │ status      │ count  │
├─────────┼─────────────┼────────┤
│ 0       │ 'PROCESSED' │ '4445' │
└─────────┴─────────────┴────────┘

✅ ZERO pagamentos duplicados detectados no banco!
🎉 IDEMPOTÊNCIA 100% COMPROVADA: Transações ACID garantiram consistência perfeita.
```

---

## 🔬 5. Análise de Gargalos & Trade-offs

| Decisão de Engenharia | Vantagem Obtida | Trade-off / Custo Aceito |
|---|---|---|
| **Resposta 202 Assíncrona** | Throughput acima de 2.300 req/s com latência de resposta baixa (< 40ms no p95 nominal). | O cliente não sabe imediatamente se o pagamento foi aprovado pelo gateway de destino (exige polling, websocket ou webhook de saída). |
| **BullMQ com Redis** | Estrutura de dados atômica em memória, suporte nativo a retries e DLQ. | A persistência depende da integridade do Redis (mitigado via persistência AOF habilitada no `docker-compose.yml`). |
| **Idempotência Dual (Redis + SQL)** | Elimina 100% de duplicações e *race conditions* sob rajadas de milissegundos. | Pequeno overhead adicional de CPU para escrita de chaves de lock com expiração TTL. |
| **Nginx Least Connections** | Distribuição homogênea entre instâncias da API sem sobrecarregar um único core. | Adiciona uma camada de proxy reverso na topologia de rede. |

---

## 🛠️ 6. Guia de Execução & Reprodução

### Pré-requisitos
* Docker e Docker Compose instalados.
* Node.js v20+ (opcional para rodar scripts locais).

### 1. Subir o Cluster Completo
```bash
# Sobe o Nginx, 2 instâncias da API, 1 Worker, Postgres e Redis
docker compose up --build -d

# Validar containers rodando
docker compose ps
```

### 2. Validar o Balanceamento de Carga do Nginx
```bash
curl http://localhost/health
# Chamadas subsequentes alternam o instanceId:
# {"status":"UP","instanceId":"api-1", ...}
# {"status":"UP","instanceId":"api-2", ...}
```

### 3. Executar os Testes de Carga com k6 (Via Docker)
```bash
# 1. Teste de Estresse e Spike (500 VUs)
npm run test:load:docker:stress

# 2. Teste de Concorrência & Idempotência (50 VUs)
npm run test:load:docker:race

# 3. Auditoria de Integridade no PostgreSQL
npm run verify:integrity
```

### 4. Simulação de Cenários de Falha e DLQ
```bash
# Cenário A: Falha transitória (Dispara 2 retries e tem sucesso na 3ª)
curl -X POST http://localhost/webhooks/payments \
  -H "Content-Type: application/json" \
  -d '{"eventId":"evt_retry_01","eventType":"payment.succeeded","timestamp":1711800000,"data":{"transactionId":"tx_retry_01","amountInCents":10000,"currency":"BRL","customerEmail":"fail.transient@retry.com"}}'

# Cenário B: Falha fatal (Esgota 5 tentativas e é movido para a DLQ)
curl -X POST http://localhost/webhooks/payments \
  -H "Content-Type: application/json" \
  -d '{"eventId":"evt_dlq_01","eventType":"payment.succeeded","timestamp":1711800000,"data":{"transactionId":"tx_fatal_01","amountInCents":25000,"currency":"BRL","customerEmail":"fail.fatal@dlq.com"}}'

# Listar itens retidos na DLQ
curl http://localhost/admin/queues/dlq

# Reprocessar job da DLQ
curl -X POST http://localhost/admin/queues/dlq/replay/dlq_evt_dlq_01
```

---

## 👤 Autor

Projeto arquitetado e desenvolvido por **Anthoni** como estudo de caso de engenharia de software para sistemas de pagamentos de alta escala.

---

## 📄 Licença

Distribuído sob a licença [MIT](LICENSE).
