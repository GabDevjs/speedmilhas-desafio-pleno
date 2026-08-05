/**
 * Espelho manual do contrato da API. Mantido à mão de propósito: gerar tipos a
 * partir do backend exigiria uma etapa de build compartilhada entre os dois
 * projetos, que é peso demais para dois endpoints.
 */

export type SupplierCode = 'A' | 'B' | 'C';

export type SearchResultStatus = 'complete' | 'partial' | 'unavailable';

/** `empty` é resposta, não falha: o fornecedor respondeu e não tinha oferta. */
export type SupplierResultStatus = 'ok' | 'empty' | 'timeout' | 'error' | 'rate_limited';

export interface Quote {
  id: string;
  supplier: SupplierCode;
  carrier: string;
  carrierCode: string | null;
  miles: number;
  /** null = o fornecedor não informou a taxa. Ver `bookable`. */
  taxesBrl: number | null;
  currency: string;
  /** false = aparece para comparação, mas não pode ser reservada. */
  bookable: boolean;
  expiresAt: string;
}

export interface SupplierResult {
  code: SupplierCode;
  name: string;
  status: SupplierResultStatus;
  quotes: number;
  discarded: number;
  elapsedMs: number;
  attempts: number;
  message: string | null;
}

export interface SearchResponse {
  searchId: string;
  query: { origin: string; destination: string; date: string };
  status: SearchResultStatus;
  cached: boolean;
  cachedAt: string | null;
  elapsedMs: number;
  quotes: Quote[];
  suppliers: SupplierResult[];
}

export interface SearchQuery {
  origin: string;
  destination: string;
  date: string;
}

export interface Passageiro {
  nome: string;
  documento: string;
}

export interface CreateOrderRequest {
  quoteId: string;
  passageiro: Passageiro;
  /**
   * Gerada UMA vez por tentativa de reserva e reenviada em cada repetição.
   * É ela que faz dois cliques (ou duas instâncias) resultarem numa reserva só.
   */
  idempotencyKey: string;
}

export interface OrderResponse {
  id: string;
  status: string;
  idempotencyKey: string;
  createdAt: string;
  passageiro: { nome: string; documento: string | null; email: string | null };
  quote: {
    id: string;
    supplier: SupplierCode;
    carrier: string;
    carrierCode: string | null;
  };
  total: { miles: number; taxesBrl: number; currency: string };
}

/**
 * OS ESTADOS DA TELA.
 *
 * A decisão central do RF3: parcialidade NÃO é um estado próprio. São dois
 * eixos independentes —
 *
 *   1. tenho ofertas para mostrar?   nenhuma / algumas
 *   2. esta lista está completa?     completa / parcial
 *
 * — e colapsá-los num único enum é o erro que o desafio está caçando. "Parcial"
 * é uma lista boa com uma ressalva, não uma variação de erro. Por isso ela é
 * derivada de `result.status` dentro de `ready`, em vez de virar um `kind`: o
 * aviso ACOMPANHA a lista, nunca a substitui.
 *
 * `unavailable` é kind próprio porque aí realmente não há lista — mas ainda
 * carrega o corpo da resposta, para a tela dizer QUEM falhou em vez de um
 * "erro" genérico.
 */
export type SearchUiState =
  | { kind: 'idle' }
  | { kind: 'loading'; startedAt: number }
  | { kind: 'ready'; result: SearchResponse }
  | { kind: 'unavailable'; result: SearchResponse }
  /** Falha nossa (API fora, rede caiu) — texto diferente de fornecedor fora. */
  | { kind: 'failed'; message: string };
