import type { Order, Quote } from '../generated/prisma/client';
import type { SupplierCode } from '../suppliers/supplier.types';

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
export function toOrderResponse(order: Order, quote: Quote): OrderResponse {
  return {
    id: order.id,
    status: order.status,
    idempotencyKey: order.idempotencyKey,
    createdAt: order.createdAt.toISOString(),
    passageiro: {
      nome: order.passengerName,
      documento: order.passengerDocument,
      email: order.passengerEmail,
    },
    quote: {
      id: quote.id,
      supplier: quote.supplier as SupplierCode,
      carrier: quote.carrier,
      carrierCode: quote.carrierCode,
    },
    total: {
      miles: order.miles,
      // Prisma.Decimal serializa como string em JSON; exato porque são 2 casas.
      taxesBrl: Number(order.taxesBrl),
      currency: quote.currency,
    },
  };
}
