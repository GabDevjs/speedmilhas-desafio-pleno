'use client';

import { useEffect, useState } from 'react';

/**
 * A API garante resposta em até 6 segundos. É o único número honesto que
 * temos para estimar o avanço entre um parceiro e outro.
 */
const TETO_MS = 6000;

/**
 * A barra de progresso da busca.
 *
 * ─── POR QUE ELA TEM O PRÓPRIO RELÓGIO ──────────────────────────────────────
 *
 * O contador de segundos vivia na SearchScreen, e o setInterval de 250ms
 * re-renderizava a árvore inteira quatro vezes por segundo durante a busca —
 * formulário, calendário e diálogo de reserva juntos, nenhum deles mudando.
 * Aqui embaixo o mesmo timer só repinta a própria barra.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * O avanço combina DUAS medidas reais, e nunca inventa uma terceira:
 *
 *  - `concluidos / total`, que salta quando um parceiro entrega de fato;
 *  - o tempo decorrido contra o teto de 6s, que faz a barra andar no intervalo
 *    entre uma entrega e outra.
 *
 * Sem a segunda, a barra ficaria parada por até 3,5s esperando o parceiro mais
 * lento e pareceria travada. Sem a primeira, seria pura animação. O `max` entre
 * as duas nunca ultrapassa 95% antes do fim: a barra não chega em 100% enquanto
 * ainda houver o que chegar.
 */
export function ProgressoBusca({
  concluidos,
  total,
  startedAt,
  compacto = false,
}: {
  concluidos: number;
  total: number;
  startedAt: number;
  /** true = rodapé de uma lista que já tem ofertas; false = tela de espera. */
  compacto?: boolean;
}) {
  const [agora, setAgora] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setAgora(Date.now()), 250);

    return () => clearInterval(id);
  }, []);

  const porEntrega = total > 0 ? concluidos / total : 0;
  const porTempo = Math.min((agora - startedAt) / TETO_MS, 1);
  const fracao = Math.min(Math.max(porEntrega, porTempo * 0.9), 0.95);

  return (
    <div className={compacto ? '' : 'space-y-2'}>
      <div className="flex items-center gap-2 text-sm text-slate-600">
        <span className="inline-block size-2 animate-pulse rounded-full bg-brand-600" />
        <span>{compacto ? 'Procurando mais opções…' : 'Procurando as melhores ofertas…'}</span>
      </div>

      <div
        className={`h-1 w-full overflow-hidden rounded-full bg-slate-100 ${
          compacto ? 'mt-2' : ''
        }`}
        role="progressbar"
        aria-label="Progresso da busca"
      >
        <div
          className="h-full rounded-full bg-brand-600 transition-[width] duration-300 ease-out"
          style={{ width: `${fracao * 100}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Cards fantasma para a espera sem nenhuma oferta ainda.
 *
 * Skeleton e não spinner: o spinner comunica "espere", o skeleton comunica O
 * QUE está vindo. Com o canal incremental essa espera encurtou muito — a
 * primeira oferta costuma chegar em ~1s — mas ela ainda existe.
 */
export function SkeletonOfertas() {
  return (
    <ul className="space-y-3" aria-hidden>
      {[0, 1, 2].map((linha) => (
        <li key={linha} className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="h-4 w-24 animate-pulse rounded bg-slate-200" />

          <div className="mt-3 flex items-end justify-between gap-4">
            <div className="flex-1 space-y-2">
              <div className="h-2 w-full animate-pulse rounded-full bg-slate-100" />
              <div className="h-3 w-24 animate-pulse rounded bg-slate-100" />
            </div>

            <div className="space-y-2 text-right">
              <div className="ml-auto h-7 w-28 animate-pulse rounded bg-slate-200" />
              <div className="ml-auto h-3 w-20 animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
