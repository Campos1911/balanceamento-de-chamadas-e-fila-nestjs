export const appConfig = () => ({
  port: parseInt(process.env.PORT || '3000', 10),
  instanceId: process.env.INSTANCE_ID || 'standalone',
  database: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASS || 'postgres123',
    name: process.env.DB_NAME || 'payments_engine',
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
  },
  webhook: {
    secret: process.env.WEBHOOK_SECRET || 'super_secret_hmac_key_12345',
  },
});
