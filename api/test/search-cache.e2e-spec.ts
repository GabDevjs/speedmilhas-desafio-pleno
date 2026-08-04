import type { INestApplication } from '@nestjs/common';

import type { PrismaService } from '../src/prisma/prisma.service';
import {
  bootTestApp,
  futureDate,
  limparBuscasDe,
  mockAdmin,
  postSearch,
  type SearchCall,
} from './helpers';

/**
 * Bônus — cache de buscas repetidas.
 *
 * A prova usa `stats.suppliers[x].calls`, NUNCA `ok`.
 *
 * O motivo é uma peculiaridade do mock: quando abortamos por timeout, ele não
 * é notificado (o sleep é um setTimeout puro, sem tratamento de desconexão) e
 * segue até o fim, incrementando `ok` para uma resposta que nunca recebemos.
 * Ou seja, `ok` mede o que o fornecedor fez, não o que nós pedimos. `calls`
 * incrementa na entrada do handler e é o número honesto.
 */
describe('Bônus — cache de buscas repetidas', () => {
  let app: INestApplication;
  let port: number;
  let prisma: PrismaService;

  /** Todas as datas que este arquivo usa — ver o beforeEach. */
  const DATAS = [
    ...Array.from({ length: 4 }, (_, i) => futureDate(60 + i)),
    ...Array.from({ length: 4 }, (_, i) => futureDate(70 + i)),
    ...Array.from({ length: 4 }, (_, i) => futureDate(90 + i)),
    futureDate(80),
    futureDate(120),
  ];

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
    // Cache frio garantido. Sem isto, rodar a suíte duas vezes dentro dos 60s
    // de TTL faria a "primeira" busca já ser um hit da rodada anterior.
    await limparBuscasDe(prisma, DATAS);
  });

  afterEach(async () => {
    await mockAdmin.reset();
  });

  /**
   * Só resultado COMPLETE é cacheável, e o fornecedor B falha 20% das vezes por
   * natureza — então uma primeira busca pode legitimamente sair parcial e não
   * cachear. Em vez de aceitar um teste que quebra uma vez a cada cinco, tenta
   * algumas datas até conseguir uma busca completa. Se nenhuma sair completa,
   * é a instabilidade do ambiente e não um bug: o teste diz isso claramente.
   */
  async function buscaCompleta(
    origin: string,
    destination: string,
    primeiroOffset: number,
  ): Promise<{ date: string; primeira: SearchCall }> {
    for (let tentativa = 0; tentativa < 4; tentativa += 1) {
      const date = futureDate(primeiroOffset + tentativa);
      const primeira = await postSearch(port, { origin, destination, date });

      if (primeira.body.status === 'complete') {
        return { date, primeira };
      }
    }

    throw new Error(
      'nenhuma das 4 tentativas saiu completa — o fornecedor B falhou em todas, ' +
        'o que é possível (20% cada) mas improvável; rode de novo',
    );
  }

  it('a segunda busca idêntica é servida do cache, sem tocar em nenhum fornecedor', async () => {
    const { date, primeira } = await buscaCompleta('GRU', 'GIG', 60);

    expect(primeira.body.cached).toBe(false);
    expect(primeira.body.cachedAt).toBeNull();

    const chamadasAntes = (await mockAdmin.stats()).suppliers;

    const segunda = await postSearch(port, { origin: 'GRU', destination: 'GIG', date });

    expect(segunda.body.cached).toBe(true);
    expect(segunda.body.cachedAt).not.toBeNull();

    // O cache devolve a busca ORIGINAL, não uma nova linha que a copia. É o que
    // permite à tela dizer "resultado de 12s atrás" com honestidade.
    expect(segunda.body.searchId).toBe(primeira.body.searchId);

    // A prova: nenhuma chamada nova a fornecedor nenhum.
    const chamadasDepois = (await mockAdmin.stats()).suppliers;
    for (const fornecedor of ['supplier-a', 'supplier-b', 'supplier-c']) {
      expect(chamadasDepois[fornecedor].calls).toBe(chamadasAntes[fornecedor].calls);
    }

    // E é rápido de um jeito que só o cache explica.
    expect(segunda.elapsedMs).toBeLessThan(500);
  });

  it('as cotações vindas do cache são as MESMAS linhas, então continuam reserváveis', async () => {
    const { date, primeira } = await buscaCompleta('BSB', 'SSA', 70);

    const segunda = await postSearch(port, { origin: 'BSB', destination: 'SSA', date });

    expect(segunda.body.cached).toBe(true);

    // Ids idênticos. É o que garante que um POST /orders com um quoteId vindo
    // de resposta cacheada funciona — se o cache devolvesse ids novos ou
    // sintéticos, a reserva daria 404.
    expect(segunda.body.quotes.map((quote) => quote.id)).toEqual(
      primeira.body.quotes.map((quote) => quote.id),
    );

    // O envelope de fornecedores da busca original é preservado, não inventado.
    expect(segunda.body.suppliers).toEqual(primeira.body.suppliers);
  });

  it('resultado parcial NÃO é cacheado — senão a recuperação do fornecedor ficaria escondida', async () => {
    await mockAdmin.forceFail('supplier-b');

    const date = futureDate(80);
    const query = { origin: 'GRU', destination: 'POA', date };

    const primeira = await postSearch(port, query);
    expect(primeira.body.status).toBe('partial');
    expect(primeira.body.cached).toBe(false);

    const chamadasAntes = (await mockAdmin.stats()).suppliers['supplier-a'].calls;

    const segunda = await postSearch(port, query);

    // Foi buscar de novo em vez de servir o parcial congelado.
    expect(segunda.body.cached).toBe(false);
    expect((await mockAdmin.stats()).suppliers['supplier-a'].calls).toBeGreaterThan(
      chamadasAntes,
    );
  });

  it('buscas diferentes não compartilham cache', async () => {
    const { date } = await buscaCompleta('GRU', 'CNF', 90);

    // Mesma rota, outra data.
    const outraData = await postSearch(port, {
      origin: 'GRU',
      destination: 'CNF',
      date: futureDate(120),
    });
    expect(outraData.body.cached).toBe(false);

    // Mesma data, outra rota.
    const outraRota = await postSearch(port, { origin: 'GIG', destination: 'CNF', date });
    expect(outraRota.body.cached).toBe(false);
  });
});
