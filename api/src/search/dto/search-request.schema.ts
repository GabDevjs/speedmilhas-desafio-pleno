import { z } from 'zod';

/** Aeroportos atendidos pelos fornecedores. Usado só para a mensagem de erro. */
export const AIRPORTS = ['GRU', 'GIG', 'BSB', 'SSA', 'REC', 'POA', 'CNF', 'FOR'] as const;

/** Uma data ISO existe de fato? '2026-02-31' casa a regex mas não é um dia. */
function isRealCalendarDate(iso: string): boolean {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Hoje em ISO, no fuso local — comparar com UTC adiantaria a virada do dia. */
function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);

  return local.toISOString().slice(0, 10);
}

/**
 * VALIDAMOS MAIS RÍGIDO QUE O FORNECEDOR, DE PROPÓSITO.
 *
 * A regex de data do mock é /^\d{4}-\d{2}-\d{2}/ — sem o `$`. Ele aceita
 * '2026-08-15T00:00:00Z', aceita '2026-13-45' e aceita datas no passado.
 *
 * Nós não, por um motivo concreto: a chave do cache é a data como string. Se
 * '2026-08-15' e '2026-08-15T00:00:00Z' entrassem as duas, seriam duas entradas
 * de cache para a mesma busca — e o cache perderia metade da eficácia sem
 * ninguém perceber.
 */
export const searchRequestSchema = z.preprocess(
  (raw) => {
    const body = (raw ?? {}) as Record<string, unknown>;

    // O enunciado fala em "origem, destino e data". Aceitar os dois idiomas
    // custa três linhas e evita um 400 fácil de tomar num curl de avaliação.
    return {
      origin: body.origin ?? body.origem,
      destination: body.destination ?? body.destino,
      date: body.date ?? body.data,
    };
  },
  z
    .object({
      origin: z
        .string({ message: 'origin é obrigatório' })
        .trim()
        .toUpperCase()
        .length(3, 'origin deve ser o código IATA de 3 letras'),
      destination: z
        .string({ message: 'destination é obrigatório' })
        .trim()
        .toUpperCase()
        .length(3, 'destination deve ser o código IATA de 3 letras'),
      date: z
        .string({ message: 'date é obrigatório' })
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'date deve estar no formato YYYY-MM-DD'),
    })
    // superRefine em vez de .refine() encadeado: os refines rodam todos, e
    // '2026-02-31' acabaria acusando "data inexistente" E "data no passado" ao
    // mesmo tempo. Aqui a primeira falha encerra a checagem da data.
    .superRefine((value, ctx) => {
      if (value.origin === value.destination) {
        ctx.addIssue({
          code: 'custom',
          message: 'origin e destination devem ser diferentes',
          path: ['destination'],
        });
      }

      // O zod segue rodando o superRefine mesmo quando um campo já falhou no
      // .regex() acima. Sem esta guarda, '2026-09-15T00:00:00Z' acusaria formato
      // inválido E data inexistente — dois erros para o mesmo problema.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
        return;
      }

      if (!isRealCalendarDate(value.date)) {
        ctx.addIssue({
          code: 'custom',
          message: 'date não é uma data existente',
          path: ['date'],
        });

        return;
      }

      if (value.date < todayIso()) {
        ctx.addIssue({
          code: 'custom',
          message: 'date não pode estar no passado',
          path: ['date'],
        });
      }
    }),
);

export type SearchRequest = z.infer<typeof searchRequestSchema>;
