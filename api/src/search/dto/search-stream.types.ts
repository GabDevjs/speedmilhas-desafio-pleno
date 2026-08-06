import type { QuoteResponse, SearchResponse } from './search-response.types';

/**
 * Uma cotação no canal incremental.
 *
 * `supplierIndex` existe SÓ aqui, nunca no `QuoteResponse` do POST /search. O
 * cliente do stream recebe as ofertas em lotes e precisa reordenar a lista a
 * cada lote — e o desempate final da ordenação total é justamente esse índice
 * (ver `compareQuotes` em search-response.mapper.ts). Sem ele o cliente não
 * consegue reproduzir a mesma ordem que o `done` traz, e a lista saltaria
 * debaixo do usuário no fim da busca.
 *
 * Mantê-lo fora do POST preserva o contrato do RF1 byte a byte.
 */
export interface StreamQuote extends QuoteResponse {
  supplierIndex: number;
}

/** `event: ofertas` — um lote de cotações JÁ PERSISTIDAS, logo reserváveis. */
export interface OfertasEvent {
  quotes: StreamQuote[];
}

/**
 * `event: progresso` — quantos fornecedores terminaram, e nada além disso.
 *
 * Note o que este payload NÃO tem: código do fornecedor, status, motivo da
 * falha. É deliberado e é a garantia estrutural da decisão de produto de não
 * expor infraestrutura ao usuário: o cliente não pode revelar o que não recebe.
 * Quem precisa auditar quem respondeu tem o `done`, o log e a tabela SupplierRun.
 */
export interface ProgressoEvent {
  concluidos: number;
  total: number;
}

/** `event: done` — o envelope completo, idêntico ao corpo do POST /search. */
export type DoneEvent = SearchResponse;

export interface SearchProgress {
  /** Vazio quando o fornecedor respondeu sem ofertas ou falhou. */
  quotes: StreamQuote[];
  concluidos: number;
  total: number;
}

export type OnSearchProgress = (progress: SearchProgress) => void;
