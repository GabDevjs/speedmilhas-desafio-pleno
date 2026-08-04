import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { env } from '../common/config/env';
import type { Prisma, Quote, Search, SupplierRun } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SUPPLIER_CLIENTS } from '../suppliers/supplier.tokens';
import type {
  SearchQuery,
  SupplierClient,
  SupplierOutcome,
} from '../suppliers/supplier.types';
import type { SearchRequest } from './dto/search-request.schema';
import type { SearchResponse } from './dto/search-response.types';
import { toSearchResponse } from './search-response.mapper';

/** O que a busca produziu, antes de virar HTTP. */
export interface SearchResult {
  response: SearchResponse;
  /** Nenhum fornecedor respondeu -> o controller devolve 503 com este corpo. */
  unavailable: boolean;
}

type SupplierRunStatus = 'OK' | 'EMPTY' | 'TIMEOUT' | 'ERROR' | 'RATE_LIMITED';

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  /**
   * Colapsa buscas IDÊNTICAS e SIMULTÂNEAS dentro deste processo.
   *
   * Cobre a janela em que o cache ainda não foi escrito: dois usuários pedindo
   * GRU->GIG ao mesmo tempo consomem uma chamada a fornecedor, não duas. Isso
   * importa porque o rate limit do fornecedor B é de 5 req/s POR IP — e, como o
   * mock roda em Docker sem trust proxy, todas as instâncias saem pelo mesmo IP
   * e dividem o mesmo balde.
   *
   * É explicitamente por instância, e isso é uma limitação assumida: com três
   * instâncias, três buscas idênticas simultâneas ainda geram três chamadas.
   * Resolver isso exigiria lock distribuído, que é custo desproporcional aqui.
   */
  private readonly inFlight = new Map<string, Promise<SearchResult>>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SUPPLIER_CLIENTS) private readonly suppliers: readonly SupplierClient[],
  ) {}

  async search(request: SearchRequest): Promise<SearchResult> {
    const query: SearchQuery = {
      origin: request.origin,
      destination: request.destination,
      date: request.date,
    };

    const cached = await this.readFromCache(query);

    if (cached) {
      return { response: cached, unavailable: false };
    }

    const key = this.cacheKey(query);
    const running = this.inFlight.get(key);

    if (running) {
      return running;
    }

    const promise = this.runSearch(query).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);

    return promise;
  }

  private cacheKey(query: SearchQuery): string {
    return `${query.origin}|${query.destination}|${query.date}`;
  }

  /**
   * Só resultado COMPLETE entra no cache (cacheExpiresAt null nos demais), então
   * basta filtrar por validade — não há risco de servir um parcial congelado.
   */
  private async readFromCache(query: SearchQuery): Promise<SearchResponse | null> {
    const hit = await this.prisma.search.findFirst({
      where: {
        origin: query.origin,
        destination: query.destination,
        departureDate: query.date,
        cacheExpiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      include: { quotes: true, supplierRuns: true },
    });

    if (!hit) {
      return null;
    }

    // Devolvemos o envelope ORIGINAL, incluindo quem respondeu e quem não, e as
    // mesmas linhas de Quote — que continuam reserváveis porque o TTL do cache
    // (60s) é muito menor que o da cotação (600s).
    return toSearchResponse(hit, hit.quotes, hit.supplierRuns, { cached: true });
  }

  private async runSearch(query: SearchQuery): Promise<SearchResult> {
    const startedAt = Date.now();
    const deadlineAt = startedAt + env.SEARCH_BUDGET_MS;

    // Promise.all é seguro porque nenhum cliente lança — falha vem como valor.
    // Cada cliente respeita o próprio teto E o deadline global, então o conjunto
    // termina naturalmente dentro do orçamento, sem corrida adicional aqui.
    const outcomes = await Promise.all(
      this.suppliers.map((supplier) => supplier.fetchQuotes(query, deadlineAt)),
    );

    const elapsedMs = Date.now() - startedAt;
    const responded = outcomes.filter((outcome) => outcome.kind === 'ok').length;
    const status = this.resolveStatus(outcomes, responded);

    const searchId = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + env.QUOTE_TTL_SECONDS * 1000);

    const search = await this.persist({
      searchId,
      query,
      status,
      elapsedMs,
      outcomes,
      expiresAt,
      // Parcial não é cacheável: congelá-lo por 60s esconderia a recuperação do
      // fornecedor e o usuário continuaria vendo "B fora do ar" depois de o B
      // já ter voltado.
      cacheExpiresAt:
        status === 'COMPLETE'
          ? new Date(now.getTime() + env.SEARCH_CACHE_TTL_SECONDS * 1000)
          : null,
    });

    this.logger.log(
      `${query.origin}->${query.destination} ${query.date} ${status} ` +
        `${elapsedMs}ms ${search.quotes.length} cotações ` +
        outcomes.map((o) => `${o.supplier}=${this.statusOf(o).toLowerCase()}`).join(' '),
    );

    return {
      response: toSearchResponse(search, search.quotes, search.supplierRuns, {
        cached: false,
      }),
      unavailable: status === 'UNAVAILABLE',
    };
  }

  private resolveStatus(
    outcomes: SupplierOutcome[],
    responded: number,
  ): 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE' {
    if (responded === 0) {
      return 'UNAVAILABLE';
    }

    return responded === outcomes.length ? 'COMPLETE' : 'PARTIAL';
  }

  /**
   * `ok` com zero cotações vira EMPTY, não OK: o fornecedor respondeu e não
   * tinha oferta. É informação diferente de "falhou", e a tela trata diferente.
   */
  private statusOf(outcome: SupplierOutcome): SupplierRunStatus {
    if (outcome.kind === 'ok') {
      return outcome.quotes.length === 0 ? 'EMPTY' : 'OK';
    }

    switch (outcome.reason) {
      case 'timeout':
        return 'TIMEOUT';
      case 'rate_limited':
        return 'RATE_LIMITED';
      default:
        return 'ERROR';
    }
  }

  private async persist(input: {
    searchId: string;
    query: SearchQuery;
    status: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE';
    elapsedMs: number;
    outcomes: SupplierOutcome[];
    expiresAt: Date;
    cacheExpiresAt: Date | null;
  }): Promise<Search & { quotes: Quote[]; supplierRuns: SupplierRun[] }> {
    const quotes: Prisma.QuoteCreateManySearchInput[] = [];
    const runs: Prisma.SupplierRunCreateManySearchInput[] = [];

    for (const outcome of input.outcomes) {
      runs.push({
        id: randomUUID(),
        supplier: outcome.supplier,
        status: this.statusOf(outcome),
        httpStatus: outcome.kind === 'fail' ? outcome.httpStatus : null,
        elapsedMs: outcome.elapsedMs,
        attempts: outcome.attempts,
        itemsRaw: outcome.kind === 'ok' ? outcome.itemsRaw : 0,
        itemsKept: outcome.kind === 'ok' ? outcome.quotes.length : 0,
        message: outcome.kind === 'fail' ? outcome.message : null,
      });

      if (outcome.kind !== 'ok') {
        continue;
      }

      for (const quote of outcome.quotes) {
        quotes.push({
          id: randomUUID(),
          supplier: quote.supplier,
          carrier: quote.carrier,
          carrierCode: quote.carrierCode,
          miles: quote.miles,
          taxesBrl: quote.taxesBrl,
          // Sem taxa não dá para cobrar com segurança: a oferta aparece para
          // comparação, mas não é reservável.
          bookable: quote.taxesBrl !== null,
          supplierIndex: quote.supplierIndex,
          expiresAt: input.expiresAt,
        });
      }
    }

    return this.prisma.search.create({
      data: {
        id: input.searchId,
        origin: input.query.origin,
        destination: input.query.destination,
        departureDate: input.query.date,
        status: input.status,
        elapsedMs: input.elapsedMs,
        cacheExpiresAt: input.cacheExpiresAt,
        quotes: { createMany: { data: quotes } },
        supplierRuns: { createMany: { data: runs } },
      },
      include: { quotes: true, supplierRuns: true },
    });
  }
}
