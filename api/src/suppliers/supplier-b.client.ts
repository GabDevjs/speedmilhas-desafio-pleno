import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { toMoney, toPositiveInt } from '../common/coercion';
import { env } from '../common/config/env';
import { carrierFromName } from './carriers';
import { HttpSupplierClient } from './http-supplier.client';
import type { NormalizedPayload, NormalizedQuote, SearchQuery, SupplierCode } from './supplier.types';

const envelopeSchema = z.object({ dados: z.array(z.unknown()) });

/**
 * Fornecedor B — o problemático. Parâmetros com outros nomes (`from`/`to`/`day`),
 * resposta em português, taxa aninhada em `{ valor, moeda }`.
 *
 * Latência de 1s a 5s, 20% de erro 500 e rate limit de 5 req/s.
 *
 * UMA TENTATIVA SÓ, e isso é deliberado por dois motivos independentes:
 *
 * 1. O mock sorteia a falha DEPOIS de dormir. Ou seja: ele pode gastar os 5s
 *    inteiros e ainda assim devolver 500. Um retry custaria até mais 5s sobre
 *    um orçamento de 6s — não cabe.
 * 2. O rate limit conta a requisição bloqueada dentro da própria janela. Cada
 *    retry empurra a recuperação para mais longe.
 *
 * O timeout de 4500ms descarta ~12,5% das respostas boas dele. É uma perda
 * conhecida e aceita: "nunca passar de 6 segundos" é requisito, "incluir o B"
 * é otimização.
 */
@Injectable()
export class SupplierBClient extends HttpSupplierClient {
  readonly code: SupplierCode = 'B';
  readonly displayName = 'Fornecedor B';

  protected readonly perAttemptTimeoutMs = env.SUPPLIER_B_TIMEOUT_MS;
  protected readonly maxAttempts = 1;
  protected readonly errorKey = 'erro';

  protected buildRequest(query: SearchQuery): { url: string; init: RequestInit } {
    // Note os nomes: from/to/day, não origin/destination/date.
    const params = new URLSearchParams({
      from: query.origin,
      to: query.destination,
      day: query.date,
    });

    return {
      url: `${env.SUPPLIERS_BASE_URL}/supplier-b/search?${params.toString()}`,
      init: { method: 'GET', headers: { accept: 'application/json' } },
    };
  }

  protected normalize(payload: unknown): NormalizedPayload {
    const envelope = envelopeSchema.safeParse(payload);

    if (!envelope.success) {
      return { quotes: [], itemsRaw: 0, itemsDropped: 0 };
    }

    const items = envelope.data.dados;
    const quotes: NormalizedQuote[] = [];
    let itemsDropped = 0;

    items.forEach((raw, index) => {
      const item = raw as Record<string, unknown> | null;
      const miles = toPositiveInt(item?.pontos);
      const carrier = carrierFromName(item?.cia);

      if (miles === null || carrier === null) {
        itemsDropped += 1;
        return;
      }

      // A taxa vem aninhada. `taxa` ausente não invalida a oferta — vira
      // taxesBrl null, e a cotação segue visível mas não reservável.
      const taxa = item?.taxa as Record<string, unknown> | null | undefined;

      quotes.push({
        supplier: this.code,
        carrier: carrier.name,
        carrierCode: carrier.iata,
        miles,
        taxesBrl: toMoney(taxa?.valor),
        supplierIndex: index,
      });
    });

    return { quotes, itemsRaw: items.length, itemsDropped };
  }
}
