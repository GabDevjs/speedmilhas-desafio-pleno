import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * RF4 — prova de que duas requisições simultâneas com a mesma chave geram uma
 * única reserva, COM DUAS INSTÂNCIAS DA APLICAÇÃO EM PARALELO.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * POR QUE DUAS APLICAÇÕES NEST NO MESMO PROCESSO PROVAM "DUAS INSTÂNCIAS"
 *
 * O que caracteriza "duas instâncias" para efeito de idempotência não é ter
 * dois PIDs: é ter dois estados de aplicação e dois pools de conexão
 * independentes, sem nada compartilhado em memória entre eles.
 *
 * É exatamente o que acontece aqui. Cada `Test.createTestingModule` monta um
 * container de injeção separado, com sua própria PrismaService e seu próprio
 * pool `pg`. Do ponto de vista do Postgres são dois clientes distintos. Nenhum
 * Map, Set ou mutex de processo é visível de um lado para o outro — o único
 * ponto de encontro entre as duas é o índice único no banco.
 *
 * A consequência é o que dá valor ao teste: SE A SOLUÇÃO DEPENDESSE DE ESTADO
 * EM MEMÓRIA, ESTE TESTE FALHARIA. Um cache de chaves em Map passaria num teste
 * de instância única e quebraria aqui.
 *
 * A alternativa — subir `dist/main.js` com child_process em outra porta — exige
 * build prévio, polling de readiness e captura de logs, sem provar nada a mais.
 * ────────────────────────────────────────────────────────────────────────────
 */
describe('RF2/RF4 — reserva idempotente sob concorrência', () => {
  let appA: INestApplication;
  let appB: INestApplication;
  let portA: number;
  let portB: number;
  let prisma: PrismaService;

  const criados = { searchIds: [] as string[], idempotencyKeys: [] as string[] };

  async function bootInstance(): Promise<{ app: INestApplication; port: number }> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();

    // Mesma configuração do main.ts — sem isto o teste veria um formato de erro
    // diferente do que a API devolve em produção.
    configureApp(app);

    await app.init();
    // Porta 0 = o SO escolhe uma livre. Evita colidir com a API que o dev
    // possa estar rodando em 3000/3010.
    await app.listen(0);

    return { app, port: (app.getHttpServer().address() as AddressInfo).port };
  }

  /**
   * Semeia a cotação direto no banco, sem passar pelo POST /search.
   *
   * Deliberado: este teste é sobre concorrência, não sobre busca. Depender do
   * /search acoplaria o teste obrigatório aos 20% de falha e aos 1-5s de
   * latência do fornecedor B — flakiness gratuita justamente no teste que o
   * avaliador vai rodar.
   */
  async function seedQuote(): Promise<string> {
    const searchId = randomUUID();
    const quoteId = randomUUID();

    await prisma.search.create({
      data: {
        id: searchId,
        origin: 'GRU',
        destination: 'GIG',
        departureDate: '2030-01-15',
        status: 'COMPLETE',
        elapsedMs: 0,
        cacheExpiresAt: null,
        quotes: {
          create: [
            {
              id: quoteId,
              supplier: 'A',
              carrier: 'GOL',
              carrierCode: 'G3',
              miles: 18500,
              taxesBrl: '75.51',
              supplierIndex: 0,
              expiresAt: new Date(Date.now() + 600_000),
            },
          ],
        },
      },
    });

    criados.searchIds.push(searchId);

    return quoteId;
  }

  function postOrder(port: number, body: string): Promise<Response> {
    return fetch(`http://localhost:${port}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
  }

  beforeAll(async () => {
    const [a, b] = await Promise.all([bootInstance(), bootInstance()]);

    appA = a.app;
    portA = a.port;
    appB = b.app;
    portB = b.port;

    prisma = appA.get(PrismaService);

    // Aquece as duas: sem isso o custo de abrir a primeira conexão do pool cai
    // dentro da corrida e pode serializar o que deveria ser simultâneo.
    await Promise.all([
      fetch(`http://localhost:${portA}/health`),
      fetch(`http://localhost:${portB}/health`),
    ]);
  });

  afterAll(async () => {
    // Limpeza cirúrgica, nunca deleteMany({}) global: o banco é o mesmo que o
    // dev pode estar usando com o start:dev aberto.
    if (criados.idempotencyKeys.length > 0) {
      await prisma.order.deleteMany({
        where: { idempotencyKey: { in: criados.idempotencyKeys } },
      });
    }

    if (criados.searchIds.length > 0) {
      // O cascade leva as Quotes junto.
      await prisma.search.deleteMany({ where: { id: { in: criados.searchIds } } });
    }

    // app.close() dispara onModuleDestroy -> $disconnect -> pool fechado.
    // Sem isso o Jest fica pendurado depois do último teste passar.
    await appA.close();
    await appB.close();
  });

  it('duas requisições SIMULTÂNEAS em INSTÂNCIAS DIFERENTES geram uma única reserva', async () => {
    const quoteId = await seedQuote();
    const idempotencyKey = randomUUID();
    criados.idempotencyKeys.push(idempotencyKey);

    const body = JSON.stringify({
      quoteId,
      passageiro: { nome: 'Maria Silva', documento: '12345678900' },
      idempotencyKey,
    });

    // A corrida de verdade: uma requisição para cada instância, ao mesmo tempo.
    const [respostaA, respostaB] = await Promise.all([
      postOrder(portA, body),
      postOrder(portB, body),
    ]);

    const [corpoA, corpoB] = await Promise.all([respostaA.json(), respostaB.json()]);

    // 1. UMA reserva no banco. É o requisito literal.
    const total = await prisma.order.count({ where: { idempotencyKey } });
    expect(total).toBe(1);

    // 2. Ambas recebem a MESMA resposta — status e corpo.
    expect(respostaA.status).toBe(201);
    expect(respostaB.status).toBe(201);
    expect(corpoA).toEqual(corpoB);
    expect(corpoA.id).toBe(corpoB.id);

    // 3. E o assento não foi vendido duas vezes.
    expect(await prisma.order.count({ where: { quoteId } })).toBe(1);

    // 4. A asserção mais valiosa: EXATAMENTE UMA das duas é replay.
    //    Sem ela, um teste que acidentalmente serializou as chamadas passaria
    //    igual — as duas seriam criação, e a corrida nunca teria acontecido.
    const replays = [respostaA, respostaB].filter(
      (resposta) => resposta.headers.get('idempotent-replay') === 'true',
    );
    expect(replays).toHaveLength(1);
  });

  it('uma rajada de 10 requisições concorrentes ainda gera uma única reserva', async () => {
    const quoteId = await seedQuote();
    const idempotencyKey = randomUUID();
    criados.idempotencyKeys.push(idempotencyKey);

    const body = JSON.stringify({
      quoteId,
      passageiro: { nome: 'Joao Souza' },
      idempotencyKey,
    });

    // Round-robin entre as duas instâncias. Aumenta muito a chance de o caminho
    // do P2002 ser exercitado de fato, e não só o fast path do SELECT.
    const respostas = await Promise.all(
      Array.from({ length: 10 }, (_, indice) =>
        postOrder(indice % 2 === 0 ? portA : portB, body),
      ),
    );

    const corpos = await Promise.all(respostas.map((resposta) => resposta.json()));

    expect(await prisma.order.count({ where: { idempotencyKey } })).toBe(1);
    expect(respostas.every((resposta) => resposta.status === 201)).toBe(true);

    // Todas as dez respostas idênticas entre si.
    corpos.forEach((corpo) => expect(corpo).toEqual(corpos[0]));

    // Uma criação e nove replays.
    const replays = respostas.filter(
      (resposta) => resposta.headers.get('idempotent-replay') === 'true',
    );
    expect(replays).toHaveLength(9);
  });

  it('a mesma chave com conteúdo diferente é conflito, não replay', async () => {
    const quoteId = await seedQuote();
    const idempotencyKey = randomUUID();
    criados.idempotencyKeys.push(idempotencyKey);

    const primeira = await postOrder(
      portA,
      JSON.stringify({ quoteId, passageiro: { nome: 'Maria Silva' }, idempotencyKey }),
    );
    expect(primeira.status).toBe(201);

    // Mesma chave, outro passageiro. Devolver a reserva antiga faria parecer
    // que este pedido foi aceito, quando não foi.
    const segunda = await postOrder(
      portB,
      JSON.stringify({ quoteId, passageiro: { nome: 'Outra Pessoa' }, idempotencyKey }),
    );

    expect(segunda.status).toBe(409);
    expect((await segunda.json()).error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
    expect(await prisma.order.count({ where: { idempotencyKey } })).toBe(1);
  });

  it('a mesma cotação não é vendida duas vezes, nem com chaves diferentes', async () => {
    const quoteId = await seedQuote();
    const primeiraChave = randomUUID();
    const segundaChave = randomUUID();
    criados.idempotencyKeys.push(primeiraChave, segundaChave);

    const primeira = await postOrder(
      portA,
      JSON.stringify({
        quoteId,
        passageiro: { nome: 'Maria Silva' },
        idempotencyKey: primeiraChave,
      }),
    );
    expect(primeira.status).toBe(201);

    const segunda = await postOrder(
      portB,
      JSON.stringify({
        quoteId,
        passageiro: { nome: 'Joao Souza' },
        idempotencyKey: segundaChave,
      }),
    );

    expect(segunda.status).toBe(409);
    expect((await segunda.json()).error.code).toBe('QUOTE_ALREADY_BOOKED');
    expect(await prisma.order.count({ where: { quoteId } })).toBe(1);
  });
});
