import { Injectable, CanActivate, ExecutionContext, UnauthorizedException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

@Injectable()
export class HmacSignatureGuard implements CanActivate {
  private readonly logger = new Logger(HmacSignatureGuard.name);

  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const signature = request.headers['x-signature'];
    const secret = this.configService.get<string>('webhook.secret', 'super_secret_hmac_key_12345');

    // Em ambiente de desenvolvimento/teste local, permite requisições sem signature se não enviada
    if (!signature && process.env.NODE_ENV !== 'production') {
      return true;
    }

    if (!signature) {
      this.logger.warn('Requisição de webhook rejeitada: Header x-signature ausente.');
      throw new UnauthorizedException('Missing x-signature header');
    }

    const payload = JSON.stringify(request.body);
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');

    const isValid = crypto.timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(expectedSignature)
    );

    if (!isValid) {
      this.logger.warn('Requisição de webhook rejeitada: Assinatura HMAC inválida.');
      throw new UnauthorizedException('Invalid HMAC signature');
    }

    return true;
  }
}
