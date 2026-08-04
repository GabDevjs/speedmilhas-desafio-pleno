import { z } from 'zod';

/**
 * O processo não sobe com configuração inválida.
 *
 * Sem isto, uma DATABASE_URL faltando só aparece na primeira query, como um erro
 * de conexão obscuro em runtime. Validando no import, o erro é imediato e diz
 * exatamente qual variável está errada.
 *
 * Os orçamentos de tempo vivem aqui — e não espalhados como números mágicos —
 * porque a soma deles é o que garante o teto de 6s do RF1. Ver ORÇAMENTO abaixo.
 */
const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  SUPPLIERS_BASE_URL: z.string().min(1, 'SUPPLIERS_BASE_URL é obrigatória'),
  PORT: z.coerce.number().int().positive().default(3000),

  /**
   * ORÇAMENTO DO RF1 — "a resposta nunca pode passar de 6 segundos".
   *
   *   pior caso de fornecedor    4500 ms  (o B, que sozinho leva de 1s a 5s)
   *   + persistir e serializar   ~500 ms
   *   ---------------------------------
   *   SEARCH_BUDGET_MS           5000 ms
   *   folga até o teto           1000 ms
   *
   * O deadline é absoluto e desce por toda a cadeia: nenhuma tentativa começa se
   * não couber no que resta.
   */
  SEARCH_BUDGET_MS: z.coerce.number().int().positive().default(5000),

  /**
   * Timeout por TENTATIVA, não total.
   *
   * A: latência documentada de 100-800ms; 1500ms dá folga de quase 2x. É o único
   *    fornecedor sem rate limit, então é o único que pode se dar ao luxo de
   *    uma segunda tentativa.
   * B: latência de 1000-5000ms. 4500ms descarta ~12,5% das respostas boas dele,
   *    e essa perda é deliberada: alargar para 5200ms consumiria a folga de 1s
   *    que protege o teto de 6s. "Nunca passar de 6s" é requisito; "incluir o B"
   *    é otimização.
   * C: latência de 15-80ms. 1000ms é folga de 12x.
   */
  SUPPLIER_A_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
  SUPPLIER_B_TIMEOUT_MS: z.coerce.number().int().positive().default(4500),
  SUPPLIER_C_TIMEOUT_MS: z.coerce.number().int().positive().default(1000),

  /**
   * Quanto tempo uma cotação continua reservável depois de retornada na busca.
   *
   * INVARIANTE: SEARCH_CACHE_TTL_SECONDS << QUOTE_TTL_SECONDS.
   * Se o cache vivesse mais que a cotação, ele serviria cotações já expiradas e
   * todo POST /orders subsequente responderia 410.
   */
  QUOTE_TTL_SECONDS: z.coerce.number().int().positive().default(600),

  /**
   * TTL do cache de buscas. O catálogo do mock é determinístico, então
   * tecnicamente um TTL de horas seria "correto" — e é justamente por isso que
   * ele não deve ser escolhido pelo mock: preço de milha muda no mundo real.
   * 60s absorve o usuário ajustando o formulário e voltando, sem congelar preço.
   */
  SEARCH_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const detalhes = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');

    throw new Error(`Configuração inválida em api/.env:\n${detalhes}`);
  }

  return parsed.data;
}

export const env: Env = loadEnv();
