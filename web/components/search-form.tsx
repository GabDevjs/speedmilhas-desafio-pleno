'use client';

import { useState } from 'react';

import { AIRPORTS, todayIso } from '../lib/airports';
import type { SearchQuery } from '../lib/types';

export function SearchForm({
  onSearch,
  loading,
}: {
  onSearch: (query: SearchQuery) => void;
  loading: boolean;
}) {
  const [origin, setOrigin] = useState('GRU');
  const [destination, setDestination] = useState('GIG');
  const [date, setDate] = useState(todayIso());
  const [erro, setErro] = useState<string | null>(null);

  function submeter(event: React.FormEvent): void {
    event.preventDefault();

    // Validação antes de qualquer requisição: é a única regra que dá para
    // conferir sem consultar ninguém, e um 400 aqui seria ida e volta à toa.
    if (origin === destination) {
      setErro('Origem e destino devem ser diferentes.');
      return;
    }

    setErro(null);
    onSearch({ origin, destination, date });
  }

  return (
    <form onSubmit={submeter} className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto]">
        <Campo rotulo="Origem">
          <select
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {AIRPORTS.map((airport) => (
              <option key={airport.code} value={airport.code}>
                {airport.code} — {airport.city}
              </option>
            ))}
          </select>
        </Campo>

        <Campo rotulo="Destino">
          <select
            value={destination}
            onChange={(event) => setDestination(event.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {AIRPORTS.map((airport) => (
              <option key={airport.code} value={airport.code}>
                {airport.code} — {airport.city}
              </option>
            ))}
          </select>
        </Campo>

        <Campo rotulo="Data">
          <input
            type="date"
            value={date}
            min={todayIso()}
            onChange={(event) => setDate(event.target.value)}
            className="numeros w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </Campo>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={loading}
            className="h-[38px] w-full rounded-md bg-brand-600 px-5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 sm:w-auto"
          >
            {loading ? 'Buscando…' : 'Buscar'}
          </button>
        </div>
      </div>

      {erro && <p className="mt-2 text-sm text-red-600">{erro}</p>}
    </form>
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
