import type {
  CreateOrderRequest,
  OrderResponse,
  QuoteDetail,
  SearchQuery,
  SearchResponse,
} from './types';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

/**
 * Teto do cliente maior que o da API (6s), de propósito.
 *
 * A API garante resposta em até 6 segundos. Se estourarmos 8, o problema não é
 * "os fornecedores estão lentos" — é a API não estar respondendo. Continuam
 * sendo causas diferentes no log, mesmo que a tela trate as duas igual.
 */
export const CLIENT_TIMEOUT_MS = 8000;

/**
 * A reserva só encosta no Postgres — nada de fornecedor externo. 10s é folga
 * enorme, e é de propósito: um timeout curto aqui abortaria o cliente enquanto
 * o servidor ainda commita, criando exatamente a incerteza ("reservou ou
 * não?") que a idempotência existe para resolver. Se estourar, a repetição com
 * a MESMA chave é segura — mas é melhor não precisar dela.
 */
const ORDER_TIMEOUT_MS = 10_000;

export class ApiError extends Error {
  /**
   * O `code` do envelope da API (QUOTE_EXPIRED, QUOTE_ALREADY_BOOKED…).
   * Estável e legível por máquina — a tela decide o texto a partir dele, nunca
   * comparando a mensagem, que muda quando alguém melhora uma frase.
   */
  readonly code: string;

  constructor(message: string, code = 'UNKNOWN') {
    super(message);
    this.code = code;
  }
}

export interface SearchOutcome {
  response: SearchResponse;
  /** true = HTTP 503, nenhum fornecedor respondeu (mas sabemos quais falharam). */
  unavailable: boolean;
}

export async function search(
  query: SearchQuery,
  signal?: AbortSignal,
): Promise<SearchOutcome> {
  // Combina o cancelamento de quem chamou (nova busca substituindo a anterior)
  // com o nosso teto de tempo.
  const timeout = AbortSignal.timeout(CLIENT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;

  try {
    response = await fetch(`${API_URL}/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(query),
      signal: combined,
    });
  } catch (error) {
    // Cancelamento pedido por quem chamou não é erro: sobe para o chamador
    // ignorar. Só o timeout e a queda de rede viram mensagem na tela.
    if (signal?.aborted) {
      throw error;
    }

    // O texto morre aqui: a tela escolhe o que dizer a partir do `code`, e o
    // detalhe técnico (inclusive a URL da API) fica no console. Ver
    // lib/mensagens.ts.
    throw new ApiError(`falha de rede em ${API_URL}/search`, 'NETWORK');
  }

  // 503 NÃO é tratado como exceção.
  //
  // A API responde 503 com o envelope completo quando os três fornecedores
  // falham — incluindo o motivo de cada um. Um `if (!res.ok) throw` ingênuo
  // jogaria fora exatamente a informação que torna a tela útil nesse caso.
  if (response.status === 503) {
    return { response: (await response.json()) as SearchResponse, unavailable: true };
  }

  if (!response.ok) {
    throw await toApiError(response, 'POST /search');
  }

  return { response: (await response.json()) as SearchResponse, unavailable: false };
}

/**
 * Uma cotação sozinha, para a página de reserva se sustentar sem depender do
 * que estava na memória da tela de busca — recarregar a aba ou colar o link em
 * outro lugar tem que funcionar.
 */
export async function buscarCotacao(
  quoteId: string,
  signal?: AbortSignal,
): Promise<QuoteDetail> {
  const timeout = AbortSignal.timeout(CLIENT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;

  try {
    response = await fetch(`${API_URL}/quotes/${encodeURIComponent(quoteId)}`, {
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new ApiError(`falha de rede em ${API_URL}/quotes`, 'NETWORK');
  }

  if (!response.ok) {
    throw await toApiError(response, `GET /quotes/${quoteId}`);
  }

  return (await response.json()) as QuoteDetail;
}

/**
 * As reservas destes ids. A API não lista sem receber ids — ver
 * `orders.controller.ts` e `lib/reservas.ts`.
 *
 * Ids que já não existem simplesmente não voltam, e isso é tratado como normal
 * e não como erro: o banco é a fonte da verdade, e o registro local é só uma
 * trilha para reencontrar o que foi feito.
 */
export async function buscarReservas(
  ids: string[],
  signal?: AbortSignal,
): Promise<OrderResponse[]> {
  if (ids.length === 0) {
    return [];
  }

  const timeout = AbortSignal.timeout(CLIENT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const params = new URLSearchParams({ ids: ids.join(',') }).toString();

  let response: Response;

  try {
    response = await fetch(`${API_URL}/orders?${params}`, { signal: combined });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new ApiError(`falha de rede em ${API_URL}/orders`, 'NETWORK');
  }

  if (!response.ok) {
    throw await toApiError(response, 'GET /orders');
  }

  return ((await response.json()) as { orders: OrderResponse[] }).orders;
}

export interface BookingOutcome {
  order: OrderResponse;
  /** true = a API reconheceu a chave e devolveu a reserva original. */
  replay: boolean;
}

/**
 * POST /orders — o segundo passo do fluxo, sempre depois de uma busca.
 *
 * A chave de idempotência vem pronta de quem chamou, e isso não é detalhe de
 * organização: gerá-la aqui dentro produziria uma chave nova a cada repetição,
 * que é precisamente o oposto do que ela serve. Ela pertence à TENTATIVA de
 * reserva, não à requisição HTTP.
 */
export async function criarReserva(
  payload: CreateOrderRequest,
  signal?: AbortSignal,
): Promise<BookingOutcome> {
  const timeout = AbortSignal.timeout(ORDER_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;

  try {
    response = await fetch(`${API_URL}/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }

    throw new ApiError(`falha de rede em ${API_URL}/orders`, 'NETWORK');
  }

  if (!response.ok) {
    throw await toApiError(response, 'POST /orders');
  }

  return {
    order: (await response.json()) as OrderResponse,
    // Só chega até aqui porque a API expõe o header no CORS
    // (`exposedHeaders: ['Idempotent-Replay']`). Sem isso o navegador o
    // esconderia e o replay seria invisível na tela.
    replay: response.headers.get('idempotent-replay') === 'true',
  };
}

/**
 * Traduz o envelope `{ error: { code, message, details? } }` em ApiError.
 *
 * O que importa aqui é o `code`. A `message` e os `details` do zod são
 * concatenados só para o log: eram exibidos direto na tela antes, e o resultado
 * era o usuário lendo "date deve estar no formato YYYY-MM-DD; origin e
 * destination devem ser diferentes" — a linguagem do nosso schema vazando para
 * quem só queria comparar preço.
 */
async function toApiError(response: Response, contexto: string): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: { message: string }[] };
  } | null;

  const detalhes = body?.error?.details?.map((detail) => detail.message).join('; ');

  return new ApiError(
    `${contexto}: ${detalhes || body?.error?.message || `HTTP ${response.status}`}`,
    body?.error?.code ?? 'UNKNOWN',
  );
}

/**
 * `crypto.randomUUID` existe em todo navegador atual, mas só em contexto
 * seguro (https ou localhost). O fallback evita que a reserva quebre com
 * "randomUUID is not a function" numa preview servida por http.
 */
export function novaChaveIdempotencia(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const aleatorio = Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0'),
  ).join('');

  return `k-${Date.now().toString(16)}-${aleatorio}`;
}

/** Formata milhas com separador de milhar: 18.500. */
export function formatMiles(miles: number): string {
  return miles.toLocaleString('pt-BR');
}

export function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function secondsSince(iso: string): number {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
}
