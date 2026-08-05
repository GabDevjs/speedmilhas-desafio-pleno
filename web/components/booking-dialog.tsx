'use client';

import { useEffect, useRef, useState } from 'react';

import {
  ApiError,
  criarReserva,
  formatBrl,
  formatMiles,
  novaChaveIdempotencia,
} from '../lib/api';
import type { OrderResponse, Quote } from '../lib/types';

type Envio =
  | { kind: 'parado' }
  | { kind: 'enviando' }
  | { kind: 'erro'; texto: string; podeRepetir: boolean }
  | { kind: 'ok'; order: OrderResponse; replay: boolean };

/**
 * O segundo passo do fluxo: escolher a oferta, informar o passageiro, reservar.
 *
 * Usa o <dialog> nativo em vez de uma div com position:fixed. Ele já traz
 * armadilha de foco, inerte no resto da página, Escape e backdrop — quatro
 * coisas que um modal caseiro erra e que ninguém percebe até testar com
 * teclado.
 *
 * ─── SOBRE A CHAVE DE IDEMPOTÊNCIA ──────────────────────────────────────────
 *
 * A chave pertence à TENTATIVA de reserva, não à requisição. Ela é criada uma
 * vez e reenviada em toda repetição do MESMO pedido — é isso que faz dois
 * cliques, ou duas instâncias da API atendendo em paralelo, produzirem uma
 * reserva só.
 *
 * O detalhe que quase todo mundo erra: se o usuário corrigir o nome depois de
 * uma falha e reenviar, o pedido não é mais o mesmo. Reusar a chave ali faria
 * a API responder 409 IDEMPOTENCY_KEY_CONFLICT — e com razão, porque mesma
 * chave com corpo diferente é erro do cliente, não repetição. Por isso a chave
 * é indexada por uma ASSINATURA do payload: mesmo pedido reusa, pedido
 * alterado ganha chave nova.
 *
 * Reabrir o diálogo zera a chave: aí é outra tentativa.
 * ────────────────────────────────────────────────────────────────────────────
 */
export function BookingDialog({
  quote,
  onFechar,
  onReservada,
}: {
  /** null = fechado. A oferta escolhida é o próprio estado de abertura. */
  quote: Quote | null;
  onFechar: () => void;
  onReservada: (quoteId: string, order: OrderResponse) => void;
}) {
  const [nome, setNome] = useState('');
  const [documento, setDocumento] = useState('');
  const [envio, setEnvio] = useState<Envio>({ kind: 'parado' });

  const dialogo = useRef<HTMLDialogElement>(null);
  const chave = useRef<{ valor: string; assinatura: string } | null>(null);

  // Abre e fecha o <dialog> de verdade. `showModal()` é o que ativa o backdrop
  // e o inerte — só renderizar o elemento deixaria ele visível e sem nenhuma
  // dessas garantias.
  useEffect(() => {
    const elemento = dialogo.current;

    if (!elemento) {
      return;
    }

    if (quote && !elemento.open) {
      elemento.showModal();
    }

    if (!quote && elemento.open) {
      elemento.close();
    }
  }, [quote]);

  // Nova oferta = nova tentativa. O nome digitado sobrevive (é a mesma pessoa
  // comprando), mas a chave e o resultado anterior, não.
  useEffect(() => {
    chave.current = null;
    setEnvio({ kind: 'parado' });
  }, [quote?.id]);

  function chaveDe(assinatura: string): string {
    if (chave.current?.assinatura === assinatura) {
      return chave.current.valor;
    }

    const valor = novaChaveIdempotencia();

    chave.current = { valor, assinatura };

    return valor;
  }

  async function enviar(event: React.FormEvent): Promise<void> {
    event.preventDefault();

    // O botão desabilitado durante o envio é conforto visual; ele não protege
    // nada (o usuário pode dar Enter, a aba pode ser duplicada). A garantia de
    // verdade é a chave logo abaixo.
    if (!quote || envio.kind === 'enviando') {
      return;
    }

    const passageiro = { nome: nome.trim(), documento: documento.trim() };

    if (!passageiro.nome) {
      return;
    }

    const idempotencyKey = chaveDe(
      `${quote.id}|${passageiro.nome}|${passageiro.documento}`,
    );

    setEnvio({ kind: 'enviando' });

    try {
      const { order, replay } = await criarReserva({
        quoteId: quote.id,
        passageiro,
        idempotencyKey,
      });

      setEnvio({ kind: 'ok', order, replay });
      onReservada(quote.id, order);
    } catch (error) {
      setEnvio(
        error instanceof ApiError
          ? { kind: 'erro', ...interpretar(error) }
          : {
              kind: 'erro',
              texto:
                'A reserva demorou mais do que o esperado. Tentar de novo é ' +
                'seguro: usamos a mesma chave e ela não duplica.',
              podeRepetir: true,
            },
      );
    }
  }

  const enviando = envio.kind === 'enviando';

  return (
    <dialog
      ref={dialogo}
      aria-labelledby="titulo-reserva"
      onClose={onFechar}
      // Escape no meio do envio deixaria a pessoa sem saber se reservou.
      onCancel={(event) => {
        if (enviando) {
          event.preventDefault();
        }
      }}
      // Com p-0 no <dialog> e o conteúdo num filho, o único clique cujo alvo é
      // o próprio elemento vem do backdrop.
      onClick={(event) => {
        if (event.target === dialogo.current && !enviando) {
          onFechar();
        }
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/40"
    >
      {quote && (
        <div className="p-5">
          <div className="flex items-start justify-between gap-4">
            <h2 id="titulo-reserva" className="text-base font-semibold">
              {envio.kind === 'ok' ? 'Reserva confirmada' : 'Confirmar reserva'}
            </h2>

            <button
              type="button"
              onClick={onFechar}
              disabled={enviando}
              aria-label="Fechar"
              className="-m-1 rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
            >
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" aria-hidden="true">
                <path
                  d="m4 4 8 8M12 4l-8 8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          <ResumoDaOferta quote={quote} />

          {envio.kind === 'ok' ? (
            <Confirmacao order={envio.order} replay={envio.replay} onFechar={onFechar} />
          ) : (
            <form onSubmit={enviar} className="mt-4 space-y-3">
              <CampoTexto
                rotulo="Nome do passageiro"
                value={nome}
                onChange={setNome}
                placeholder="Como está no documento"
                autoComplete="name"
                required
              />

              <CampoTexto
                rotulo="Documento"
                dica="opcional"
                value={documento}
                onChange={setDocumento}
                placeholder="CPF ou passaporte"
                inputMode="numeric"
              />

              {envio.kind === 'erro' && (
                <p
                  role="alert"
                  className={`rounded-md border px-3 py-2 text-sm ${
                    envio.podeRepetir
                      ? 'border-warn-200 bg-warn-50 text-warn-900'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {envio.texto}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onFechar}
                  disabled={enviando}
                  className="rounded-md px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={enviando}
                  className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:opacity-60"
                >
                  {enviando
                    ? 'Reservando…'
                    : envio.kind === 'erro' && envio.podeRepetir
                      ? 'Tentar de novo'
                      : 'Confirmar reserva'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </dialog>
  );
}

function ResumoDaOferta({ quote }: { quote: Quote }) {
  return (
    <div className="mt-4 rounded-lg bg-slate-50 p-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">{quote.carrier}</span>
        <span className="numeros text-lg font-semibold">
          {formatMiles(quote.miles)}
          <span className="ml-1 text-xs font-normal text-slate-500">milhas</span>
        </span>
      </div>

      <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-slate-500">
        <span>via fornecedor {quote.supplier}</span>
        <span className="numeros">
          {quote.taxesBrl === null ? '—' : `+ ${formatBrl(quote.taxesBrl)} de taxas`}
        </span>
      </div>
    </div>
  );
}

function Confirmacao({
  order,
  replay,
  onFechar,
}: {
  order: OrderResponse;
  replay: boolean;
  onFechar: () => void;
}) {
  return (
    <div className="mt-4">
      <dl className="space-y-2 text-sm">
        <Linha rotulo="Código">
          <span className="numeros text-xs">{order.id}</span>
        </Linha>
        <Linha rotulo="Passageiro">{order.passageiro.nome}</Linha>
        <Linha rotulo="Total">
          <span className="numeros">
            {formatMiles(order.total.miles)} milhas + {formatBrl(order.total.taxesBrl)}
          </span>
        </Linha>
      </dl>

      {replay && (
        /* O RF2 ficando visível na tela.
         *
         * Sem isto, a única prova de que a idempotência funciona estaria nos
         * testes. Aqui a pessoa que clicou duas vezes vê, com todas as letras,
         * que a segunda não criou nada. */
        <p className="mt-3 rounded-md border border-warn-200 bg-warn-50 px-3 py-2 text-xs text-warn-900">
          Reconhecemos esta requisição como repetição da anterior e devolvemos a
          reserva original. Nenhuma reserva nova foi criada.
        </p>
      )}

      <div className="flex justify-end pt-4">
        <button
          type="button"
          onClick={onFechar}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
        >
          Fechar
        </button>
      </div>
    </div>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-slate-500">{rotulo}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  );
}

function CampoTexto({
  rotulo,
  dica,
  value,
  onChange,
  ...resto
}: {
  rotulo: string;
  dica?: string;
  value: string;
  onChange: (valor: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline gap-2 text-xs font-medium text-slate-600">
        {rotulo}
        {dica && <span className="font-normal text-slate-400">{dica}</span>}
      </span>

      <input
        {...resto}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-[38px] w-full rounded-md border border-slate-300 px-3 text-sm transition-colors hover:border-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
      />
    </label>
  );
}

/**
 * Traduz o `code` da API em texto e, mais importante, decide se repetir faz
 * sentido. Um botão "tentar de novo" numa cotação expirada só produz o mesmo
 * 410 — a saída dali é refazer a busca, e o texto tem que dizer isso.
 */
function interpretar(error: ApiError): { texto: string; podeRepetir: boolean } {
  switch (error.code) {
    case 'QUOTE_EXPIRED':
      return {
        texto:
          'Esta cotação expirou. Faça a busca novamente para ver os preços ' +
          'atualizados.',
        podeRepetir: false,
      };

    case 'QUOTE_NOT_FOUND':
      return {
        texto: 'Esta oferta não existe mais. Refaça a busca.',
        podeRepetir: false,
      };

    case 'QUOTE_NOT_BOOKABLE':
      return {
        texto:
          'O fornecedor não informou a taxa desta oferta, então ela não pode ' +
          'ser reservada.',
        podeRepetir: false,
      };

    case 'QUOTE_ALREADY_BOOKED':
      return {
        texto: 'Esta oferta já foi reservada. Escolha outra da lista.',
        podeRepetir: false,
      };

    case 'IDEMPOTENCY_KEY_CONFLICT':
      return {
        texto:
          'Os dados mudaram no meio de uma tentativa já iniciada. Feche e ' +
          'comece a reserva de novo.',
        podeRepetir: false,
      };

    case 'NETWORK':
      return { texto: error.message, podeRepetir: true };

    default:
      return { texto: error.message, podeRepetir: true };
  }
}
