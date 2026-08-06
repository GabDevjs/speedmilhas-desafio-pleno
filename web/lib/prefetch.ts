import { search } from './api';
import { registrarFalha } from './mensagens';
import { chaveDe, guardarCache, lerCache } from './search-cache';
import type { SearchQuery } from './types';

/**
 * Combinações já aquecidas nesta sessão.
 *
 * Sem este registro, voltar para uma origem anterior dispararia o prefetch de
 * novo a cada ida e volta nos selects. O rate limit do fornecedor B é de 5 req/s
 * por IP e é compartilhado com as buscas de verdade — gastá-lo com especulação
 * repetida seria trocar o que o usuário pediu pelo que talvez peça.
 */
const aquecidas = new Set<string>();

/** Só um prefetch em voo por vez: o último palpite é o único que interessa. */
let emVoo: AbortController | null = null;

/**
 * Busca em segundo plano e guarda no cache do cliente.
 *
 * Usa o POST agregado e não o canal incremental de propósito: ninguém está
 * olhando, então entregar em parcelas não vale a conexão aberta. O que importa
 * é o resultado estar em cache quando o clique vier.
 *
 * Nunca lança e nunca mexe na tela. Um prefetch que falha simplesmente não
 * aconteceu — a busca de verdade seguirá o caminho normal.
 */
export async function aquecer(query: SearchQuery): Promise<void> {
  const chave = chaveDe(query);

  if (aquecidas.has(chave) || lerCache(query)) {
    return;
  }

  aquecidas.add(chave);

  emVoo?.abort();

  const controller = new AbortController();

  emVoo = controller;

  try {
    const { response } = await search(query, controller.signal);

    if (!controller.signal.aborted) {
      guardarCache(query, response);
    }
  } catch (error) {
    if (controller.signal.aborted) {
      return;
    }

    // Uma combinação que falhou merece nova chance quando for pedida de fato.
    aquecidas.delete(chave);
    registrarFalha('prefetch', error);
  }
}
