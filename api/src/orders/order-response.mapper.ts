import type { Order, Quote, Search } from '../generated/prisma/client';
import type { SupplierCode } from '../suppliers/supplier.types';

/** A cotação com a busca que a gerou — o trecho vive lá, não na Quote. */
export type QuoteComBusca = Quote & { search: Search };

export interface OrderResponse {
  id: string;
  status: string;
  idempotencyKey: string;
  createdAt: string;
  passageiro: {
    nome: string;
    /** SEM máscara. A formatação é da tela — ver web/lib/mascaras.ts. */
    documento: string | null;
    /** 'cpf' | 'passaporte' — é o que permite remascarar na exibição. */
    documentoTipo: string | null;
    email: string | null;
  };
  quote: {
    id: string;
    supplier: SupplierCode;
    carrier: string;
    carrierCode: string | null;
  };
  /**
   * Para onde a pessoa vai. Vem da `Search` que gerou a cotação.
   *
   * Não estava aqui até existir uma lista de reservas, e a falta ficou óbvia
   * ali: "GOL · 18.500 milhas" sem dizer o trecho não é uma reserva, é um
   * recibo de algo indeterminado.
   *
   * Incluir não arranha o RF2 — origem, destino e data são fatos imutáveis da
   * busca, então a resposta do replay continua idêntica à da criação.
   */
  trecho: { origin: string; destination: string; date: string };
  total: { miles: number; taxesBrl: number; currency: string };
}

/**
 * O ÚNICO caminho para montar a resposta de uma reserva — tanto na criação
 * quanto no replay do RF2.
 *
 * Isso não é preciosismo de organização: o requisito é que as duas requisições
 * concorrentes recebam a MESMA resposta. Dois lugares construindo o corpo
 * divergiriam mais cedo ou mais tarde, nem que fosse na ordem das chaves.
 *
 * Por isso também tudo aqui deriva da linha de Order — `createdAt` do banco e
 * nunca `new Date()`, `miles`/`taxesBrl` do snapshot e nunca relidos da Quote.
 */
export function toOrderResponse(order: Order, quote: QuoteComBusca): OrderResponse {
  return {
    id: order.id,
    status: order.status,
    idempotencyKey: order.idempotencyKey,
    createdAt: order.createdAt.toISOString(),
    passageiro: {
      nome: order.passengerName,
      documento: order.passengerDocument,
      documentoTipo: order.passengerDocumentType,
      email: order.passengerEmail,
    },
    quote: {
      id: quote.id,
      supplier: quote.supplier as SupplierCode,
      carrier: quote.carrier,
      carrierCode: quote.carrierCode,
    },
    trecho: {
      origin: quote.search.origin,
      destination: quote.search.destination,
      date: quote.search.departureDate,
    },
    total: {
      miles: order.miles,
      // Prisma.Decimal serializa como string em JSON; exato porque são 2 casas.
      taxesBrl: Number(order.taxesBrl),
      currency: quote.currency,
    },
  };
}
