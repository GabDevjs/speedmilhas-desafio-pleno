import type { INestApplication } from '@nestjs/common';

import {
  bootTestApp,
  futureDate,
  mockAdmin,
  postSearch,
  supplierResult,
} from './helpers';

/**
 * RF1 — resultado parcial e o teto de 6 segundos.
 *
 * Higiene que evita praticamente toda a intermitência aqui:
 *
 * 1. reset ANTES e DEPOIS de cada teste. O mock só tem reset global, então cada
 *    teste é responsável por partir de um estado limpo e devolvê-lo.
 * 2. Data única por teste. A chave do cache é (origem, destino, data); sem isso
 *    um teste receberia o resultado cacheado do anterior em vez de bater no
 *    fornecedor, e as asserções sobre comportamento não valeriam nada.
 * 3. NUNCA assertar sucesso do fornecedor B fora do teste que o força. Ele
 *    falha 20% das vezes por natureza — um `expect(status).toBe('complete')`
 *    solto quebraria uma vez a cada cinco execuções sem nenhum bug envolvido.
 */
describe('RF1 — busca agregada com resultado parcial', () => {
  let app: INestApplication;
  let port: number;

  beforeAll(async () => {
    const booted = await bootTestApp();

    app = booted.app;
    port = booted.port;
  });

  afterAll(async () => {
    await mockAdmin.reset();
    await app.close();
  });

  beforeEach(async () => {
    await mockAdmin.reset();
  });

  afterEach(async () => {
    await mockAdmin.reset();
  });

  it('responde dentro do teto de 6s mesmo com o fornecedor B em 8 segundos', async () => {
    // 8000ms é deliberadamente maior que o teto do requisito.
    await mockAdmin.forceSlow('supplier-b');

    const { status, body, elapsedMs } = await postSearch(port, {
      origin: 'GRU',
      destination: 'GIG',
      date: futureDate(31),
    });

    // O requisito, medido de fora: o tempo que o CLIENTE esperou.
    expect(elapsedMs).toBeLessThan(6000);

    expect(status).toBe(200);
    expect(body.status).toBe('partial');
    expect(supplierResult(body, 'B').status).toBe('timeout');

    // Parcial não é vazio: o que chegou de A e C continua servindo.
    expect(body.quotes.length).toBeGreaterThan(0);
    expect(body.quotes.some((quote) => quote.supplier === 'B')).toBe(false);
  });

  it('devolve resultado parcial quando um fornecedor falha, indicando quem respondeu', async () => {
    await mockAdmin.forceFail('supplier-b');

    const { status, body } = await postSearch(port, {
      origin: 'GRU',
      destination: 'SSA',
      date: futureDate(32),
    });

    expect(status).toBe(200);
    expect(body.status).toBe('partial');

    const b = supplierResult(body, 'B');
    expect(b.status).toBe('error');
    expect(b.message).toBeTruthy();

    // A e C responderam e suas ofertas estão lá.
    expect(supplierResult(body, 'A').status).toBe('ok');
    expect(body.quotes.length).toBeGreaterThan(0);
  });

  it('mantém a lista ordenada por milhas mesmo com resultado parcial', async () => {
    await mockAdmin.forceFail('supplier-b');

    const { body } = await postSearch(port, {
      origin: 'BSB',
      destination: 'GIG',
      date: futureDate(33),
    });

    const miles = body.quotes.map((quote) => quote.miles);

    expect(miles).toEqual([...miles].sort((a, b) => a - b));
  });

  it('devolve 503 com o envelope completo quando NENHUM fornecedor responde', async () => {
    await Promise.all([
      mockAdmin.forceFail('supplier-a'),
      mockAdmin.forceFail('supplier-b'),
      mockAdmin.forceFail('supplier-c'),
    ]);

    const { status, body } = await postSearch(port, {
      origin: 'GRU',
      destination: 'REC',
      date: futureDate(34),
    });

    expect(status).toBe(503);
    expect(body.status).toBe('unavailable');
    expect(body.quotes).toEqual([]);

    // O ponto: mesmo no 503, o front continua sabendo QUEM falhou e por quê.
    // Um erro genérico teria destruído essa informação.
    expect(body.suppliers).toHaveLength(3);
    body.suppliers.forEach((supplier) => {
      expect(supplier.status).toBe('error');
      expect(supplier.message).toBeTruthy();
    });
  });

  describe('as três sujeiras do fornecedor C', () => {
    it('`string`: coage price_miles em vez de descartar a oferta mais barata', async () => {
      await mockAdmin.forceDirty('supplier-c', 'string');

      const { body } = await postSearch(port, {
        origin: 'GRU',
        destination: 'CNF',
        date: futureDate(35),
      });

      const c = supplierResult(body, 'C');
      const cotacoesDeC = body.quotes.filter((quote) => quote.supplier === 'C');

      // Nada descartado: a sujeira atinge sempre a oferta mais barata, e
      // descartá-la seria perder justamente a melhor.
      expect(c.discarded).toBe(0);
      expect(cotacoesDeC.length).toBeGreaterThan(0);

      // Coagido para número — sem isso a ordenação compararia como string e
      // "17500" viria antes de 9000.
      cotacoesDeC.forEach((quote) => expect(typeof quote.miles).toBe('number'));
    });

    it('`null`: mantém a oferta visível com taxa nula e não reservável', async () => {
      await mockAdmin.forceDirty('supplier-c', 'null');

      const { body } = await postSearch(port, {
        origin: 'GRU',
        destination: 'POA',
        date: futureDate(36),
      });

      expect(supplierResult(body, 'C').discarded).toBe(0);

      const semTaxa = body.quotes.filter(
        (quote) => quote.supplier === 'C' && quote.taxesBrl === null,
      );

      expect(semTaxa).toHaveLength(1);
      // Aparece para comparação, mas não pode ser vendida: não sabemos o custo
      // total. Assumir zero seria mentir no preço.
      expect(semTaxa[0].bookable).toBe(false);
      expect(semTaxa[0].miles).toBeGreaterThan(0);
    });

    it('`empty`: lista vazia é resposta, não falha — e não vira aviso de parcial', async () => {
      await mockAdmin.forceDirty('supplier-c', 'empty');
      // Sem o B no caminho, o status global fica determinístico.
      await mockAdmin.forceFail('supplier-b');

      const { body } = await postSearch(port, {
        origin: 'GRU',
        destination: 'FOR',
        date: futureDate(37),
      });

      const c = supplierResult(body, 'C');

      expect(c.status).toBe('empty');
      expect(c.quotes).toBe(0);
      // O essencial: `empty` NÃO é `error`. Confundir os dois faria a tela
      // avisar que a lista está incompleta quando o fornecedor respondeu.
      expect(c.status).not.toBe('error');
    });
  });
});
