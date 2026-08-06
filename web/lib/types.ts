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

/**
 * Uma oferta vinda do canal incremental (GET /search/stream).
 *
 * `supplierIndex` só existe aqui. Como as ofertas chegam em lotes, o cliente
 * precisa reordenar a lista a cada lote — e o desempate final da ordenação da
 * API é justamente esse índice. Ver lib/ordenacao.ts.
 */
export interface StreamQuote extends Quote {
  supplierIndex: number;
}

export interface SearchQuery {
  origin: string;
  destination: string;
  date: string;
}

/**
 * Por que esta cotação pode (ou não) ser reservada — consultado ANTES de tentar.
 * O `POST /orders` continua sendo a autoridade: entre a consulta e o clique,
 * alguém pode ter tomado o assento.
 */
export type QuoteAvailability =
  | 'available'
  | 'expired'
  | 'not_bookable'
  | 'already_booked';

export interface QuoteDetail {
  quote: Quote;
  query: SearchQuery;
  availability: QuoteAvailability;
}

export interface Passageiro {
  nome: string;
  /** SEM máscara — a formatação é da tela. Ver lib/mascaras.ts. */
  documento: string;
  documentoTipo?: 'cpf' | 'passaporte';
  email?: string;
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
  passageiro: {
    nome: string;
    documento: string | null;
    documentoTipo: string | null;
    email: string | null;
  };
  quote: {
    id: string;
    supplier: SupplierCode;
    carrier: string;
    carrierCode: string | null;
  };
  /** Para onde a pessoa vai — vem da busca que gerou a cotação. */
  trecho: { origin: string; destination: string; date: string };
  total: { miles: number; taxesBrl: number; currency: string };
}

/**
 * OS ESTADOS DA TELA.
 *
 * Parcialidade NÃO é um estado próprio, e essa continua sendo a decisão central
 * do RF3. São eixos independentes —
 *
 *   1. tenho ofertas para mostrar?   nenhuma / algumas
 *   2. esta lista está completa?     completa / parcial
 *   3. ainda está chegando coisa?    sim / não
 *
 * — e colapsá-los num único enum é o erro que o desafio está caçando. "Parcial"
 * é uma lista boa com uma ressalva, não uma variação de erro: ela é derivada de
 * `result.status` dentro de `pronto`, e o aviso ACOMPANHA a lista.
 *
 * O terceiro eixo entrou com o canal incremental, e é o que dá o ganho de
 * percepção: `buscando` PODE JÁ TER OFERTAS. A lista aparece enquanto o resto
 * ainda chega, em vez de esperar o fornecedor mais lento para pintar qualquer
 * coisa.
 *
 * ─── POR QUE NÃO EXISTE UM `failed` SEPARADO DE `indisponivel` ──────────────
 *
 * A versão anterior separava "os fornecedores caíram" (503) de "a nossa API
 * caiu" (rede), com telas e textos distintos. A distinção é real, mas descreve
 * a NOSSA infraestrutura: para quem está comprando passagem, os dois significam
 * a mesma coisa ("não há ofertas agora") e pedem a mesma ação ("tentar de
 * novo"). Ela sobrevive onde é útil — no `data-erro` do DOM e no console — e
 * some de onde só gerava ruído.
 * ────────────────────────────────────────────────────────────────────────────
 */
export type SearchUiState =
  | { kind: 'idle' }
  | {
      kind: 'buscando';
      query: SearchQuery;
      startedAt: number;
      /** Lotes já recebidos do stream, ordenados. Vazio antes do primeiro. */
      parciais: StreamQuote[];
      concluidos: number;
      total: number;
      /**
       * Resultado anterior desta MESMA busca, pintado na hora enquanto a nova
       * chega (stale-while-revalidate). Quando existe, os lotes parciais não são
       * mostrados: a lista fica estável e é trocada uma vez só, no fim.
       */
      anterior: SearchResponse | null;
    }
  | { kind: 'pronto'; result: SearchResponse }
  | { kind: 'indisponivel'; query: SearchQuery; code: string };
