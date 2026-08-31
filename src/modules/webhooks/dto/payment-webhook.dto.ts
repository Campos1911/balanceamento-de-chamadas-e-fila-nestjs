import {
  IsNotEmpty,
  IsString,
  IsNumber,
  IsPositive,
  IsEnum,
  IsObject,
  ValidateNested,
  IsEmail,
  IsOptional,
} from 'class-validator';
import { Type } from 'class-transformer';

export enum WebhookEventType {
  PAYMENT_SUCCEEDED = 'payment.succeeded',
  PAYMENT_FAILED = 'payment.failed',
  PAYMENT_REFUNDED = 'payment.refunded',
}

export class PaymentDataDto {
  @IsString()
  @IsNotEmpty()
  transactionId!: string;

  @IsNumber()
  @IsPositive()
  amountInCents!: number;

  @IsString()
  @IsNotEmpty()
  currency!: string;

  @IsEmail()
  customerEmail!: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}

export class PaymentWebhookDto {
  @IsString()
  @IsNotEmpty()
  eventId!: string;

  @IsEnum(WebhookEventType)
  eventType!: WebhookEventType;

  @IsNumber()
  timestamp!: number;

  @IsObject()
  @ValidateNested()
  @Type(() => PaymentDataDto)
  data!: PaymentDataDto;
}
