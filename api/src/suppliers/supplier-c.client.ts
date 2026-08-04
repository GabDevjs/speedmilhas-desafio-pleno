import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { toMoney, toPositiveInt } from '../common/coercion';
import { env } from '../common/config/env';
import { carrierFromIata } from './carriers';
import { HttpSupplierClient } from './http-supplier.client';
import type { NormalizedPayload, NormalizedQuote, SearchQuery, SupplierCode } from './supplier.types';

const envelopeSchema = z.object({ data: z.array(z.unknown()) });

/**
 * Fornecedor C — rápido e nunca falha por HTTP, mas mente em 10% das respostas.
 * POST com body JSON, e identifica a companhia pelo código IATA.
 *
 * AS TRÊS SUJEIRAS, e por que cada uma é tratada como é:
 *
 * Todas elas atingem SEMPRE o item de índice 0. E como as ofertas vêm ordenadas
 * por milhas crescente, o índice 0 é sempre a oferta MAIS BARATA — ou seja, a
 * sujeira mira exatamente o que mais importa para o ranking. Descartar o item
 * corrompido é o reflexo errado: custa justamente a melhor oferta.
 *
 *   `empty`   -> `{"data": []}` com HTTP 200.
 *               Isso NÃO é falha: o fornecedor respondeu, só não tinha nada. Vira
 *               status EMPTY e não dispara aviso de resultado parcial. Confundir
 *               "respondeu vazio" com "não respondeu" faria a tela avisar que a
 *               lista está incompleta quando ela está completa.
 *
 *   `string`  -> `price_miles: "17500"`.
 *               Coagimos. "17500" é inequívoco, e recusar por capricho de
 *               formatação perderia a melhor oferta. Sem a coerção a ordenação
 *               quebraria de forma silenciosa: comparação de string põe "17500"
 *               antes de 9000.
 *
 *   `null`    -> `fee: null`.
 *               A oferta é MANTIDA com taxesBrl null e bookable false. É o único
 *               caso em que sabemos as milhas mas não o custo total. Descartar
 *               esconderia a melhor opção; assumir zero mentiria no preço. Fica
 *               visível ("taxa a confirmar") e não reservável.
 */
@Injectable()
export class SupplierCClient extends HttpSupplierClient {
  readonly code: SupplierCode = 'C';
  readonly displayName = 'Fornecedor C';

  protected readonly perAttemptTimeoutMs = env.SUPPLIER_C_TIMEOUT_MS;
  protected readonly maxAttempts = 1;
  protected readonly errorKey = 'message';

  protected buildRequest(query: SearchQuery): { url: string; init: RequestInit } {
    return {
      url: `${env.SUPPLIERS_BASE_URL}/supplier-c/v2/quotes`,
      init: {
        method: 'POST',
        // Sem este content-type o Express 5 deixa req.body como undefined e o
        // fornecedor responde 400 "campos obrigatórios" — um erro que parece de
        // validação mas é de transporte.
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          origin: query.origin,
          destination: query.destination,
          date: query.date,
        }),
      },
    };
  }

  protected normalize(payload: unknown): NormalizedPayload {
    const envelope = envelopeSchema.safeParse(payload);

    if (!envelope.success) {
      return { quotes: [], itemsRaw: 0, itemsDropped: 0 };
    }

    const items = envelope.data.data;
    const quotes: NormalizedQuote[] = [];
    let itemsDropped = 0;

    items.forEach((raw, index) => {
      const item = raw as Record<string, unknown> | null;

      // Trata a sujeira `string`: toPositiveInt aceita "17500" e recusa lixo.
      const miles = toPositiveInt(item?.price_miles);
      const carrier = carrierFromIata(item?.airline_code);

      if (miles === null || carrier === null) {
        itemsDropped += 1;
        return;
      }

      quotes.push({
        supplier: this.code,
        carrier: carrier.name,
        carrierCode: carrier.iata,
        miles,
        // Trata a sujeira `null`: preservada como null, JAMAIS convertida em 0.
        taxesBrl: toMoney(item?.fee),
        supplierIndex: index,
      });
    });

    return { quotes, itemsRaw: items.length, itemsDropped };
  }
}
