import { Controller, Post, Body, HttpCode, HttpStatus, UseGuards } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';
import { PaymentWebhookDto } from './dto/payment-webhook.dto';
import { HmacSignatureGuard } from '../../common/guards/hmac-signature.guard';

@Controller('webhooks')
@UseGuards(HmacSignatureGuard)
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post('payments')
  @HttpCode(HttpStatus.ACCEPTED)
  async handlePaymentWebhook(@Body() payload: PaymentWebhookDto) {
    return this.webhooksService.enqueuePaymentEvent(payload);
  }
}
