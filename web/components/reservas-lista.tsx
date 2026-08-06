'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { cityOf, formatDate, nameOf } from '../lib/airports';
import { ApiError, buscarReservas, formatBrl, formatMiles } from '../lib/api';
import { DOCUMENTOS, mascararDocumento, type TipoDocumento } from '../lib/mascaras';
import { registrarFalha } from '../lib/mensagens';
import { reservasSalvas } from '../lib/reservas';
import type { OrderResponse } from '../lib/types';

type Estado =
  | { kind: 'carregando' }
  | { kind: 'pronto'; reservas: OrderResponse[]; sumiram: number }
  | { kind: 'indisponivel'; code: string };

/**
 * As reservas feitas neste navegador.
 *
 * Os ids vêm do localStorage e os dados vêm da API — o registro local é uma
 * trilha para reencontrar, nunca a fonte da verdade. Uma reserva que existe no
 * banco e sumiu daqui é invisível; o contrário (id salvo que já não existe) é
 * tratado como normal, não como erro.
 */
export function ReservasLista() {
  const [estado, setEstado] = useState<Estado>({ kind: 'carregando' });

  useEffect(() => {
    const controller = new AbortController();
    const ids = reservasSalvas();

    buscarReservas(ids, controller.signal)
      .then((reservas) =>
        setEstado({
          kind: 'pronto',
          reservas,
          // Ids salvos que o banco já não conhece. Contamos em vez de
          // esconder: some silenciosamente é como se nunca tivessem existido.
          sumiram: ids.length - reservas.length,
        }),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        registrarFalha('carregar reservas', error);
        setEstado({
          kind: 'indisponivel',
          code: error instanceof ApiError ? error.code : 'NETWORK',
        });
      });

    return () => controller.abort();
  }, []);

  if (estado.kind === 'carregando') {
    return (
      <ul className="space-y-3" aria-hidden>
        {[0, 1].map((linha) => (
          <li
            key={linha}
            className="h-36 animate-pulse rounded-lg border border-slate-200 bg-white"
          />
        ))}
      </ul>
    );
  }

  if (estado.kind === 'indisponivel') {
    return (
      <div
        data-erro={estado.code}
        className="rounded-lg border border-slate-200 bg-white p-8 text-center"
      >
        <p className="font-medium text-slate-900">Não conseguimos carregar agora</p>
        <p className="mt-1 text-sm text-slate-600">
          Suas reservas continuam válidas. Tente de novo em instantes.
        </p>
      </div>
    );
  }

  if (estado.reservas.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 p-10 text-center">
        <p className="font-medium text-slate-900">Você ainda não fez nenhuma reserva</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
          Quando reservar, ela aparece aqui — neste navegador. Não há login, então
          a lista não acompanha você para outro aparelho.
        </p>

        <Link
          href="/"
          className="mt-5 inline-block rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
        >
          Buscar passagens
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        {estado.reservas.length}{' '}
        {estado.reservas.length === 1 ? 'reserva feita' : 'reservas feitas'} neste
        navegador.
      </p>

      <ul className="space-y-3">
        {estado.reservas.map((reserva) => (
          <CardDeReserva key={reserva.id} reserva={reserva} />
        ))}
      </ul>

      {estado.sumiram > 0 && (
        <p className="text-xs text-slate-400">
          {estado.sumiram === 1
            ? 'Uma reserva antiga não está mais disponível para consulta.'
            : `${estado.sumiram} reservas antigas não estão mais disponíveis para consulta.`}
        </p>
      )}
    </div>
  );
}

function CardDeReserva({ reserva }: { reserva: OrderResponse }) {
  const { trecho, total, passageiro, quote } = reserva;

  return (
    <li className="entra rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">
            {cityOf(trecho.origin)} → {cityOf(trecho.destination)}
          </p>
          <p className="numeros mt-0.5 text-xs text-slate-500">
            {trecho.origin} · {nameOf(trecho.origin)}
          </p>
          <p className="numeros text-xs text-slate-500">
            {trecho.destination} · {nameOf(trecho.destination)}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="numeros text-xl font-semibold leading-tight text-slate-900">
            {formatMiles(total.miles)}
            <span className="ml-1 text-xs font-normal text-slate-500">milhas</span>
          </p>
          <p className="numeros mt-0.5 text-sm text-slate-600">
            + {formatBrl(total.taxesBrl)}
          </p>
        </div>
      </div>

      <dl className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-sm">
        <Linha rotulo="Ida">
          <span className="numeros">{formatDate(trecho.date)}</span>
        </Linha>
        <Linha rotulo="Companhia">
          {quote.carrier}
          {quote.carrierCode && (
            <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">
              {quote.carrierCode}
            </span>
          )}
        </Linha>
        <Linha rotulo="Passageiro">{passageiro.nome}</Linha>

        {/* O documento volta do banco SEM máscara; a formatação é reaplicada
            aqui a partir do tipo que a reserva guardou. */}
        {passageiro.documento && (
          <Linha rotulo={rotuloDoDocumento(passageiro.documentoTipo)}>
            <span className="numeros">
              {formatarDocumento(passageiro.documento, passageiro.documentoTipo)}
            </span>
          </Linha>
        )}

        <Linha rotulo="Código">
          <span className="numeros text-xs">{reserva.id}</span>
        </Linha>
        <Linha rotulo="Reservada em">
          <span className="numeros">{formatarQuando(reserva.createdAt)}</span>
        </Linha>
      </dl>
    </li>
  );
}

function formatarDocumento(documento: string, tipo: string | null): string {
  return tipo && tipo in DOCUMENTOS
    ? mascararDocumento(documento, tipo as TipoDocumento)
    : documento;
}

function rotuloDoDocumento(tipo: string | null): string {
  return tipo && tipo in DOCUMENTOS ? DOCUMENTOS[tipo as TipoDocumento].rotulo : 'Documento';
}

/**
 * Data e hora da reserva, no fuso de quem olha.
 *
 * `toLocaleString` e não uma formatação nossa: aqui o instante importa (duas
 * reservas no mesmo dia precisam ser distinguíveis), e é o único lugar do
 * projeto onde a hora é conteúdo em vez de detalhe.
 */
function formatarQuando(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-slate-500">{rotulo}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  );
}
