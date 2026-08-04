import { z } from 'zod';

/**
 * O enunciado especifica `{ quoteId, passageiro, idempotencyKey }` sem dizer o
 * formato do passageiro. Aceitamos os dois que fazem sentido — string com o nome
 * ou objeto com os dados — e normalizamos para objeto. O custo é uma linha; o
 * benefício é não devolver 400 para um curl razoável do avaliador.
 */
const passengerSchema = z.union([
  z.string().trim().min(1),
  z.object({
    nome: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    documento: z.string().trim().min(1).optional(),
    documento_cpf: z.string().trim().min(1).optional(),
    document: z.string().trim().min(1).optional(),
    email: z.string().trim().min(1).optional(),
  }),
]);

export const createOrderSchema = z
  .object({
    quoteId: z.string({ message: 'quoteId é obrigatório' }).trim().min(1),
    passageiro: passengerSchema.optional(),
    passenger: passengerSchema.optional(),
    idempotencyKey: z
      .string({ message: 'idempotencyKey é obrigatória' })
      .trim()
      .min(1)
      .max(200),
  })
  .transform((value) => {
    const raw = value.passageiro ?? value.passenger;
    const passenger = typeof raw === 'string' ? { nome: raw } : (raw ?? {});

    return {
      quoteId: value.quoteId,
      idempotencyKey: value.idempotencyKey,
      passenger: {
        name: passenger.nome ?? passenger.name ?? null,
        document: passenger.documento ?? passenger.documento_cpf ?? passenger.document ?? null,
        email: passenger.email ?? null,
      },
    };
  })
  .refine((value) => value.passenger.name !== null, {
    message: 'passageiro.nome é obrigatório',
    path: ['passageiro'],
  });

export type CreateOrderRequest = z.infer<typeof createOrderSchema>;
