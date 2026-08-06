import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';

import { AppModule } from '../src/app.module';
import { env } from '../src/common/config/env';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service';
import type { SearchResponse } from '../src/search/dto/search-response.types';

export interface TestApp {
  app: INestApplication;
  port: number;
  prisma: PrismaService;
}

export async function bootTestApp(): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();

  // Mesma configuração do main.ts, para o teste ver o contrato HTTP real.
  configureApp(app);

  await app.init();
  // Porta 0 = o SO escolhe uma livre; não colide com a API do dev.
  await app.listen(0);

  return {
    app,
    port: (app.getHttpServer().address() as AddressInfo).port,
    prisma: app.get(PrismaService),
  };
}

/**
 * Apaga as buscas persistidas das datas informadas (o cascade leva Quotes e
 * SupplierRuns junto).
 *
 * Necessário porque o cache vive no banco e o banco sobrevive à execução dos
 * testes: rodar a suíte duas vezes dentro da janela de TTL faria a "primeira"
 * busca já ser um cache hit da rodada anterior. O teste passaria a medir o
 * histórico em vez do comportamento — e falharia por um motivo que não é bug.
 */
export async function limparBuscasDe(prisma: PrismaService, datas: string[]): Promise<void> {
  // As reservas saem primeiro: Order.quote é RESTRICT (um assento vendido não
  // pode sumir por efeito colateral), então o cascade da Search esbarra na FK
  // em qualquer teste que tenha chegado a reservar. Sem isto, o deleteMany
  // lança dentro do afterAll e o `app.close()` seguinte nunca roda — a suíte
  // trava com handles abertos em vez de acusar o erro.
  await prisma.order.deleteMany({
    where: { quote: { search: { departureDate: { in: datas } } } },
  });

  await prisma.search.deleteMany({ where: { departureDate: { in: datas } } });
}

/**
 * Comandos de controle do mock. Só existe reset GLOBAL — não há como desligar
 * um override individual — então todo teste que mexe no comportamento precisa
 * resetar antes E depois. Combinado com maxWorkers=1, isso torna a poluição
 * entre arquivos de teste impossível.
 */
export const mockAdmin = {
  reset: (): Promise<Response> => post('/admin/reset'),
  forceFail: (supplier: string): Promise<Response> => post(`/admin/force-fail/${supplier}`),
  forceSlow: (supplier: string): Promise<Response> => post(`/admin/force-slow/${supplier}`),
  forceDirty: (supplier: string, mode: string): Promise<Response> =>
    post(`/admin/force-dirty/${supplier}?mode=${mode}`),

  async stats(): Promise<{
    suppliers: Record<string, { calls: number; ok: number; errors: number }>;
  }> {
    const response = await fetch(`${env.SUPPLIERS_BASE_URL}/admin/stats`);

    return response.json() as Promise<{
      suppliers: Record<string, { calls: number; ok: number; errors: number }>;
    }>;
  },
};

function post(path: string): Promise<Response> {
  return fetch(`${env.SUPPLIERS_BASE_URL}${path}`, { method: 'POST' });
}

export interface SearchCall {
  status: number;
  body: SearchResponse;
  elapsedMs: number;
}

export async function postSearch(
  port: number,
  query: { origin: string; destination: string; date: string },
): Promise<SearchCall> {
  const startedAt = Date.now();
  const response = await fetch(`http://localhost:${port}/search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(query),
  });
  const body = (await response.json()) as SearchResponse;

  return { status: response.status, body, elapsedMs: Date.now() - startedAt };
}

export interface StreamEvent {
  type: string;
  data: unknown;
  /** Quando este evento chegou ao cliente. É o que permite provar ORDEM. */
  at: number;
}

/**
 * Consome o SSE de GET /search/stream até o servidor fechar.
 *
 * `onEvent` é aguardado dentro do laço de leitura, então o que ele fizer
 * acontece comprovadamente ANTES do evento seguinte ser processado — é isso que
 * permite reservar uma oferta no meio da busca e provar que deu certo.
 */
export async function lerStream(
  port: number,
  query: { origin: string; destination: string; date: string },
  onEvent?: (evento: StreamEvent) => Promise<void> | void,
): Promise<StreamEvent[]> {
  const params = new URLSearchParams(query).toString();
  const response = await fetch(`http://localhost:${port}/search/stream?${params}`);

  if (!response.body) {
    throw new Error(`stream sem corpo (HTTP ${response.status})`);
  }

  const eventos: StreamEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });

    let corte = buffer.indexOf('\n\n');

    while (corte !== -1) {
      const evento = parseSse(buffer.slice(0, corte));

      buffer = buffer.slice(corte + 2);

      if (evento) {
        eventos.push(evento);
        await onEvent?.(evento);
      }

      corte = buffer.indexOf('\n\n');
    }
  }

  return eventos;
}

function parseSse(bruto: string): StreamEvent | null {
  let type = 'message';
  const dados: string[] = [];

  for (const linha of bruto.split('\n')) {
    if (linha.startsWith('event:')) {
      type = linha.slice(6).trim();
    } else if (linha.startsWith('data:')) {
      dados.push(linha.slice(5).trim());
    }
  }

  if (dados.length === 0) {
    return null;
  }

  return { type, data: JSON.parse(dados.join('\n')) as unknown, at: Date.now() };
}

/**
 * Datas SEMPRE calculadas, nunca fixas: o schema rejeita data no passado, então
 * um '2026-08-15' hardcoded transformaria a suíte numa bomba-relógio.
 *
 * O offset também serve para dar a cada teste uma data própria — como a chave do
 * cache é (origem, destino, data), datas distintas garantem cache frio sem
 * precisar limpar tabela.
 */
export function futureDate(daysAhead: number): string {
  const date = new Date();

  date.setDate(date.getDate() + daysAhead);

  return date.toISOString().slice(0, 10);
}

export function supplierResult(
  body: SearchResponse,
  code: 'A' | 'B' | 'C',
): SearchResponse['suppliers'][number] {
  const found = body.suppliers.find((supplier) => supplier.code === code);

  if (!found) {
    throw new Error(`fornecedor ${code} ausente no envelope`);
  }

  return found;
}
