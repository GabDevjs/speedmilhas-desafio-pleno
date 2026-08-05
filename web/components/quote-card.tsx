import { formatBrl, formatMiles } from '../lib/api';
import type { Quote } from '../lib/types';

/**
 * Um card de oferta.
 *
 * A hierarquia é deliberada: milhas domina visualmente porque é o critério de
 * comparação. Tudo o mais — companhia, taxa, fornecedor — é contexto de apoio,
 * em tamanho e peso menores.
 */
export function QuoteCard({
  quote,
  melhorPreco,
  reservada,
  onReservar,
}: {
  quote: Quote;
  melhorPreco: boolean;
  reservada: boolean;
  onReservar: (quote: Quote) => void;
}) {
  return (
    <li
      className={`rounded-lg border bg-white p-4 transition-shadow hover:shadow-sm ${
        melhorPreco ? 'border-brand-600 ring-1 ring-brand-100' : 'border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-900">{quote.carrier}</span>
            {quote.carrierCode && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                {quote.carrierCode}
              </span>
            )}
            {melhorPreco && (
              <span className="rounded bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                Melhor preço
              </span>
            )}
          </div>

          <p className="mt-1 text-xs text-slate-500">via {quote.supplier}</p>
        </div>

        <div className="shrink-0 text-right">
          <p className="numeros text-3xl font-semibold text-slate-900">
            {formatMiles(quote.miles)}
          </p>
          <p className="text-xs text-slate-500">milhas</p>

          {quote.taxesBrl === null ? (
            // A sujeira do fornecedor C chegando à tela. A oferta continua
            // visível porque o preço em milhas é real e comparável — só não dá
            // para vender sem saber o custo total.
            <p className="numeros mt-1 text-sm font-medium text-warn-700">
              + taxa a confirmar
            </p>
          ) : (
            <p className="numeros mt-1 text-sm text-slate-600">
              + {formatBrl(quote.taxesBrl)}
            </p>
          )}
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
        {/* A explicação ocupa o lugar do que seria a ação: se não dá para
            reservar, a pessoa precisa saber por quê antes de procurar o botão. */}
        <p className="text-xs text-slate-500">
          {!quote.bookable
            ? 'O fornecedor não informou a taxa desta oferta, então ela ainda não pode ser reservada. O valor em milhas está correto.'
            : reservada
              ? 'Você já reservou esta oferta.'
              : ''}
        </p>

        <button
          type="button"
          onClick={() => onReservar(quote)}
          disabled={!quote.bookable || reservada}
          className="shrink-0 rounded-md border border-brand-600 px-4 py-1.5 text-sm font-medium text-brand-600 transition-colors hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400 disabled:hover:bg-transparent"
        >
          {reservada ? 'Reservada' : 'Reservar'}
        </button>
      </div>
    </li>
  );
}
