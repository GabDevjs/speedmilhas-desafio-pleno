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
import type { OnSearchProgress } from './dto/search-stream.types';
import { sortQuotes, toSearchResponse, toStreamQuote } from './search-response.mapper';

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

  /**
   * @param onProgress opcional, usado só pelo canal SSE. Recebe cada fornecedor
   * que termina — depois de as cotações dele já estarem no banco.
   */
  async search(request: SearchRequest, onProgress?: OnSearchProgress): Promise<SearchResult> {
    const query: SearchQuery = {
      origin: request.origin,
      destination: request.destination,
      date: request.date,
    };

    const cached = await this.readFromCache(query);

    if (cached) {
      // Um acerto de cache saía daqui sem deixar rastro nenhum, e só o caminho
      // lento logava. Em produção isso significa não conseguir responder "o
      // cache está funcionando?" sem ir ao banco — justo a pergunta que se faz
      // quando a conta de chamadas a fornecedor sobe.
      this.logger.log(
        `${query.origin}->${query.destination} ${query.date} CACHE_HIT ` +
          `${cached.quotes.length} cotações (busca ${cached.searchId})`,
      );

      return { response: cached, unavailable: false };
    }

    const key = this.cacheKey(query);
    const running = this.inFlight.get(key);

    // Quem chega em cima de uma busca em voo recebe o resultado dela, mas não
    // os eventos dos fornecedores que já responderam — o `onProgress` pertence
    // a quem iniciou a busca. Na prática o cliente vê só o `done`, o que é
    // correto: a informação é a mesma, só não é incremental. Transformar o
    // inFlight num broadcast custaria mais estado do que o ganho justifica.
    if (running) {
      return running;
    }

    const promise = this.runSearch(query, onProgress).finally(() =>
      this.inFlight.delete(key),
    );

    this.inFlight.set(key, promise);

    return promise;
  }

  private cacheKey(query: SearchQuery): string {
    return `${query.origin}|${query.destination}|${query.date}`;
  }

  /**
   * Só resultado COMPLETE entra no cache (cacheExpiresAt null nos demais), então
   * basta filtrar por validade — não há risco de servir um parcial congelado.
   *
   * O mesmo filtro faz a limpeza de um caso novo: como a linha `Search` passou a
   * ser criada ANTES dos fornecedores (ver runSearch), uma busca interrompida no
   * meio deixa uma linha sem status final. Ela nasce com cacheExpiresAt null e
   * portanto nunca é servida — vira lixo inerte, não resultado errado.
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

  /**
   * A PERSISTÊNCIA ACONTECE EM TRÊS MOMENTOS, NÃO EM UM.
   *
   * A versão anterior gravava tudo depois do Promise.all. Isso impede o canal
   * incremental: os ids das cotações são nossos (randomUUID), então dá para
   * mostrá-las assim que o fornecedor responde — mas mostrar uma oferta que
   * ainda não existe no banco abriria uma janela de até ~4,6s em que o botão
   * "Reservar" devolveria 404. Gravar por fornecedor fecha essa janela: quando o
   * cliente vê a oferta, ela já é reservável.
   *
   * O POST /search sai GANHANDO com a mudança, não perdendo: os inserts de A e C
   * agora acontecem enquanto ainda se espera o B, em vez de somarem ao fim.
   */
  private async runSearch(
    query: SearchQuery,
    onProgress?: OnSearchProgress,
  ): Promise<SearchResult> {
    const startedAt = Date.now();
    const deadlineAt = startedAt + env.SEARCH_BUDGET_MS;

    const searchId = randomUUID();
    const expiresAt = new Date(startedAt + env.QUOTE_TTL_SECONDS * 1000);

    // (1) A linha da busca precisa existir antes das cotações apontarem para ela.
    // Status e elapsedMs são provisórios; cacheExpiresAt null mantém a linha
    // fora do cache até o desfecho ser conhecido.
    await this.prisma.search.create({
      data: {
        id: searchId,
        origin: query.origin,
        destination: query.destination,
        departureDate: query.date,
        status: 'PARTIAL',
        elapsedMs: 0,
        cacheExpiresAt: null,
      },
    });

    let concluidos = 0;

    // Promise.all é seguro porque nenhum cliente lança — falha vem como valor.
    // Cada cliente respeita o próprio teto E o deadline global, então o conjunto
    // termina naturalmente dentro do orçamento, sem corrida adicional aqui.
    const outcomes = await Promise.all(
      this.suppliers.map(async (supplier) => {
        const outcome = await supplier.fetchQuotes(query, deadlineAt);

        // (2) Grava ESTE fornecedor. O await antes do onProgress é o que garante
        // a invariante "toda cotação emitida já está no banco".
        const quotes = await this.persistOutcome(searchId, outcome, expiresAt);

        concluidos += 1;
        onProgress?.({
          quotes: sortQuotes(quotes).map(toStreamQuote),
          concluidos,
          total: this.suppliers.length,
        });

        return outcome;
      }),
    );

    const elapsedMs = Date.now() - startedAt;
    const responded = outcomes.filter((outcome) => outcome.kind === 'ok').length;
    const status = this.resolveStatus(outcomes, responded);

    // (3) Só agora o desfecho é conhecido — e só agora a busca pode virar cache.
    const search = await this.prisma.search.update({
      where: { id: searchId },
      data: {
        status,
        elapsedMs,
        // Parcial não é cacheável: congelá-lo por 60s esconderia a recuperação
        // do fornecedor e o usuário continuaria vendo uma lista incompleta
        // depois de o fornecedor já ter voltado.
        cacheExpiresAt:
          status === 'COMPLETE'
            ? new Date(Date.now() + env.SEARCH_CACHE_TTL_SECONDS * 1000)
            : null,
      },
      include: { quotes: true, supplierRuns: true },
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

  /**
   * Grava o desfecho de UM fornecedor e devolve as cotações criadas.
   *
   * O lote vai num $transaction em array (batch, não interativo): é uma ida só
   * ao banco e mantém cotações e SupplierRun consistentes entre si. Interativo
   * seria errado aqui pelo motivo já conhecido no projeto — um INSERT que falha
   * dentro de transação aberta a deixa abortada e derruba o comando seguinte.
   */
  private async persistOutcome(
    searchId: string,
    outcome: SupplierOutcome,
    expiresAt: Date,
  ): Promise<Quote[]> {
    const run: Prisma.SupplierRunCreateInput = {
      id: randomUUID(),
      search: { connect: { id: searchId } },
      supplier: outcome.supplier,
      status: this.statusOf(outcome),
      httpStatus: outcome.kind === 'fail' ? outcome.httpStatus : null,
      elapsedMs: outcome.elapsedMs,
      attempts: outcome.attempts,
      itemsRaw: outcome.kind === 'ok' ? outcome.itemsRaw : 0,
      itemsKept: outcome.kind === 'ok' ? outcome.quotes.length : 0,
      message: outcome.kind === 'fail' ? outcome.message : null,
    };

    if (outcome.kind !== 'ok' || outcome.quotes.length === 0) {
      await this.prisma.supplierRun.create({ data: run });

      return [];
    }

    const rows: Prisma.QuoteCreateManyInput[] = outcome.quotes.map((quote) => ({
      id: randomUUID(),
      searchId,
      supplier: quote.supplier,
      carrier: quote.carrier,
      carrierCode: quote.carrierCode,
      miles: quote.miles,
      taxesBrl: quote.taxesBrl,
      // Sem taxa não dá para cobrar com segurança: a oferta aparece para
      // comparação, mas não é reservável.
      bookable: quote.taxesBrl !== null,
      supplierIndex: quote.supplierIndex,
      expiresAt,
    }));

    const [quotes] = await this.prisma.$transaction([
      this.prisma.quote.createManyAndReturn({ data: rows }),
      this.prisma.supplierRun.create({ data: run }),
    ]);

    return quotes;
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
}

/** Reexportado para os testes que inspecionam o formato persistido. */
export type PersistedSearch = Search & { quotes: Quote[]; supplierRuns: SupplierRun[] };
