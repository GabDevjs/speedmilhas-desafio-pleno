import { z } from 'zod';

/**
 * Teto de ids por consulta.
 *
 * Serve a dois propósitos: manter o `IN (...)` do Postgres num tamanho sadio e
 * impedir que a URL vire um varredor — com um teto, tentar adivinhar reservas
 * alheias exige tantas requisições quanto ids, o que é observável.
 */
const MAX_IDS = 50;

/**
 * `?ids=a,b,c`. Lista separada por vírgula em vez de `ids[]` repetido: cabe num
 * `curl` sem escapar colchete e num `URLSearchParams` sem laço.
 *
 * Ausente ou vazio vira `[]`, e o service devolve lista vazia. É o inverso do
 * default habitual ("sem filtro = tudo"), e de propósito: aqui o filtro É a
 * autorização, então esquecê-lo não pode significar "me dê tudo".
 */
export const listOrdersSchema = z.preprocess(
  (raw) => {
    const query = (raw ?? {}) as Record<string, unknown>;
    const bruto = typeof query.ids === 'string' ? query.ids : '';

    return {
      ids: bruto
        .split(',')
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
        .slice(0, MAX_IDS),
    };
  },
  z.object({ ids: z.array(z.string().uuid('id de reserva inválido')) }),
);

export type ListOrdersQuery = z.infer<typeof listOrdersSchema>;
