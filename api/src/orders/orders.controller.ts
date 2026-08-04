import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import type { Response } from 'express';

import { ZodValidationPipe } from '../common/http/zod-validation.pipe';
import { createOrderSchema, type CreateOrderRequest } from './dto/create-order.schema';
import type { OrderResponse } from './order-response.mapper';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  /**
   * 201 NOS DOIS CAMINHOS — criação e replay.
   *
   * O requisito diz que as duas requisições concorrentes recebem a mesma
   * resposta, e status faz parte da resposta. Devolver 200 no replay e 201 na
   * criação tornaria o resultado dependente de quem ganhou a corrida, que é
   * indeterminado por natureza. É também o comportamento de replay do Stripe.
   *
   * A única diferença é o header `Idempotent-Replay`, que é metadado sobre a
   * requisição e não conteúdo da reserva.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<OrderResponse> {
    const result = await this.ordersService.create(body);

    response.setHeader('Idempotent-Replay', String(result.replay));

    return result.response;
  }
}
