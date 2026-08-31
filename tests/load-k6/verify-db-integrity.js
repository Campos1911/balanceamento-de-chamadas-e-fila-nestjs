const { Pool } = require('pg');

async function runIntegrityCheck() {
  console.log('🔍 Executando verificação de integridade no PostgreSQL...');

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres123',
    database: process.env.DB_NAME || 'payments_engine',
  });

  try {
    // 1. Total de Webhooks Recebidos vs Processados
    const webhookStats = await pool.query(`
      SELECT status, COUNT(*) as count 
      FROM webhook_events 
      GROUP BY status;
    `);
    console.log('📊 Status dos Webhooks Processados:');
    console.table(webhookStats.rows);

    // 2. Verificar se existem pagamentos duplicados por external_reference
    const duplicatePayments = await pool.query(`
      SELECT external_reference, COUNT(*) as count
      FROM payments
      GROUP BY external_reference
      HAVING COUNT(*) > 1;
    `);

    if (duplicatePayments.rows.length === 0) {
      console.log('✅ ZERO pagamentos duplicados detectados no banco!');
    } else {
      console.error(
        '❌ ATENÇÃO: Pagamentos duplicados encontrados:',
        duplicatePayments.rows,
      );
    }

    // 3. Verificar o teste de concorrência dos 10 IDs fixos
    const raceEvents = await pool.query(`
      SELECT event_id, status, attempts 
      FROM webhook_events 
      WHERE event_id LIKE 'concurrency_race_evt_%'
      ORDER BY event_id;
    `);

    console.log('\n🏁 Resultado dos eventos do teste de concorrência:');
    console.table(raceEvents.rows);

    const totalRacePayments = await pool.query(`
      SELECT COUNT(*) as total 
      FROM payments 
      WHERE external_reference LIKE 'tx_concurrency_race_evt_%';
    `);

    console.log(
      `🎯 Total de pagamentos liquidados para os 10 eventos concorrentes: ${totalRacePayments.rows[0].total}/10`,
    );

    if (
      parseInt(totalRacePayments.rows[0].total, 10) === raceEvents.rows.length
    ) {
      console.log(
        '🎉 IDEMPOTÊNCIA 100% COMPROVADA: Cada evento gerou exatamente 1 pagamento!',
      );
    }
  } catch (error) {
    console.error('Erro na verificação:', error.message);
  } finally {
    await pool.end();
  }
}

runIntegrityCheck();
