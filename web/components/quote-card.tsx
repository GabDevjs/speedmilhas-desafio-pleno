import Link from 'next/link';

import { formatBrl, formatMiles } from '../lib/api';
import type { Quote } from '../lib/types';

/**
 * Um card de oferta.
 *
 * A hierarquia é deliberada: milhas domina visualmente porque é o critério de
 * comparação. Tudo o mais — companhia, taxa, procedência — é contexto de apoio.
 *
 * A barra e o "+2.500 vs. a melhor" existem porque uma coluna de números
 * alinhados é LEGÍVEL, não COMPARÁVEL: para saber se 21.000 é muito pior que
 * 18.500 a pessoa precisa fazer a conta. A barra responde no olho e o delta
 * responde exato — nenhum dos dois substitui o outro.
 *
 * A barra é proporcional ao maior valor da lista, começando do zero. Esticar a
 * escala para exagerar as diferenças deixaria a comparação mais "clara" e
 * mentiria sobre a proporção; num produto que vende preço, isso não se faz.
 */
export function QuoteCard({
  quote,
  melhorPreco,
  milhasDaMelhor,
  milhasDaPior,
  reservada,
}: {
  quote: Quote;
  melhorPreco: boolean;
  milhasDaMelhor: number;
  /** Maior valor da lista visível — define a escala da barra. */
  milhasDaPior: number;
  reservada: boolean;
}) {
  const proporcao = milhasDaPior > 0 ? quote.miles / milhasDaPior : 1;
  const diferenca = quote.miles - milhasDaMelhor;

  return (
    <li
      className={`entra rounded-lg border bg-white p-4 transition-shadow hover:shadow-sm ${
        melhorPreco ? 'border-brand-600 ring-1 ring-brand-100' : 'border-slate-200'
      }`}
    >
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

      <div className="mt-3 flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          {/* aria-hidden: a barra é a mesma informação do número ao lado, em
              outra modalidade. Anunciá-la de novo só alongaria a leitura. */}
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                melhorPreco ? 'bg-brand-600' : 'bg-slate-300'
              }`}
              style={{ width: `${Math.max(4, proporcao * 100)}%` }}
            />
          </div>

          <p className="numeros mt-2 text-xs text-slate-500">
            via parceiro {quote.supplier}
            {diferenca > 0 && (
              <span className="text-slate-400">
                {' · '}+{formatMiles(diferenca)} vs. a melhor
              </span>
            )}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="numeros text-2xl font-semibold leading-tight text-slate-900">
            {formatMiles(quote.miles)}
            <span className="ml-1 text-xs font-normal text-slate-500">milhas</span>
          </p>

          {quote.taxesBrl === null ? (
            // A oferta continua na lista porque o preço em milhas é real e
            // comparável — descartá-la esconderia justamente a mais barata.
            <p className="numeros mt-0.5 text-sm font-medium text-warn-700">
              taxa não informada
            </p>
          ) : (
            <p className="numeros mt-0.5 text-sm text-slate-600">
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
            ? 'Sem o valor das taxas não dá para fechar a compra.'
            : reservada
              ? 'Você já reservou esta oferta.'
              : ''}
        </p>

        {/* Reservar é NAVEGAÇÃO, não ação — então é um link, não um botão.
            Ganha de graça o que um <button onClick={router.push}> não dá:
            prefetch da rota ao entrar em viewport, abrir em nova aba, copiar
            endereço, e o anúncio correto para leitor de tela.

            Quando não dá para reservar, vira <span>: link desabilitado não
            existe, e um <a> sem href some da ordem de tabulação em vez de
            aparecer como indisponível. */}
        {quote.bookable && !reservada ? (
          <Link
            href={`/reservar/${quote.id}`}
            className="shrink-0 rounded-md border border-brand-600 px-4 py-1.5 text-sm font-medium text-brand-600 transition-colors hover:bg-brand-50"
          >
            Reservar
          </Link>
        ) : (
          <span
            aria-disabled
            className="shrink-0 cursor-not-allowed rounded-md border border-slate-200 px-4 py-1.5 text-sm font-medium text-slate-400"
          >
            {reservada ? 'Reservada' : 'Reservar'}
          </span>
        )}
      </div>
    </li>
  );
}
