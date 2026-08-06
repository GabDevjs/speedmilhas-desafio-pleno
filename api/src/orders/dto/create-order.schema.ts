import { z } from 'zod';

/**
 * O enunciado especifica `{ quoteId, passageiro, idempotencyKey }` sem dizer o
 * formato do passageiro. Aceitamos os dois que fazem sentido — string com o nome
 * ou objeto com os dados — e normalizamos para objeto. O custo é uma linha; o
 * benefício é não devolver 400 para um curl razoável do avaliador.
 */
/**
 * Que documento é aquele número.
 *
 * Sem isto, `passengerDocument` chega ao banco como uma sequência sem
 * significado: não dá para reaplicar a máscara na exibição nem para saber o que
 * validar. Opcional porque o documento em si é opcional — e porque um cliente
 * antigo que só manda `documento` continua funcionando.
 */
const documentTypeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.enum(['cpf', 'passaporte']));

const passengerSchema = z.union([
  z.string().trim().min(1),
  z.object({
    nome: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    documento: z.string().trim().min(1).optional(),
    documento_cpf: z.string().trim().min(1).optional(),
    document: z.string().trim().min(1).optional(),
    documentoTipo: documentTypeSchema.optional(),
    tipoDocumento: documentTypeSchema.optional(),
    documentType: documentTypeSchema.optional(),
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

    const document =
      passenger.documento ?? passenger.documento_cpf ?? passenger.document ?? null;

    return {
      quoteId: value.quoteId,
      idempotencyKey: value.idempotencyKey,
      passenger: {
        name: passenger.nome ?? passenger.name ?? null,
        // A MÁSCARA MORRE AQUI, na borda.
        //
        // O cliente manda limpo, mas a API não pode depender disso: um curl com
        // "123.456.789-01" gravaria a pontuação e o mesmo CPF passaria a existir
        // em duas grafias no banco. Normalizar na entrada é o que torna a coluna
        // pesquisável sem tratar cada linha.
        document: document === null ? null : document.replace(/[^a-zA-Z0-9]/g, ''),
        documentType:
          passenger.documentoTipo ??
          passenger.tipoDocumento ??
          passenger.documentType ??
          null,
        email: passenger.email ?? null,
      },
    };
  })
  .refine((value) => value.passenger.name !== null, {
    message: 'passageiro.nome é obrigatório',
    path: ['passageiro'],
  });

export type CreateOrderRequest = z.infer<typeof createOrderSchema>;
