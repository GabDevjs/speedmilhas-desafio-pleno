import { cityOf, formatDate } from '../lib/airports';
import type { SearchResponse } from '../lib/types';
import { SupplierChips } from './supplier-status';

/**
 * Skeleton, não spinner.
 *
 * A busca pode levar quase 5 segundos — tempo em que um spinner só comunica
 * "espere". O skeleton comunica O QUE está vindo, e o contador de fornecedores
 * explica POR QUE está demorando: são três serviços externos, um deles lento.
 */
export function LoadingSkeleton({ segundos }: { segundos: number }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-slate-600">
        <span className="inline-block size-3 animate-pulse rounded-full bg-brand-600" />
        <span>
          Consultando 3 fornecedores…
          {/* Só depois de 2s. Antes disso o número é ruído: a busca pode já ter
              terminado, e mostrar "1s" para algo instantâneo parece lentidão. */}
          {segundos >= 2 && <span className="numeros text-slate-400"> {segundos}s</span>}
        </span>
      </div>

      <ul className="space-y-3" aria-hidden>
        {[0, 1, 2].map((linha) => (
          <li key={linha} className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />
                <div className="h-3 w-16 animate-pulse rounded bg-slate-100" />
              </div>
              <div className="space-y-2 text-right">
                <div className="ml-auto h-8 w-28 animate-pulse rounded bg-slate-200" />
                <div className="ml-auto h-3 w-20 animate-pulse rounded bg-slate-100" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function IdleState() {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center">
      <p className="text-sm text-slate-600">
        Escolha origem, destino e data para comparar ofertas em milhas.
      </p>
      <p className="mt-1 text-xs text-slate-400">
        Consultamos três fornecedores em paralelo e mostramos o melhor de cada.
      </p>
    </div>
  );
}

/**
 * Ninguém tem oferta — mas TODOS responderam.
 *
 * Distinguir isto de "nenhum fornecedor respondeu" é o teste de fogo do design:
 * são a mesma tela vazia com significados opostos. Aqui a informação está
 * completa e a resposta é "não há voo"; lá a informação falta.
 */
export function EmptyResult({ result }: { result: SearchResponse }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
        <p className="font-medium text-slate-900">Nenhuma oferta encontrada</p>
        <p className="mt-1 text-sm text-slate-600">
          Não há passagens em milhas de {cityOf(result.query.origin)} para{' '}
          {cityOf(result.query.destination)} em {formatDate(result.query.date)}.
        </p>
        <p className="mt-3 text-xs text-slate-400">
          Todos os fornecedores responderam — esta lista está completa.
        </p>
      </div>

      <SupplierChips suppliers={result.suppliers} />
    </div>
  );
}

/**
 * Nenhum fornecedor respondeu (HTTP 503).
 *
 * Aqui o vermelho é apropriado: não há lista, não há o que fazer além de tentar
 * de novo. Mas mesmo assim mostramos o motivo de CADA fornecedor — é a
 * diferença entre "deu erro" e "os três serviços estão fora, veja por quê".
 */
export function UnavailableState({
  result,
  onRetry,
  loading,
}: {
  result: SearchResponse;
  onRetry: () => void;
  loading: boolean;
}) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-6">
      <p className="font-semibold text-red-900">Nenhum fornecedor respondeu</p>
      <p className="mt-1 text-sm text-red-700">
        Não conseguimos nenhuma oferta para esta busca. Isso costuma ser temporário.
      </p>

      <ul className="mt-4 space-y-1.5">
        {result.suppliers.map((supplier) => (
          <li key={supplier.code} className="text-sm text-red-800">
            <span className="font-medium">{supplier.name}:</span>{' '}
            {supplier.message ?? supplier.status}
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onRetry}
        disabled={loading}
        className="mt-4 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
      >
        Tentar novamente
      </button>
    </div>
  );
}

/**
 * Falha NOSSA — a API não respondeu, a rede caiu.
 *
 * Texto diferente do estado acima de propósito: ali os fornecedores falharam e
 * o sistema funcionou; aqui o sistema é que está fora. Misturar os dois mandaria
 * o usuário tentar de novo quando o problema é do nosso lado.
 */
export function FailedState({
  message,
  onRetry,
  loading,
}: {
  message: string;
  onRetry: () => void;
  loading: boolean;
}) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-6">
      <p className="font-semibold text-red-900">Não foi possível buscar</p>
      <p className="mt-1 text-sm text-red-700">{message}</p>

      <button
        type="button"
        onClick={onRetry}
        disabled={loading}
        className="mt-4 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
      >
        Tentar novamente
      </button>
    </div>
  );
}
