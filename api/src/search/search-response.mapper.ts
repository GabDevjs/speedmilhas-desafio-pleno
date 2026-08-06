import type { Prisma, Quote, Search, SupplierRun } from '../generated/prisma/client';
import type { SupplierCode } from '../suppliers/supplier.types';
import type {
  QuoteResponse,
  SearchResponse,
  SearchResultStatus,
  SupplierResultResponse,
  SupplierResultStatus,
} from './dto/search-response.types';
import type { StreamQuote } from './dto/search-stream.types';

/** Nome de exibição por fornecedor, para a tela não mostrar só a letra. */
const SUPPLIER_NAMES: Record<SupplierCode, string> = {
  A: 'Fornecedor A',
  B: 'Fornecedor B',
  C: 'Fornecedor C',
};

/**
 * Prisma.Decimal vira STRING em JSON.stringify — `"75.51"`, não `75.51`. Sem
 * esta conversão o front receberia número às vezes e string outras, dependendo
 * do caminho. Number() é exato aqui porque o valor tem no máximo 2 casas.
 */
function decimalToNumber(value: Prisma.Decimal | null): number | null {
  return value === null ? null : Number(value);
}

export function toQuoteResponse(quote: Quote): QuoteResponse {
  return {
    id: quote.id,
    supplier: quote.supplier as SupplierCode,
    carrier: quote.carrier,
    carrierCode: quote.carrierCode,
    miles: quote.miles,
    taxesBrl: decimalToNumber(quote.taxesBrl),
    currency: quote.currency,
    bookable: quote.bookable,
    expiresAt: quote.expiresAt.toISOString(),
  };
}

/**
 * A mesma cotação, mais o `supplierIndex` que o cliente do stream precisa para
 * reproduzir a ordenação total a cada lote. Ver dto/search-stream.types.ts.
 */
export function toStreamQuote(quote: Quote): StreamQuote {
  return { ...toQuoteResponse(quote), supplierIndex: quote.supplierIndex };
}

function toSupplierResponse(run: SupplierRun): SupplierResultResponse {
  return {
    code: run.supplier as SupplierCode,
    name: SUPPLIER_NAMES[run.supplier as SupplierCode],
    status: run.status.toLowerCase() as SupplierResultStatus,
    quotes: run.itemsKept,
    discarded: run.itemsRaw - run.itemsKept,
    elapsedMs: run.elapsedMs,
    attempts: run.attempts,
    message: run.message,
  };
}

/**
 * ORDENAÇÃO TOTAL, não só por milhas.
 *
 * Milhas empatam com frequência: o mock arredonda para múltiplos de 500 e chega
 * a repetir (companhia, milhas) dentro do mesmo fornecedor. Sem os desempates, a
 * ordem final dependeria da ordem de chegada das promises — que varia a cada
 * execução — e qualquer teste sobre a lista ficaria intermitente.
 *
 * Cotação sem taxa vai para o fim do empate: não dá para afirmar que é a mais
 * barata quando falta uma parcela do custo.
 */
function compareQuotes(a: Quote, b: Quote): number {
  if (a.miles !== b.miles) {
    return a.miles - b.miles;
  }

  const taxA = a.taxesBrl === null ? Number.POSITIVE_INFINITY : Number(a.taxesBrl);
  const taxB = b.taxesBrl === null ? Number.POSITIVE_INFINITY : Number(b.taxesBrl);

  if (taxA !== taxB) {
    return taxA - taxB;
  }

  if (a.supplier !== b.supplier) {
    return a.supplier.localeCompare(b.supplier);
  }

  return a.supplierIndex - b.supplierIndex;
}

export function sortQuotes(quotes: Quote[]): Quote[] {
  return [...quotes].sort(compareQuotes);
}

export function toSearchResponse(
  search: Search,
  quotes: Quote[],
  runs: SupplierRun[],
  options: { cached: boolean },
): SearchResponse {
  return {
    searchId: search.id,
    query: {
      origin: search.origin,
      destination: search.destination,
      date: search.departureDate,
    },
    status: search.status.toLowerCase() as SearchResultStatus,
    cached: options.cached,
    // Num cache hit, quando a busca original aconteceu. É o que permite à tela
    // dizer "resultado em cache · há 12s" em vez de fingir que é fresco.
    cachedAt: options.cached ? search.createdAt.toISOString() : null,
    elapsedMs: search.elapsedMs,
    quotes: sortQuotes(quotes).map(toQuoteResponse),
    suppliers: [...runs]
      .sort((a, b) => a.supplier.localeCompare(b.supplier))
      .map(toSupplierResponse),
  };
}
