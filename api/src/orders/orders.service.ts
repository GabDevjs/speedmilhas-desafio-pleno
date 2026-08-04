import {
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';

import type { Order, Quote } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateOrderRequest } from './dto/create-order.schema';
import { toOrderResponse, type OrderResponse } from './order-response.mapper';

export interface CreateOrderResult {
  response: OrderResponse;
  /** true = a reserva já existia; a resposta é uma reprodução da original. */
  replay: boolean;
}

/** O que o Prisma devolve numa violação de constraint única. */
interface UniqueViolation {
  code: string;
  meta?: { target?: unknown };
}

function isUniqueViolation(error: unknown): error is UniqueViolation {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(request: CreateOrderRequest): Promise<CreateOrderResult> {
    const requestHash = this.hashRequest(request);

    // ── FAST PATH ────────────────────────────────────────────────────────────
    // Vem ANTES de validar a cotação, e isso é proposital: um replay que chega
    // depois de a cotação expirar precisa devolver a reserva original, não 410.
    // A reserva já foi feita; a validade da cotação já não é assunto dele.
    const existing = await this.findExisting(request.idempotencyKey);

    if (existing) {
      return this.replayOf(existing, requestHash);
    }

    const quote = await this.prisma.quote.findUnique({ where: { id: request.quoteId } });

    if (!quote) {
      throw new NotFoundException({
        code: 'QUOTE_NOT_FOUND',
        message: 'Cotação não encontrada. Faça uma nova busca.',
      });
    }

    if (quote.expiresAt.getTime() <= Date.now()) {
      throw new GoneException({
        code: 'QUOTE_EXPIRED',
        message: 'Cotação expirada. Faça uma nova busca.',
      });
    }

    if (!quote.bookable || quote.taxesBrl === null) {
      throw new UnprocessableEntityException({
        code: 'QUOTE_NOT_BOOKABLE',
        message:
          'Esta cotação não pode ser reservada: o fornecedor não informou a taxa. ' +
          'Escolha outra opção ou refaça a busca.',
      });
    }

    return this.insert(request, requestHash, quote);
  }

  /**
   * INSERT-primeiro, tratando a violação. NÃO advisory lock, NÃO SELECT FOR
   * UPDATE, NÃO isolamento serializável: o índice único em idempotencyKey já É
   * o lock, e é o único mecanismo que funciona entre instâncias sem infra extra.
   *
   * O caso interessante — a segunda requisição chegar ANTES de a primeira
   * commitar — é resolvido pelo próprio Postgres: ele não devolve erro na hora,
   * ele BLOQUEIA no tuple lock do índice até a primeira transação resolver. Se
   * a primeira tivesse dado rollback, este INSERT teria sucedido e a reserva
   * continuaria única. Não existe janela — e é por isso que READ COMMITTED
   * (o default) basta: a correção vem da constraint, não do nível de isolamento.
   *
   * O create NÃO pode estar dentro de um $transaction interativo: se o INSERT
   * falha com a transação aberta, ela entra em estado abortado e o SELECT
   * seguinte morreria com "current transaction is aborted".
   */
  private async insert(
    request: CreateOrderRequest,
    requestHash: string,
    quote: Quote,
  ): Promise<CreateOrderResult> {
    try {
      const order = await this.prisma.order.create({
        data: {
          id: randomUUID(),
          idempotencyKey: request.idempotencyKey,
          requestHash,
          quoteId: quote.id,
          passengerName: request.passenger.name as string,
          passengerDocument: request.passenger.document,
          passengerEmail: request.passenger.email,
          miles: quote.miles,
          taxesBrl: quote.taxesBrl as never,
        },
      });

      this.logger.log(`reserva ${order.id} criada para a cotação ${quote.id}`);

      return { response: toOrderResponse(order, quote), replay: false };
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }

      // Perdemos a corrida. Qual constraint estourou? Em vez de interpretar o
      // meta.target (cujo formato varia), perguntamos ao banco: se existe uma
      // reserva com esta chave, foi a de idempotência.
      const winner = await this.findExisting(request.idempotencyKey);

      if (winner) {
        return this.replayOf(winner, requestHash);
      }

      // Não foi a chave de idempotência, então foi o unique de quoteId: outra
      // reserva, com outra chave, já tomou este assento.
      throw new ConflictException({
        code: 'QUOTE_ALREADY_BOOKED',
        message: 'Esta cotação já foi reservada.',
      });
    }
  }

  private async findExisting(
    idempotencyKey: string,
  ): Promise<(Order & { quote: Quote }) | null> {
    return this.prisma.order.findUnique({
      where: { idempotencyKey },
      include: { quote: true },
    });
  }

  /**
   * Mesma chave com corpo diferente é erro do cliente, não replay: devolver a
   * reserva antiga faria parecer que o novo pedido foi aceito, quando não foi.
   */
  private replayOf(order: Order & { quote: Quote }, requestHash: string): CreateOrderResult {
    if (order.requestHash !== requestHash) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_CONFLICT',
        message:
          'Esta idempotencyKey já foi usada com outro conteúdo. ' +
          'Use uma chave nova para uma reserva diferente.',
      });
    }

    return { response: toOrderResponse(order, order.quote), replay: true };
  }

  /**
   * Impressão digital do pedido. JSON.stringify com as chaves em ordem fixa —
   * a ordem de inserção do objeto é a do literal abaixo, então o hash não muda
   * conforme o cliente ordenar o corpo dele.
   */
  private hashRequest(request: CreateOrderRequest): string {
    const canonical = JSON.stringify({
      quoteId: request.quoteId,
      name: request.passenger.name,
      document: request.passenger.document,
      email: request.passenger.email,
    });

    return createHash('sha256').update(canonical).digest('hex');
  }
}
