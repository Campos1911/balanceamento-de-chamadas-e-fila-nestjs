import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Logger } from '@nestjs/common';

async function bootstrapWorker() {
  const logger = new Logger('WorkerBootstrap');
  const app = await NestFactory.createApplicationContext(AppModule);
  
  logger.log('⚙️ Worker de background iniciado e escutando filas...');

  const gracefulShutdown = async (signal: string) => {
    logger.warn(`Recebido sinal ${signal}. Encerrando worker de forma graciosa...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

bootstrapWorker();
