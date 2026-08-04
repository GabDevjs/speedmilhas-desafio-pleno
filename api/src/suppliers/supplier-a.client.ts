import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { toMoney, toPositiveInt } from '../common/coercion';
import { env } from '../common/config/env';
import { carrierFromName } from './carriers';
import { HttpSupplierClient } from './http-supplier.client';
import type { NormalizedPayload, NormalizedQuote, SearchQuery, SupplierCode } from './supplier.types';

/** Só o envelope. Os itens são validados um a um — ver normalize(). */
const envelopeSchema = z.object({ results: z.array(z.unknown()) });

/**
 * Fornecedor A — GET, nomes de parâmetro previsíveis, taxa como número solto.
 * Latência de 100-800ms e 5% de erro 500.
 *
 * É o único dos três que tenta duas vezes: não tem rate limit, então um retry
 * não prejudica ninguém, e 1500ms de teto contra 800ms de pior caso deixa
 * espaço para isso caber duas vezes no orçamento.
 */
@Injectable()
export class SupplierAClient extends HttpSupplierClient {
  readonly code: SupplierCode = 'A';
  readonly displayName = 'Fornecedor A';

  protected readonly perAttemptTimeoutMs = env.SUPPLIER_A_TIMEOUT_MS;
  protected readonly maxAttempts = 2;
  protected readonly errorKey = 'error';

  protected buildRequest(query: SearchQuery): { url: string; init: RequestInit } {
    const params = new URLSearchParams({
      origin: query.origin,
      destination: query.destination,
      date: query.date,
    });

    return {
      url: `${env.SUPPLIERS_BASE_URL}/supplier-a/quotes?${params.toString()}`,
      init: { method: 'GET', headers: { accept: 'application/json' } },
    };
  }

  protected normalize(payload: unknown): NormalizedPayload {
    const envelope = envelopeSchema.safeParse(payload);

    if (!envelope.success) {
      return { quotes: [], itemsRaw: 0, itemsDropped: 0 };
    }

    const items = envelope.data.results;
    const quotes: NormalizedQuote[] = [];
    let itemsDropped = 0;

    items.forEach((raw, index) => {
      const item = raw as Record<string, unknown> | null;
      const miles = toPositiveInt(item?.miles);
      const carrier = carrierFromName(item?.carrier);

      // Só `miles` derruba o item: é a chave de ordenação E o preço, então sem
      // ele não há nem o que exibir nem o que vender. Qualquer outro campo
      // ausente degrada a oferta, não a elimina.
      if (miles === null || carrier === null) {
        itemsDropped += 1;
        return;
      }

      quotes.push({
        supplier: this.code,
        carrier: carrier.name,
        carrierCode: carrier.iata,
        miles,
        taxesBrl: toMoney(item?.taxes_brl),
        supplierIndex: index,
      });
    });

    return { quotes, itemsRaw: items.length, itemsDropped };
  }
}
