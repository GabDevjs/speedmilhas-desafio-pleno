'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, search, secondsSince } from '../lib/api';
import { cityOf, formatDate } from '../lib/airports';
import type { Quote, SearchQuery, SearchUiState } from '../lib/types';
import { BookingDialog } from './booking-dialog';
import { QuoteCard } from './quote-card';
import { SearchForm } from './search-form';
import {
  EmptyResult,
  FailedState,
  IdleState,
  LoadingSkeleton,
  UnavailableState,
} from './states';
import { PartialBanner, SupplierChips } from './supplier-status';

export function SearchScreen() {
  const [state, setState] = useState<SearchUiState>({ kind: 'idle' });
  const [segundos, setSegundos] = useState(0);

  // O fluxo é sempre busca → escolha → reserva: a oferta selecionada É o estado
  // de abertura do diálogo, então não existe reservar sem ter buscado antes.
  const [reservando, setReservando] = useState<Quote | null>(null);
  // Sobrevive a uma nova busca de propósito: num acerto de cache os ids das
  // cotações são os mesmos, e o card precisa continuar dizendo "Reservada".
  const [reservadas, setReservadas] = useState<Set<string>>(() => new Set());

  // Guarda a última busca para o botão "tentar de novo" não precisar do form.
  const ultimaQuery = useRef<SearchQuery | null>(null);
  // Uma nova busca cancela a anterior. Sem isso, a resposta lenta de uma busca
  // antiga chegaria depois e sobrescreveria a nova — o usuário veria o
  // resultado de algo que já não pediu.
  const emVoo = useRef<AbortController | null>(null);

  const buscar = useCallback(async (query: SearchQuery) => {
    emVoo.current?.abort();

    const controller = new AbortController();
    emVoo.current = controller;
    ultimaQuery.current = query;

    setSegundos(0);
    setState({ kind: 'loading', startedAt: Date.now() });

    try {
      const { response, unavailable } = await search(query, controller.signal);

      setState({ kind: unavailable ? 'unavailable' : 'ready', result: response });
    } catch (error) {
      // Busca cancelada por outra mais nova: a nova já cuidou do estado.
      if (controller.signal.aborted) {
        return;
      }

      setState({
        kind: 'failed',
        message:
          error instanceof ApiError
            ? error.message
            : 'A busca demorou mais do que o esperado. Tente novamente.',
      });
    }
  }, []);

  // Contador do skeleton.
  useEffect(() => {
    if (state.kind !== 'loading') {
      return;
    }

    const id = setInterval(
      () => setSegundos(Math.floor((Date.now() - state.startedAt) / 1000)),
      250,
    );

    return () => clearInterval(id);
  }, [state]);

  const carregando = state.kind === 'loading';
  const repetir = useCallback(() => {
    if (ultimaQuery.current) {
      void buscar(ultimaQuery.current);
    }
  }, [buscar]);

  return (
    <div className="space-y-5">
      <SearchForm onSearch={(query) => void buscar(query)} loading={carregando} />

      {state.kind === 'idle' && <IdleState />}
      {state.kind === 'loading' && <LoadingSkeleton segundos={segundos} />}
      {state.kind === 'failed' && (
        <FailedState message={state.message} onRetry={repetir} loading={carregando} />
      )}
      {state.kind === 'unavailable' && (
        <UnavailableState result={state.result} onRetry={repetir} loading={carregando} />
      )}
      {state.kind === 'ready' && (
        <Resultado
          result={state.result}
          onRetry={repetir}
          reservadas={reservadas}
          onReservar={setReservando}
        />
      )}

      <BookingDialog
        quote={reservando}
        onFechar={() => setReservando(null)}
        onReservada={(quoteId) =>
          setReservadas((anteriores) => new Set(anteriores).add(quoteId))
        }
      />
    </div>
  );
}

/**
 * O estado `ready` cobre três telas diferentes, e é aqui que a decisão central
 * do RF3 aparece: a completude é um EIXO SEPARADO de "tenho ofertas".
 *
 *   ofertas + completa  -> lista com chip discreto
 *   ofertas + parcial   -> a MESMA lista, com um aviso acima
 *   sem ofertas         -> tela vazia (mas informando que a busca foi completa)
 *
 * O aviso de parcialidade não substitui nada: ele acompanha. Uma lista parcial
 * continua sendo a coisa mais útil que temos para mostrar.
 */
function Resultado({
  result,
  onRetry,
  reservadas,
  onReservar,
}: {
  result: import('../lib/types').SearchResponse;
  onRetry: () => void;
  reservadas: Set<string>;
  onReservar: (quote: Quote) => void;
}) {
  if (result.quotes.length === 0) {
    return <EmptyResult result={result} />;
  }

  const responderam = result.suppliers.filter(
    (supplier) => supplier.status === 'ok' || supplier.status === 'empty',
  ).length;

  return (
    <div className="space-y-4">
      {result.status === 'partial' && (
        <PartialBanner result={result} onRetry={onRetry} loading={false} />
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-900">
          {result.quotes.length}{' '}
          {result.quotes.length === 1 ? 'opção' : 'opções'} de {cityOf(result.query.origin)}{' '}
          para {cityOf(result.query.destination)} em {formatDate(result.query.date)}
        </h2>

        <p className="numeros text-xs text-slate-500">
          {responderam} de {result.suppliers.length} fornecedores ·{' '}
          {result.cached && result.cachedAt ? (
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
          )}
        </p>
      </div>

      <ul className="space-y-3">
        {result.quotes.map((quote, indice) => (
          <QuoteCard
            key={quote.id}
            quote={quote}
            // A lista já vem ordenada da API; o primeiro é o mais barato.
            // Não reordenamos no cliente para não divergir do backend.
            melhorPreco={indice === 0}
            reservada={reservadas.has(quote.id)}
            onReservar={onReservar}
          />
        ))}
      </ul>

      <SupplierChips suppliers={result.suppliers} />
    </div>
  );
}
