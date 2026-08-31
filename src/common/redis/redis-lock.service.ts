import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisLockService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisLockService.name);
  private client: Redis;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit() {
    this.client = new Redis({
      host: this.configService.get<string>('redis.host', 'localhost'),
      port: this.configService.get<number>('redis.port', 6379),
      lazyConnect: true,
    });

    this.client.connect().catch((err) => {
      this.logger.error('Erro ao conectar cliente Redis de Locks:', err.message);
    });
  }

  async acquireLock(key: string, ttlSeconds = 10): Promise<string | null> {
    const lockToken = Math.random().toString(36).substring(2) + Date.now().toString(36);
    const lockKey = `lock:${key}`;
    
    // SET lockKey token NX EX ttl
    const acquired = await this.client.set(lockKey, lockToken, 'EX', ttlSeconds, 'NX');
    return acquired === 'OK' ? lockToken : null;
  }

  async releaseLock(key: string, token: string): Promise<boolean> {
    const lockKey = `lock:${key}`;
    // Lua script atômico para liberar o lock apenas se o token for idêntico
    const luaScript = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    const result = await this.client.eval(luaScript, 1, lockKey, token);
    return result === 1;
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
