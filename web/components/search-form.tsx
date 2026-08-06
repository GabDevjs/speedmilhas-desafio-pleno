'use client';

import { useEffect, useRef, useState } from 'react';

import { AIRPORTS } from '../lib/airports';
import { hojeIso } from '../lib/calendar';
import { aquecer } from '../lib/prefetch';
import type { SearchQuery } from '../lib/types';
import { DatePicker } from './date-picker';

export function SearchForm({
  onSearch,
  loading,
}: {
  onSearch: (query: SearchQuery) => void;
  loading: boolean;
}) {
  const [origin, setOrigin] = useState('GRU');
  const [destination, setDestination] = useState('GIG');
  const [date, setDate] = useState(hojeIso);

  const jaBuscou = useRef(false);

  /**
   * AQUECE A BUSCA ANTES DO CLIQUE.
   *
   * O formulário nasce preenchido (GRU → GIG, hoje) e leva alguns segundos até
   * alguém decidir e clicar. Esse tempo é grátis: buscar durante ele faz o
   * clique cair no cache e responder na hora.
   *
   * A espera de 700ms não é enfeite. O fornecedor B tem rate limit de 5 req/s
   * por IP, então disparar a cada tecla ou a cada troca de select gastaria o
   * balde que a busca de verdade vai precisar. Aquecemos quando a escolha
   * ASSENTA, não enquanto ela acontece — e uma vez só por combinação, o que o
   * cache do lib/prefetch garante.
   *
   * Depois da primeira busca real o aquecimento para: dali em diante o usuário
   * está lendo resultados, e mexer no formulário passa a ser refinamento, não
   * hesitação.
   */
  useEffect(() => {
    if (!destination || loading || jaBuscou.current) {
      return;
    }

    const id = setTimeout(() => void aquecer({ origin, destination, date }), 700);

    return () => clearTimeout(id);
  }, [origin, destination, date, loading]);

  /**
   * Trocar a origem pode invalidar o destino já escolhido.
   *
   * Limpar em vez de "corrigir sozinho": escolher um destino no lugar da
   * pessoa seria adivinhar. Um campo vazio com o botão desabilitado diz
   * exatamente o que falta.
   */
  function trocarOrigem(nova: string): void {
    setOrigin(nova);

    if (destination === nova) {
      setDestination('');
    }
  }

  function submeter(event: React.FormEvent): void {
    event.preventDefault();

    if (!destination) {
      return;
    }

    jaBuscou.current = true;
    onSearch({ origin, destination, date });
  }

  return (
    <form onSubmit={submeter} className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto]">
        <Campo rotulo="Origem">
          <Seletor value={origin} onChange={trocarOrigem} />
        </Campo>

        <Campo rotulo="Destino">
          {/*
            O destino mostra os oito aeroportos e DESABILITA o que está como
            origem, em vez de escondê-lo.
            A lista não muda de tamanho nem de ordem quando a origem troca: o
            item continua no lugar, apenas cinza. Filtrar faria as opções
            pularem de posição a cada mudança de origem.
          */}
          <Seletor
            value={destination}
            onChange={setDestination}
            placeholder="Selecione o destino"
            bloqueado={origin}
          />
        </Campo>

        {/* Fora do <Campo>: aquele rótulo é um <label>, e o gatilho do seletor
            de data é um <button>. Botão dentro de label reage ao clique no
            texto do rótulo — o popover abriria sozinho. Aqui o vínculo é feito
            por aria-labelledby. */}
        <div>
          <span
            id="rotulo-data"
            className="mb-1 block text-xs font-medium text-slate-600"
          >
            Data
          </span>

          <DatePicker
            value={date}
            min={hojeIso()}
            onChange={setDate}
            rotuladoPor="rotulo-data"
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={loading || !destination}
            className="h-[38px] w-full whitespace-nowrap rounded-md bg-brand-600 px-5 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {loading ? 'Buscando…' : 'Buscar passagens'}
          </button>
        </div>
      </div>
    </form>
  );
}

function Seletor({
  value,
  onChange,
  placeholder,
  bloqueado,
}: {
  value: string;
  onChange: (code: string) => void;
  placeholder?: string;
  /** Código que aparece na lista mas não pode ser escolhido. */
  bloqueado?: string;
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-[38px] w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 transition-colors hover:border-slate-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
    >
      {placeholder && <option value="">{placeholder}</option>}

      {AIRPORTS.map((airport) => (
        <option
          key={airport.code}
          value={airport.code}
          disabled={airport.code === bloqueado}
        >
          {airport.code} — {airport.name}
        </option>
      ))}
    </select>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-slate-600">{rotulo}</span>
      {children}
    </label>
  );
}
