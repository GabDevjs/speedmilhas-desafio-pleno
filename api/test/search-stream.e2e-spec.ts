import type { INestApplication } from '@nestjs/common';

import type { PrismaService } from '../src/prisma/prisma.service';
import type { SearchResponse } from '../src/search/dto/search-response.types';
import type { StreamQuote } from '../src/search/dto/search-stream.types';
import {
  bootTestApp,
  futureDate,
  lerStream,
  limparBuscasDe,
  mockAdmin,
  postSearch,
  type StreamEvent,
} from './helpers';

/**
 * Canal incremental — GET /search/stream.
 *
 * O que estes testes protegem, em uma frase: as ofertas podem aparecer antes do
 * fim da busca SEM que isso crie uma janela em que elas não são reserváveis.
 *
 * A mesma higiene anti-flaky do search-partial vale aqui: reset do mock antes E
 * depois (só existe reset global), data própria por teste (a chave de cache é
 * origem+destino+data), e nunca assertar sucesso do fornecedor B fora do teste
 * que o força — ele falha 20% das vezes por natureza.
 */
describe('Canal incremental — GET /search/stream', () => {
  let app: INestApplication;
  let port: number;
  let prisma: PrismaService;

  const DATAS = Array.from({ length: 7 }, (_, i) => futureDate(200 + i));

  beforeAll(async () => {
    const booted = await bootTestApp();

    app = booted.app;
    port = booted.port;
    prisma = booted.prisma;
  });

  afterAll(async () => {
    await mockAdmin.reset();
    await limparBuscasDe(prisma, DATAS);
    await app.close();
  });

  beforeEach(async () => {
    await mockAdmin.reset();
    await limparBuscasDe(prisma, DATAS);
  });

  afterEach(async () => {
    await mockAdmin.reset();
  });

  const quotesDe = (evento: StreamEvent): StreamQuote[] =>
    (evento.data as { quotes: StreamQuote[] }).quotes;

  it('emite ofertas antes do done, e o done é sempre o último evento', async () => {
    const date = futureDate(200);
    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });

    const done = eventos.filter((evento) => evento.type === 'done');
    const ofertas = eventos.filter((evento) => evento.type === 'ofertas');

    expect(done).toHaveLength(1);
    expect(eventos[eventos.length - 1].type).toBe('done');
    expect(ofertas.length).toBeGreaterThan(0);

    // O ponto do endpoint: alguma oferta chegou ANTES do fechamento.
    expect(ofertas[0].at).toBeLessThan(done[0].at);
  });

  it('o progresso conta fornecedores sem revelar qual nem por quê', async () => {
    const date = futureDate(201);
    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });

    const progresso = eventos
      .filter((evento) => evento.type === 'progresso')
      .map((evento) => evento.data as { concluidos: number; total: number });

    // Um por fornecedor, contando de 1 até o total — inclusive os que falharam.
    expect(progresso).toHaveLength(3);
    expect(progresso.map((p) => p.concluidos)).toEqual([1, 2, 3]);
    expect(progresso.every((p) => p.total === 3)).toBe(true);

    // A GARANTIA ESTRUTURAL: nenhum evento anterior ao `done` carrega código,
    // status ou mensagem de fornecedor. O cliente não pode exibir uma falha de
    // infraestrutura porque nunca a recebe.
    const antesDoDone = eventos.filter((evento) => evento.type !== 'done');
    const texto = JSON.stringify(antesDoDone.map((evento) => evento.data));

    expect(texto).not.toMatch(/timeout|rate_limited|Fornecedor [ABC]|"status"/);
  });

  /**
   * O TESTE QUE JUSTIFICA A PERSISTÊNCIA INCREMENTAL.
   *
   * Mostrar a oferta cedo só vale se ela já for reservável. Com o fornecedor B
   * lento, o stream fica aberto ~4,5s: reservamos no primeiro lote e provamos
   * pelo relógio que a reserva fechou ANTES do `done`. Na versão que gravava
   * tudo no fim, este POST /orders devolveria 404.
   */
  it('uma oferta emitida no meio da busca já é reservável', async () => {
    const date = futureDate(202);

    await mockAdmin.forceSlow('b');

    let reserva: { status: number; at: number } | null = null;

    const eventos = await lerStream(
      port,
      { origin: 'GRU', destination: 'GIG', date },
      async (evento) => {
        if (evento.type !== 'ofertas' || reserva) {
          return;
        }

        const quote = quotesDe(evento).find((candidata) => candidata.bookable);

        if (!quote) {
          return;
        }

        const response = await fetch(`http://localhost:${port}/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            quoteId: quote.id,
            passageiro: { nome: 'Maria Souza', documento: '123.456.789-00' },
            idempotencyKey: `stream-${date}-${quote.id}`,
          }),
        });

        reserva = { status: response.status, at: Date.now() };
      },
    );

    const done = eventos.find((evento) => evento.type === 'done');

    expect(reserva).not.toBeNull();
    expect(reserva!.status).toBe(201);
    expect(reserva!.at).toBeLessThan(done!.at);
  });

  /**
   * O invariante que sustenta a tela: o que foi mostrado em parcelas é
   * EXATAMENTE o que o envelope final contém — nem uma oferta a mais, nem uma a
   * menos. Se divergisse, a lista daria um salto no fim da busca.
   *
   * Note que a asserção não depende do fornecedor B: vale igual numa busca
   * completa e numa parcial, então não herda os 20% de falha dele.
   */
  it('as ofertas emitidas em parcelas são exatamente as do envelope final', async () => {
    const date = futureDate(203);
    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });
    const done = eventos[eventos.length - 1].data as SearchResponse;

    const emitidas = eventos
      .filter((evento) => evento.type === 'ofertas')
      .flatMap((evento) => quotesDe(evento).map((quote) => quote.id));

    expect([...emitidas].sort()).toEqual([...done.quotes.map((q) => q.id)].sort());

    // E o `done` chega na ordenação total que o cliente precisa reproduzir a
    // cada lote: milhas, depois taxa (sem taxa vai para o fim), depois origem.
    const chaves = done.quotes.map((quote) => [
      quote.miles,
      quote.taxesBrl ?? Number.POSITIVE_INFINITY,
    ]);

    expect(chaves).toEqual([...chaves].sort((a, b) => a[0] - b[0] || a[1] - b[1]));

    // `supplierIndex` vive só nos lotes incrementais — é o que o cliente usa
    // para desempatar. O `done` é o envelope agregado, sem o campo extra.
    const primeiroLote = quotesDe(eventos.find((evento) => evento.type === 'ofertas')!);

    expect(primeiroLote[0]).toHaveProperty('supplierIndex');
    expect(done.quotes[0]).not.toHaveProperty('supplierIndex');
  });

  it('uma busca completa via stream alimenta o cache do POST /search', async () => {
    const date = futureDate(206);
    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });
    const done = eventos[eventos.length - 1].data as SearchResponse;

    if (done.status !== 'complete') {
      // Só COMPLETE é cacheável e o B falha 20% das vezes por natureza. Sem
      // esta guarda o teste quebraria uma vez a cada cinco por um motivo que
      // não é bug — a mesma razão do helper `buscaCompleta` no search-cache.
      return;
    }

    const posterior = await postSearch(port, { origin: 'GRU', destination: 'GIG', date });

    expect(posterior.body.cached).toBe(true);
    expect(posterior.body.searchId).toBe(done.searchId);
    expect(posterior.body.quotes.map((quote) => quote.id)).toEqual(
      done.quotes.map((quote) => quote.id),
    );
    expect(posterior.body.quotes[0]).not.toHaveProperty('supplierIndex');
  });

  it('um acerto de cache fecha em um único done, sem lotes intermediários', async () => {
    const date = futureDate(204);

    const primeira = await postSearch(port, { origin: 'GRU', destination: 'GIG', date });

    if (primeira.body.status !== 'complete') {
      // Só resultado completo entra no cache; se o B falhou, não há o que testar.
      return;
    }

    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });
    const done = eventos[eventos.length - 1].data as SearchResponse;

    expect(eventos).toHaveLength(1);
    expect(eventos[0].type).toBe('done');
    expect(done.cached).toBe(true);
  });

  it('com os três fornecedores fora, o done vem unavailable e nada vaza antes', async () => {
    const date = futureDate(205);

    await mockAdmin.forceFail('a');
    await mockAdmin.forceFail('b');
    await mockAdmin.forceFail('c');

    const eventos = await lerStream(port, { origin: 'GRU', destination: 'GIG', date });
    const done = eventos[eventos.length - 1].data as SearchResponse;

    expect(done.status).toBe('unavailable');
    expect(done.quotes).toEqual([]);

    // Nenhum lote de ofertas — mas o progresso continua andando até 3/3, para a
    // tela poder mostrar uma barra que fecha em vez de travar no meio.
    expect(eventos.filter((evento) => evento.type === 'ofertas')).toHaveLength(0);
    expect(eventos.filter((evento) => evento.type === 'progresso')).toHaveLength(3);
  });
});
