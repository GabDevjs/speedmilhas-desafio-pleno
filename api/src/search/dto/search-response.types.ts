import type { SupplierCode } from '../../suppliers/supplier.types';

export type SearchResultStatus = 'complete' | 'partial' | 'unavailable';

/**
 * `empty` é deliberadamente distinto de `error`: o fornecedor respondeu 200 com
 * lista vazia. Tratar os dois como a mesma coisa faria a tela avisar que a lista
 * está incompleta justamente quando ela está completa.
 */
export type SupplierResultStatus = 'ok' | 'empty' | 'timeout' | 'error' | 'rate_limited';

export interface QuoteResponse {
  id: string;
  supplier: SupplierCode;
  carrier: string;
  carrierCode: string | null;
  miles: number;
  /** null = o fornecedor não informou a taxa. Ver `bookable`. */
  taxesBrl: number | null;
  currency: string;
  /** false = aparece na lista para comparação, mas não pode ser reservada. */
  bookable: boolean;
  expiresAt: string;
}

export interface SupplierResultResponse {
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
  quotes: QuoteResponse[];
  /** Quem respondeu e quem não — o "resultado parcial" do RF1 é isto. */
  suppliers: SupplierResultResponse[];
}
