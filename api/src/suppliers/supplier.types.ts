export type SupplierCode = 'A' | 'B' | 'C';

export interface SearchQuery {
  origin: string;
  destination: string;
  date: string;
}

/** Uma oferta já traduzida para o nosso vocabulário, venha de onde vier. */
export interface NormalizedQuote {
  supplier: SupplierCode;
  carrier: string;
  carrierCode: string | null;
  /** Inteiro positivo — invariante garantida pelo normalizador. */
  miles: number;
  /** null = o fornecedor não informou. Nunca 0 por inferência. */
  taxesBrl: number | null;
  /** Posição no array original, para desempate determinístico. */
  supplierIndex: number;
}

export type SupplierFailureReason = 'timeout' | 'error' | 'rate_limited' | 'malformed';

/**
 * REGRA DE OURO: o cliente de fornecedor NUNCA lança exceção.
 *
 * Falhar é o comportamento esperado destes fornecedores — 20% do B, 5% do A —
 * então falha é um valor de retorno, não um evento excepcional. Isso tira o
 * try/catch da orquestração e torna o Promise.all seguro: uma rejeição isolada
 * não pode derrubar a busca inteira, porque rejeição não acontece.
 */
export type SupplierOutcome =
  | {
      kind: 'ok';
      supplier: SupplierCode;
      quotes: NormalizedQuote[];
      /** Quantos itens vieram e quantos foram descartados na normalização. */
      itemsRaw: number;
      itemsDropped: number;
      elapsedMs: number;
      attempts: number;
    }
  | {
      kind: 'fail';
      supplier: SupplierCode;
      reason: SupplierFailureReason;
      httpStatus: number | null;
      message: string;
      elapsedMs: number;
      attempts: number;
    };

export interface SupplierClient {
  readonly code: SupplierCode;
  readonly displayName: string;

  /**
   * @param deadlineAt epoch em ms. Prazo ABSOLUTO da busca inteira, não deste
   * fornecedor: nenhuma tentativa começa se não couber no que resta dele. É o
   * que impede que dois fornecedores lentos somem para além do teto de 6s.
   */
  fetchQuotes(query: SearchQuery, deadlineAt: number): Promise<SupplierOutcome>;
}

/** Resultado da normalização de um payload cru. */
export interface NormalizedPayload {
  quotes: NormalizedQuote[];
  itemsRaw: number;
  itemsDropped: number;
}
