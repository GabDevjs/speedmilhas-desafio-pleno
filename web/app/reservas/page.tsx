import Link from 'next/link';

import { ReservasLista } from '../../components/reservas-lista';

export const metadata = {
  title: 'Minhas reservas — Speed Milhas',
};

/**
 * As reservas feitas neste navegador.
 *
 * Server Component fino, como as outras páginas: a lista é client-side porque
 * quem sabe QUAIS reservas são "minhas" é o localStorage, e o servidor não tem
 * como saber — não há login. Ver `web/lib/reservas.ts`.
 */
export default function ReservasPage() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 transition-colors hover:text-slate-800"
      >
        <span aria-hidden>←</span> Voltar para a busca
      </Link>

      <h1 className="mt-3 text-2xl font-semibold text-slate-900">Minhas reservas</h1>
      <p className="mt-1 mb-6 text-sm text-slate-600">
        Tudo o que você reservou por aqui.
      </p>

      <ReservasLista />
    </main>
  );
}
