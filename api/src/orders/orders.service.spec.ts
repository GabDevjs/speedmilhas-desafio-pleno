import { ConflictException } from '@nestjs/common';

import type { PrismaService } from '../prisma/prisma.service';
import type { CreateOrderRequest } from './dto/create-order.schema';
import { OrdersService } from './orders.service';

/**
 * O teste de concorrência real (test/orders-idempotency.e2e-spec.ts) prova o
 * comportamento, mas NÃO garante que o caminho do P2002 tenha sido executado:
 * dependendo do escalonamento, as duas requisições podem resolver pelo fast
 * path do SELECT e o tratamento da violação nunca ser exercitado.
 *
 * Este teste fecha essa lacuna de forma determinística, com o Prisma mockado.
 */
describe('OrdersService — tratamento da violação de constraint', () => {
  const quote = {
    id: 'quote-1',
    searchId: 'search-1',
    supplier: 'A',
    carrier: 'GOL',
    carrierCode: 'G3',
    miles: 18500,
    taxesBrl: '75.51',
    currency: 'BRL',
    bookable: true,
    supplierIndex: 0,
    expiresAt: new Date(Date.now() + 600_000),
    createdAt: new Date(),
    // A busca vem junto da cotação em toda leitura do service: é dela que sai o
    // trecho da reserva. Sem isto o mock não representa o que o Prisma devolve.
    search: {
      id: 'search-1',
      origin: 'GRU',
      destination: 'GIG',
      departureDate: '2030-01-15',
      status: 'COMPLETE',
      elapsedMs: 0,
      cacheExpiresAt: null,
      createdAt: new Date(),
    },
  };

  const pedido: CreateOrderRequest = {
    quoteId: 'quote-1',
    idempotencyKey: 'chave-1',
    passenger: {
      name: 'Maria Silva',
      document: '12345678900',
      documentType: 'cpf',
      email: null,
    },
  };

  /** O erro que o Prisma levanta quando um índice único é violado. */
  const violacaoDeUnicidade = Object.assign(new Error('Unique constraint failed'), {
    code: 'P2002',
    meta: { target: ['idempotencyKey'] },
  });

  function buildService(overrides: {
    findUnique: jest.Mock;
    create: jest.Mock;
  }): OrdersService {
    const prisma = {
      order: { findUnique: overrides.findUnique, create: overrides.create },
      quote: { findUnique: jest.fn().mockResolvedValue(quote) },
    } as unknown as PrismaService;

    return new OrdersService(prisma);
  }

  it('perder a corrida no INSERT devolve a reserva vencedora como replay', async () => {
    const vencedora = {
      id: 'order-1',
      idempotencyKey: 'chave-1',
      // Hash do mesmo payload — é um replay legítimo, não um conflito.
      requestHash: '',
      quoteId: 'quote-1',
      passengerName: 'Maria Silva',
      passengerDocument: '12345678900',
      passengerEmail: null,
      miles: 18500,
      taxesBrl: '75.51',
      status: 'CONFIRMED',
      createdAt: new Date(),
      quote,
    };

    const findUnique = jest
      .fn()
      // 1ª chamada: o fast path não encontra nada (a outra ainda não commitou).
      .mockResolvedValueOnce(null)
      // 2ª chamada: depois do P2002, a vencedora já está visível.
      .mockImplementation(async () => vencedora);

    const create = jest.fn().mockRejectedValue(violacaoDeUnicidade);
    const service = buildService({ findUnique, create });

    // Calcula o hash real do pedido para simular um replay legítimo.
    vencedora.requestHash = (
      service as unknown as { hashRequest(r: CreateOrderRequest): string }
    ).hashRequest(pedido);

    const resultado = await service.create(pedido);

    expect(create).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledTimes(2);
    expect(resultado.replay).toBe(true);
    expect(resultado.response.id).toBe('order-1');
  });

  it('P2002 sem reserva correspondente significa que o assento já foi vendido', async () => {
    // A violação não foi na chave de idempotência (não há reserva com ela),
    // logo foi no unique de quoteId: outra chave tomou este assento.
    const findUnique = jest.fn().mockResolvedValue(null);
    const create = jest.fn().mockRejectedValue(violacaoDeUnicidade);

    const service = buildService({ findUnique, create });

    await expect(service.create(pedido)).rejects.toThrow(ConflictException);
    await expect(service.create(pedido)).rejects.toMatchObject({
      response: { code: 'QUOTE_ALREADY_BOOKED' },
    });
  });

  it('erro que não é violação de unicidade sobe sem ser mascarado', async () => {
    const falhaDeConexao = Object.assign(new Error('connection refused'), { code: 'P1001' });
    const findUnique = jest.fn().mockResolvedValue(null);
    const create = jest.fn().mockRejectedValue(falhaDeConexao);

    const service = buildService({ findUnique, create });

    // Tratar tudo como conflito esconderia uma queda de banco atrás de um 409.
    await expect(service.create(pedido)).rejects.toThrow('connection refused');
  });
});
