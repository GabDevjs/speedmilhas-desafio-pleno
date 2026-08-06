import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { ZodValidationPipe } from '../common/http/zod-validation.pipe';
import { createOrderSchema, type CreateOrderRequest } from './dto/create-order.schema';
import { listOrdersSchema, type ListOrdersQuery } from './dto/list-orders.schema';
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

  /**
   * `GET /orders?ids=a,b,c` — as reservas destes ids, e SÓ destas.
   *
   * Sem `ids`, devolve lista vazia. Não é descuido: sem autenticação, uma
   * listagem sem filtro entregaria nome e documento de todos os passageiros a
   * quem passasse por aqui. Exigir os ids faz do próprio id a credencial, e o
   * caminho do descuido (esquecer o parâmetro) passa a ser o inofensivo.
   *
   * Quem sabe quais são "as minhas" é o navegador que as criou — ver
   * `web/lib/reservas.ts`.
   */
  @Get()
  async list(
    @Query(new ZodValidationPipe(listOrdersSchema)) query: ListOrdersQuery,
  ): Promise<{ orders: OrderResponse[] }> {
    return { orders: await this.ordersService.findManyByIds(query.ids) };
  }
}
