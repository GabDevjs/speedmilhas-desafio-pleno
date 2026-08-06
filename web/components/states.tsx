import { cityOf, formatDate } from '../lib/airports';
import { BUSCA_SEM_RESULTADO } from '../lib/mensagens';
import type { SearchQuery } from '../lib/types';

export function IdleState() {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center">
      <p className="text-sm text-slate-600">
        Escolha origem, destino e data para comparar ofertas em milhas.
      </p>
      <p className="mt-1 text-xs text-slate-400">
        As ofertas aparecem conforme chegam — você não precisa esperar todas.
      </p>
    </div>
  );
}

/**
 * Ninguém tem oferta para esta rota — e a busca funcionou.
 *
 * Distinguir isto de "não conseguimos buscar" é o teste de fogo do design: são
 * a mesma tela vazia com significados opostos. Aqui a informação está completa e
 * a resposta é "não há voo", então o texto é conclusivo e não convida a repetir.
 * Lá a informação falta, e repetir é exatamente o que faz sentido.
 */
export function EmptyResult({ query }: { query: SearchQuery }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
      <p className="font-medium text-slate-900">Nenhuma oferta encontrada</p>
      <p className="mt-1 text-sm text-slate-600">
        Não há passagens em milhas de {cityOf(query.origin)} para{' '}
        {cityOf(query.destination)} em {formatDate(query.date)}.
      </p>
      <p className="mt-3 text-xs text-slate-400">
        Tente outra data ou outro destino.
      </p>
    </div>
  );
}

/**
 * Não há lista para mostrar.
 *
 * ─── UMA TELA SÓ PARA DUAS CAUSAS, DE PROPÓSITO ─────────────────────────────
 *
 * Antes eram duas: uma para "os três fornecedores caíram" (HTTP 503, com o
 * motivo de cada um) e outra para "a nossa API não respondeu". A separação era
 * tecnicamente correta e praticamente inútil — as duas causas descrevem a NOSSA
 * infraestrutura, e quem está comprando passagem tem a mesma pergunta ("e
 * agora?") e a mesma saída ("tentar de novo") nos dois casos.
 *
 * A causa não se perdeu: ela vai no `data-erro` abaixo e no console. Quem
 * precisa dela é quem mantém o sistema, e essa pessoa tem o DevTools aberto.
 *
 * Cor neutra em vez de vermelha: vermelho pede que alguém conserte alguma
 * coisa, e não há nada que o usuário possa consertar aqui.
 * ────────────────────────────────────────────────────────────────────────────
 */
export function IndisponivelState({
  code,
  onRetry,
  loading,
}: {
  /** Só para depuração — nunca é exibido. */
  code: string;
  onRetry: () => void;
  loading: boolean;
}) {
  return (
    <div
      data-erro={code}
      className="rounded-lg border border-slate-200 bg-white p-8 text-center"
    >
      <p className="font-medium text-slate-900">{BUSCA_SEM_RESULTADO.titulo}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
        {BUSCA_SEM_RESULTADO.texto}
      </p>

      <button
        type="button"
        onClick={onRetry}
        disabled={loading}
        className="mt-5 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:opacity-50"
      >
        {BUSCA_SEM_RESULTADO.acao}
      </button>
    </div>
  );
}
