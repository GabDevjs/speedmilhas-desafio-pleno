import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { PrismaService } from '../src/prisma/prisma.service';
import type { QuoteDetailResponse } from '../src/search/dto/quote-detail.types';
import { bootTestApp } from './helpers';

/**
 * `GET /quotes/:id` — o que sustenta a página de reserva.
 *
 * A página `/reservar/:quoteId` tem endereço próprio, então precisa carregar
 * sozinha: recarregar a aba ou colar o link em outro lugar não pode depender do
 * que estava na memória da tela de busca.
 *
 * As cotações são semeadas direto no banco, e não via POST /search, pelo mesmo
 * motivo do teste de idempotência: isto aqui é sobre leitura e estado, não sobre
 * busca. Depender do /search herdaria os 20% de falha do fornecedor B de graça.
 */
describe('Página de reserva — GET /quotes/:id', () => {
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

  async function seedQuote(
    overrides: { expiresAt?: Date; bookable?: boolean; taxesBrl?: string | null } = {},
  ): Promise<string> {
    const searchId = randomUUID();
    const quoteId = randomUUID();

    await prisma.search.create({
      data: {
        id: searchId,
        origin: 'GRU',
        destination: 'SSA',
        departureDate: '2030-03-20',
        status: 'COMPLETE',
        elapsedMs: 1200,
        cacheExpiresAt: null,
        quotes: {
          create: [
            {
              id: quoteId,
              supplier: 'A',
              carrier: 'LATAM',
              carrierCode: 'LA',
              miles: 21000,
              taxesBrl: overrides.taxesBrl === undefined ? '92.40' : overrides.taxesBrl,
              bookable: overrides.bookable ?? true,
              supplierIndex: 0,
              expiresAt: overrides.expiresAt ?? new Date(Date.now() + 600_000),
            },
          ],
        },
      },
    });

    searchIds.push(searchId);

    return quoteId;
  }

  const get = async (id: string): Promise<{ status: number; body: QuoteDetailResponse }> => {
    const response = await fetch(`http://localhost:${port}/quotes/${id}`);

    return { status: response.status, body: (await response.json()) as QuoteDetailResponse };
  };

  it('devolve a cotação com o contexto da busca que a gerou', async () => {
    const quoteId = await seedQuote();
    const { status, body } = await get(quoteId);

    expect(status).toBe(200);
    expect(body.quote.id).toBe(quoteId);
    expect(body.quote.miles).toBe(21000);
    expect(body.quote.taxesBrl).toBe(92.4);
    expect(body.availability).toBe('available');

    // A rota e a data vêm junto: sem elas a página não teria como dizer o que
    // está sendo reservado, e o cliente teria que carregá-las de outro lugar.
    expect(body.query).toEqual({
      origin: 'GRU',
      destination: 'SSA',
      date: '2030-03-20',
    });
  });

  /**
   * Expirada e sem taxa NÃO viram erro HTTP, e isso é o ponto do endpoint.
   *
   * A página quer mostrar a oferta de qualquer jeito — inclusive para explicar
   * por que não dá para reservá-la. Um 410 obrigaria a tela a inventar o que
   * exibir a partir de nada.
   */
  it('cotação vencida vem 200 com availability=expired', async () => {
    const quoteId = await seedQuote({ expiresAt: new Date(Date.now() - 1000) });
    const { status, body } = await get(quoteId);

    expect(status).toBe(200);
    expect(body.availability).toBe('expired');
    expect(body.quote.miles).toBe(21000);
  });

  it('cotação sem taxa vem 200 com availability=not_bookable', async () => {
    const quoteId = await seedQuote({ taxesBrl: null, bookable: false });
    const { status, body } = await get(quoteId);

    expect(status).toBe(200);
    expect(body.availability).toBe('not_bookable');
    expect(body.quote.taxesBrl).toBeNull();
  });

  it('depois de reservada, a mesma cotação passa a dizer already_booked', async () => {
    const quoteId = await seedQuote();

    expect((await get(quoteId)).body.availability).toBe('available');

    const reserva = await fetch(`http://localhost:${port}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quoteId,
        passageiro: { nome: 'Ana Lima' },
        idempotencyKey: `detail-${quoteId}`,
      }),
    });

    expect(reserva.status).toBe(201);
    expect((await get(quoteId)).body.availability).toBe('already_booked');
  });

  /**
   * "Já reservada" ganha de "expirada" quando as duas valem.
   *
   * O prazo deixou de importar no instante em que alguém tomou o assento —
   * mandar a pessoa refazer a busca por causa da validade esconderia o motivo
   * real de ela não conseguir aquela oferta.
   */
  it('reservada e vencida ao mesmo tempo reporta already_booked', async () => {
    const quoteId = await seedQuote();

    await fetch(`http://localhost:${port}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        quoteId,
        passageiro: { nome: 'Ana Lima' },
        idempotencyKey: `detail-vencida-${quoteId}`,
      }),
    });

    await prisma.quote.update({
      where: { id: quoteId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    expect((await get(quoteId)).body.availability).toBe('already_booked');
  });

  it('id inexistente devolve 404 com code estável', async () => {
    const response = await fetch(`http://localhost:${port}/quotes/${randomUUID()}`);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(404);
    expect(body.error.code).toBe('QUOTE_NOT_FOUND');
  });
});
