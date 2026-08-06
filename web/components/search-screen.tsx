'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, search, secondsSince } from '../lib/api';
import { cityOf, formatDate } from '../lib/airports';
import { registrarFalha } from '../lib/mensagens';
import { mesclarOfertas } from '../lib/ordenacao';
import { guardarCache, lerCache, segundosAteExpirar } from '../lib/search-cache';
import { lembrarBusca, reservasFeitas, ultimaBusca } from '../lib/sessao';
import { buscarComStream, type StreamHandlers } from '../lib/stream';
import type {
  Quote,
  SearchQuery,
  SearchResponse,
  SearchUiState,
  StreamQuote,
} from '../lib/types';
import { ProgressoBusca, SkeletonOfertas } from './progresso-busca';
import { QuoteCard } from './quote-card';
import { SearchForm } from './search-form';
import { EmptyResult, IdleState, IndisponivelState } from './states';

/** Pausa antes da tentativa automática. Curta o bastante para passar por espera. */
const RETRY_MS = 400;

/** Acima disto, a falha não foi "instantânea" e repetir custaria a paciência. */
const FALHA_RAPIDA_MS = 2000;

/** Denominador inicial da barra, até o primeiro evento de progresso corrigi-lo. */
const PARCEIROS_ESPERADOS = 3;

export function SearchScreen() {
  /**
   * RESTAURA A ÚLTIMA BUSCA AO MONTAR.
   *
   * Com a reserva num diálogo, esta tela nunca desmontava. Agora `/reservar/:id`
   * é uma rota de verdade: ir reservar e voltar remonta tudo. Sem esta
   * restauração, o usuário voltaria da reserva para um formulário em branco
   * depois de ter esperado a busca — o pior momento possível para perder
   * resultado.
   */
  const [state, setState] = useState<SearchUiState>(() => {
    const query = ultimaBusca();
    const result = query ? lerCache(query) : null;

    return result ? { kind: 'pronto', result } : { kind: 'idle' };
  });

  // Idem: quem reservou e voltou precisa ver "Reservada" no card certo.
  const [reservadas] = useState<Set<string>>(reservasFeitas);

  /** O que veio do cache na montagem — consumido uma vez pelo efeito abaixo. */
  const restaurado = useRef<SearchResponse | null>(
    state.kind === 'pronto' ? state.result : null,
  );

  // Guarda a última busca para o botão "tentar de novo" não precisar do form.
  const ultimaQuery = useRef<SearchQuery | null>(null);
  // Uma nova busca cancela a anterior. Sem isso, a resposta lenta de uma busca
  // antiga chegaria depois e sobrescreveria a nova — o usuário veria o
  // resultado de algo que já não pediu.
  const emVoo = useRef<AbortController | null>(null);

  /**
   * @param manter resultado a exibir enquanto a busca corre. Usado pela
   * revalidação silenciosa, para a lista na tela não virar skeleton.
   */
  const buscar = useCallback(
    async (query: SearchQuery, manter?: SearchResponse): Promise<void> => {
      emVoo.current?.abort();

      const controller = new AbortController();

      emVoo.current = controller;
      ultimaQuery.current = query;
      lembrarBusca(query);

      const startedAt = Date.now();
      const anterior = manter ?? lerCache(query);

      // Só mexe no estado se ESTA busca ainda for a corrente. Sem a comparação
      // do startedAt, um lote atrasado de uma busca já cancelada apareceria na
      // lista da busca nova.
      const atualizar = (
        transformar: (atual: Extract<SearchUiState, { kind: 'buscando' }>) => SearchUiState,
      ): void => {
        if (controller.signal.aborted) {
          return;
        }

        setState((atual) =>
          atual.kind === 'buscando' && atual.startedAt === startedAt
            ? transformar(atual)
            : atual,
        );
      };

      const emAndamento = (): SearchUiState => ({
        kind: 'buscando',
        query,
        startedAt,
        parciais: [],
        concluidos: 0,
        total: PARCEIROS_ESPERADOS,
        anterior,
      });

      setState(emAndamento());

      const handlers: StreamHandlers = {
        onOfertas: (novas: StreamQuote[]) =>
          atualizar((atual) => ({
            ...atual,
            parciais: mesclarOfertas(atual.parciais, novas),
          })),

        onProgresso: (concluidos, total) =>
          atualizar((atual) => ({ ...atual, concluidos, total })),
      };

      // Duas tentativas no máximo. A segunda é a que faz a falha passageira
      // nunca virar tela de erro — e é barata, porque o single-flight e o cache
      // de 60s da API absorvem a repetição.
      for (let tentativa = 0; tentativa < 2; tentativa += 1) {
        const inicioDaTentativa = Date.now();

        try {
          const result = await executar(query, controller.signal, handlers);

          if (controller.signal.aborted) {
            return;
          }

          // `unavailable` só chega aqui com a lista vazia. Uma lista parcial é
          // resultado bom com ressalva, e vai direto para a tela.
          if (result.status !== 'unavailable') {
            guardarCache(query, result);
            setState({ kind: 'pronto', result });

            return;
          }

          if (tentativa === 0) {
            await esperar(RETRY_MS);

            if (controller.signal.aborted) {
              return;
            }

            setState(emAndamento());
            continue;
          }

          setState({ kind: 'indisponivel', query, code: 'UNAVAILABLE' });

          return;
        } catch (error) {
          if (controller.signal.aborted) {
            return;
          }

          registrarFalha('busca', error);

          const code = error instanceof ApiError ? error.code : 'TIMEOUT';

          // Repetir depois de um timeout de 8s transformaria a espera em 16.
          // Já uma falha instantânea (rede caiu, 5xx imediato) quase sempre
          // passa na segunda — é aí que a repetição automática compensa.
          const rapida = Date.now() - inicioDaTentativa < FALHA_RAPIDA_MS;

          if (tentativa === 0 && rapida && code !== 'VALIDATION_ERROR') {
            await esperar(RETRY_MS);

            if (controller.signal.aborted) {
              return;
            }

            setState(emAndamento());
            continue;
          }

          setState({ kind: 'indisponivel', query, code });

          return;
        }
      }
    },
    [],
  );

  const repetir = useCallback(() => {
    if (ultimaQuery.current) {
      void buscar(ultimaQuery.current);
    }
  }, [buscar]);

  /**
   * UMA LISTA PARCIAL RESTAURADA DO CACHE NUNCA É DEFINITIVA.
   *
   * O servidor se recusa a cachear resultado parcial por um motivo bom:
   * congelá-lo por 60s esconderia a recuperação do fornecedor, e o usuário
   * continuaria vendo uma lista incompleta muito depois de ela ter deixado de
   * ser. O cache do cliente guarda parciais de propósito — mas só para pintar
   * na hora ENQUANTO revalida.
   *
   * A restauração ao voltar da reserva era a única porta em que um parcial
   * virava estado final, sem revalidação nenhuma: bastava reservar com o
   * fornecedor B fora e voltar para ficar preso na lista velha. Aqui essa porta
   * fecha — a lista continua na tela, e a busca se refaz por baixo dela.
   */
  useEffect(() => {
    const result = restaurado.current;

    restaurado.current = null;

    if (result?.status === 'partial') {
      void buscar(result.query, result);
    }
  }, [buscar]);

  /**
   * As cotações valem 600s. Passado esse prazo, o botão "Reservar" devolveria
   * 410 — e descobrir isso no meio de uma reserva é exatamente o tipo de erro
   * que o usuário não deveria precisar conhecer. Um minuto antes do prazo,
   * a busca se refaz sozinha por baixo da lista que já está na tela.
   */
  useEffect(() => {
    if (state.kind !== 'pronto') {
      return;
    }

    const restante = segundosAteExpirar(state.result);

    if (!Number.isFinite(restante)) {
      return;
    }

    const result = state.result;
    const id = setTimeout(
      () => void buscar(result.query, result),
      Math.max(0, (restante - 60) * 1000),
    );

    return () => clearTimeout(id);
  }, [state, buscar]);

  const carregando = state.kind === 'buscando';

  return (
    <div className="space-y-5">
      <SearchForm onSearch={(query) => void buscar(query)} loading={carregando} />

      {state.kind === 'idle' && <IdleState />}

      {state.kind === 'buscando' && (
        <EmAndamento state={state} reservadas={reservadas} />
      )}

      {state.kind === 'pronto' &&
        (state.result.quotes.length === 0 ? (
          <EmptyResult query={state.result.query} />
        ) : (
          <Resultado
            result={state.result}
            onRetry={repetir}
            reservadas={reservadas}
           
          />
        ))}

      {state.kind === 'indisponivel' && (
        <IndisponivelState code={state.code} onRetry={repetir} loading={false} />
      )}
    </div>
  );
}

/**
 * Tenta o canal incremental e cai para a resposta agregada se ele falhar.
 *
 * O fallback é silencioso de propósito: quem perde o streaming (um proxy que
 * bufferiza, uma conexão que corta no meio) perde a chegada em parcelas, não o
 * resultado. Não há nada aqui que valha uma mensagem na tela.
 */
async function executar(
  query: SearchQuery,
  signal: AbortSignal,
  handlers: StreamHandlers,
): Promise<SearchResponse> {
  try {
    return await buscarComStream(query, handlers, signal);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }

    registrarFalha('stream indisponível, usando POST /search', error);

    const { response } = await search(query, signal);

    return response;
  }
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A busca em andamento — e o ganho que justifica todo o canal incremental:
 * ESTA TELA PODE JÁ TER OFERTAS.
 *
 * Três casos, nesta ordem de precedência:
 *
 *  1. temos o resultado anterior desta mesma busca -> mostramos ele, estável,
 *     e trocamos uma vez só no fim (stale-while-revalidate). Misturar os lotes
 *     novos com a lista velha faria os cards dançarem sem necessidade;
 *  2. os primeiros lotes já chegaram -> mostramos as ofertas de verdade, com o
 *     progresso no rodapé. Ofertas reserváveis, não prévia: elas já estão
 *     gravadas no servidor quando o evento sai;
 *  3. nada ainda -> skeleton, que hoje dura ~1s em vez dos ~5s de antes.
 */
function EmAndamento({
  state,
  reservadas,
}: {
  state: Extract<SearchUiState, { kind: 'buscando' }>;
  reservadas: Set<string>;
}) {
  if (state.anterior) {
    return (
      <div className="space-y-4">
        <Cabecalho
          query={state.anterior.query}
          total={state.anterior.quotes.length}
          direita={<span className="text-slate-400">atualizando…</span>}
        />

        {/* Sem esmaecer a lista: ela é válida e reservável enquanto a nova não
            chega. Apagar conteúdo bom por até 5s para sinalizar "estou
            atualizando" cobra da legibilidade o que a palavra no cabeçalho já
            resolve. */}
        <ListaDeOfertas
          quotes={state.anterior.quotes}
          reservadas={reservadas}
        />

        <ProgressoBusca
          concluidos={state.concluidos}
          total={state.total}
          startedAt={state.startedAt}
          compacto
        />
      </div>
    );
  }

  if (state.parciais.length > 0) {
    return (
      <div className="space-y-4">
        <Cabecalho query={state.query} total={state.parciais.length} />

        <ListaDeOfertas
          quotes={state.parciais}
          reservadas={reservadas}
        />

        <ProgressoBusca
          concluidos={state.concluidos}
          total={state.total}
          startedAt={state.startedAt}
          compacto
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <ProgressoBusca
        concluidos={state.concluidos}
        total={state.total}
        startedAt={state.startedAt}
      />

      <SkeletonOfertas />
    </div>
  );
}

/**
 * A busca terminou.
 *
 * A parcialidade continua sendo um eixo separado de "tenho ofertas" — mas o
 * aviso mudou de registro. Antes era um bloco âmbar com ⚠️ nomeando o
 * fornecedor que caiu; agora é uma linha que diz o que a pessoa pode FAZER
 * ("buscar de novo"), sem contar de quem foi a culpa. A informação acionável é
 * a mesma; o alarme por algo que ela não controla, não.
 */
function Resultado({
  result,
  onRetry,
  reservadas,
}: {
  result: SearchResponse;
  onRetry: () => void;
  reservadas: Set<string>;
}) {
  return (
    <div className="space-y-4">
      <Cabecalho
        query={result.query}
        total={result.quotes.length}
        direita={
          result.cached && result.cachedAt ? (
            // Deixa o cache visível em vez de fingir que o resultado é fresco.
            <>
              em cache há {secondsSince(result.cachedAt)}s ·{' '}
              <button
                type="button"
                onClick={onRetry}
                className="underline hover:text-slate-700"
              >
                atualizar
              </button>
            </>
          ) : (
            `${(result.elapsedMs / 1000).toFixed(1)}s`
          )
        }
      />

      <ListaDeOfertas
        quotes={result.quotes}
        reservadas={reservadas}
      />

      {result.status === 'partial' && (
        <p className="text-center text-xs text-slate-500">
          Pode haver mais opções para esta data.{' '}
          <button
            type="button"
            onClick={onRetry}
            className="font-medium text-brand-600 underline hover:text-brand-700"
          >
            Buscar de novo
          </button>
        </p>
      )}
    </div>
  );
}

function Cabecalho({
  query,
  total,
  direita,
}: {
  query: SearchQuery;
  total: number;
  direita?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-sm font-medium text-slate-900">
        {total} {total === 1 ? 'opção' : 'opções'} de {cityOf(query.origin)} para{' '}
        {cityOf(query.destination)} em {formatDate(query.date)}
      </h2>

      {direita && <p className="numeros text-xs text-slate-500">{direita}</p>}
    </div>
  );
}

/**
 * A lista já chega ordenada por milhas crescentes — do servidor no `done`, e de
 * `mesclarOfertas` nos lotes. Por isso o primeiro é a melhor oferta e o último
 * define a escala das barras, sem precisar varrer o array.
 */
function ListaDeOfertas({
  quotes,
  reservadas,
}: {
  quotes: Quote[];
  reservadas: Set<string>;
}) {
  const milhasDaMelhor = quotes[0]?.miles ?? 0;
  const milhasDaPior = quotes[quotes.length - 1]?.miles ?? 0;

  return (
    <ul className="space-y-3">
      {quotes.map((quote, indice) => (
        <QuoteCard
          key={quote.id}
          quote={quote}
          melhorPreco={indice === 0}
          milhasDaMelhor={milhasDaMelhor}
          milhasDaPior={milhasDaPior}
          reservada={reservadas.has(quote.id)}
        />
      ))}
    </ul>
  );
}
