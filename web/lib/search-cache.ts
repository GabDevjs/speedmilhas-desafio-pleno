import type { SearchQuery, SearchResponse } from './types';

/**
 * Cache de resposta no cliente, em memória.
 *
 * Serve a dois propósitos distintos, e vale separá-los:
 *
 *  1. PINTURA IMEDIATA. Refazer uma busca recente mostra a lista anterior na
 *     hora, enquanto a nova chega por baixo (stale-while-revalidate). O
 *     skeleton some do caminho de repetição, que é o mais frequente.
 *  2. PREFETCH. O formulário já tem valores válidos antes de alguém clicar em
 *     "Buscar"; aquecer o cache durante esse tempo transforma o clique num
 *     acerto instantâneo.
 *
 * TTL espelha o do servidor (SEARCH_CACHE_TTL_SECONDS = 60s) porque acima disso
 * o próprio servidor já buscaria de novo — guardar mais tempo aqui só mostraria
 * preço velho. E 60s é muito menor que o TTL da cotação (600s), então tudo que
 * este cache devolve continua reservável.
 *
 * Sem persistência em localStorage de propósito: preço de milha não sobrevive a
 * um recarregamento de página com honestidade.
 */
const TTL_MS = 60_000;

/**
 * Teto de entradas. A expiração aqui é preguiçosa — só acontece na leitura da
 * própria chave — então uma sessão longa acumularia toda combinação já buscada,
 * cada uma segurando uma resposta inteira que ninguém vai ler de novo.
 *
 * Vinte cobre com folga o vaivém entre algumas rotas e datas, que é o padrão
 * real de quem está comparando passagem.
 */
const MAX_ENTRADAS = 20;

interface Entrada {
  result: SearchResponse;
  at: number;
}

/** A ordem de inserção do Map é o que torna a expulsão do mais antigo trivial. */
const entradas = new Map<string, Entrada>();

export function chaveDe(query: SearchQuery): string {
  return `${query.origin}|${query.destination}|${query.date}`;
}

/** A resposta guardada, se ainda estiver dentro do TTL. */
export function lerCache(query: SearchQuery): SearchResponse | null {
  const entrada = entradas.get(chaveDe(query));

  if (!entrada) {
    return null;
  }

  if (Date.now() - entrada.at > TTL_MS) {
    entradas.delete(chaveDe(query));

    return null;
  }

  return entrada.result;
}

/**
 * Só resultado com ofertas entra. Guardar um vazio ou um indisponível faria a
 * repetição pintar "nada encontrado" antes de tentar de novo — exatamente o
 * contrário do que o cache existe para fazer.
 *
 * Resultado PARCIAL entra, e isso é diferente da regra do servidor de propósito.
 * Lá o cache é terminal: o que entra é servido como resposta final por 60s, e
 * congelar um parcial esconderia a recuperação do fornecedor. Aqui ele só serve
 * para pintar na hora enquanto a busca de verdade corre por baixo — quem lê
 * daqui sempre revalida. A única porta em que um parcial virava estado final
 * era a restauração ao voltar da reserva, e ela agora revalida (ver
 * search-screen.tsx).
 */
export function guardarCache(query: SearchQuery, result: SearchResponse): void {
  const chave = chaveDe(query);

  if (result.quotes.length === 0) {
    entradas.delete(chave);

    return;
  }

  // delete antes do set: reescrever uma chave existente não a move para o fim
  // do Map, e sem isso a expulsão abaixo removeria a entrada mais ANTIGA em vez
  // da menos usada recentemente.
  entradas.delete(chave);
  entradas.set(chave, { result, at: Date.now() });

  if (entradas.size > MAX_ENTRADAS) {
    const maisAntiga = entradas.keys().next().value;

    if (maisAntiga !== undefined) {
      entradas.delete(maisAntiga);
    }
  }
}

/**
 * Quantos segundos faltam para a cotação mais próxima expirar.
 *
 * A API dá 600s de vida a cada cotação. Uma lista parada na tela por tempo
 * demais leva o usuário a clicar em "Reservar" e receber um 410 — que é
 * justamente o tipo de erro que ele não deveria precisar conhecer. Quem chama
 * usa isto para revalidar antes de chegar lá.
 */
export function segundosAteExpirar(result: SearchResponse): number {
  const prazos = result.quotes.map((quote) => new Date(quote.expiresAt).getTime());

  if (prazos.length === 0) {
    return Number.POSITIVE_INFINITY;
  }

  return Math.max(0, Math.round((Math.min(...prazos) - Date.now()) / 1000));
}
