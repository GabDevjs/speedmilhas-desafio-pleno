import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { PrismaService } from '../src/prisma/prisma.service';
import type { OrderResponse } from '../src/orders/order-response.mapper';
import { bootTestApp } from './helpers';

/**
 * `GET /orders?ids=` — o que sustenta a página "minhas reservas".
 *
 * O teste que mais importa aqui é o do parâmetro AUSENTE. Sem autenticação, uma
 * listagem sem filtro entregaria nome e documento de todo passageiro a quem
 * passasse pela URL — então o caminho do descuido precisa ser o inofensivo.
 */
describe('Minhas reservas — GET /orders', () => {
  let app: INestApplication;
  let port: number;
  let prisma: PrismaService;

  const searchIds: string[] = [];

  beforeAll(async () => {
    const booted = await bootTestApp();

    app = booted.app;
    port = booted.port;
    prisma = booted.prisma;
  });

  afterAll(async () => {
    await prisma.order.deleteMany({ where: { quote: { searchId: { in: searchIds } } } });
    await prisma.search.deleteMany({ where: { id: { in: searchIds } } });
    await app.close();
  });

  /** Semeia direto no banco: isto é sobre leitura, não sobre busca. */
  async function seedReserva(nome: string): Promise<string> {
    const searchId = randomUUID();
    const quoteId = randomUUID();

    await prisma.search.create({
      data: {
        id: searchId,
        origin: 'GRU',
        destination: 'CNF',
        departureDate: '2030-05-10',
        status: 'COMPLETE',
        elapsedMs: 900,
        cacheExpiresAt: null,
        quotes: {
          create: [
            {
              id: quoteId,
              supplier: 'B',
              carrier: 'GOL',
              carrierCode: 'G3',
              miles: 19500,
              taxesBrl: '64.20',
              supplierIndex: 0,
              expiresAt: new Date(Date.now() + 600_000),
            },
          ],
        },
      },
    });

    searchIds.push(searchId);

    const response = await fetch(`http://localhost:${port}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quoteId,
        passageiro: { nome, documento: '111.444.777-35', documentoTipo: 'cpf' },
        idempotencyKey: `lista-${quoteId}`,
      }),
    });

    return ((await response.json()) as OrderResponse).id;
  }

  const listar = async (
    query: string,
  ): Promise<{ status: number; orders: OrderResponse[] }> => {
    const response = await fetch(`http://localhost:${port}/orders${query}`);
    const body = (await response.json()) as { orders?: OrderResponse[] };

    return { status: response.status, orders: body.orders ?? [] };
  };

  /**
   * A ASSERÇÃO QUE MAIS IMPORTA DESTE ARQUIVO.
   *
   * O default habitual de uma listagem é "sem filtro = tudo". Aqui o filtro É a
   * autorização, então esquecê-lo não pode significar "me dê tudo" — mesmo
   * havendo reservas no banco, a resposta é vazia.
   */
  it('sem ids, devolve lista vazia em vez de todas as reservas', async () => {
    await seedReserva('Ana Lima');

    expect(await listar('')).toEqual({ status: 200, orders: [] });
    expect(await listar('?ids=')).toEqual({ status: 200, orders: [] });
  });

  it('devolve só as reservas pedidas', async () => {
    const meu = await seedReserva('Bruno Dias');
    const deOutro = await seedReserva('Carla Nunes');

    const { status, orders } = await listar(`?ids=${meu}`);

    expect(status).toBe(200);
    expect(orders).toHaveLength(1);
    expect(orders[0].id).toBe(meu);
    expect(orders.map((order) => order.id)).not.toContain(deOutro);
  });

  it('traz o trecho e o documento sem máscara', async () => {
    const id = await seedReserva('Diego Alves');
    const { orders } = await listar(`?ids=${id}`);

    // O trecho é o que faz a lista ser uma reserva e não um recibo de algo
    // indeterminado. Vem da busca que gerou a cotação.
    expect(orders[0].trecho).toEqual({
      origin: 'GRU',
      destination: 'CNF',
      date: '2030-05-10',
    });

    // Entrou "111.444.777-35" e saiu limpo: a máscara é da tela, e é a tela que
    // a reaplica usando o `documentoTipo`.
    expect(orders[0].passageiro.documento).toBe('11144477735');
    expect(orders[0].passageiro.documentoTipo).toBe('cpf');
  });

  it('mais recente primeiro', async () => {
    const primeira = await seedReserva('Elis Prado');
    const segunda = await seedReserva('Fabio Rocha');

    const { orders } = await listar(`?ids=${primeira},${segunda}`);

    expect(orders.map((order) => order.id)).toEqual([segunda, primeira]);
  });

  /** Registro local desatualizado é normal, não erro: o banco é a verdade. */
  it('ignora ids desconhecidos em vez de falhar', async () => {
    const id = await seedReserva('Gil Matos');
    const { status, orders } = await listar(`?ids=${id},${randomUUID()}`);

    expect(status).toBe(200);
    expect(orders.map((order) => order.id)).toEqual([id]);
  });

  it('recusa id malformado', async () => {
    const response = await fetch(`http://localhost:${port}/orders?ids=nao-e-uuid`);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });
});
