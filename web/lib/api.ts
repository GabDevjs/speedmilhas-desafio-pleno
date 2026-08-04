import type { SearchQuery, SearchResponse } from './types';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

/**
 * Teto do cliente maior que o da API (6s), de propósito.
 *
 * A API garante resposta em até 6 segundos. Se estourarmos 8, o problema não é
 * "os fornecedores estão lentos" — é a API não estar respondendo. São causas
 * diferentes e a tela diz coisas diferentes para cada uma; um timeout de 6s
 * aqui confundiria as duas.
 */
const CLIENT_TIMEOUT_MS = 8000;

export class ApiError extends Error {}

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

    throw new ApiError(
      'Não conseguimos falar com a API. Verifique se ela está rodando em ' +
        `${API_URL} e tente de novo.`,
    );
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
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string; details?: { message: string }[] };
    } | null;

    const detalhes = body?.error?.details?.map((detail) => detail.message).join('; ');

    throw new ApiError(detalhes || body?.error?.message || 'Não foi possível buscar.');
  }

  return { response: (await response.json()) as SearchResponse, unavailable: false };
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
