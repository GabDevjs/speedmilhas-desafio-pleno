import Link from 'next/link';

import { SearchScreen } from '../components/search-screen';

/**
 * Continua sendo Server Component: só o pedaço interativo (SearchScreen) vai
 * para o cliente.
 *
 * A busca em si é feita no cliente, chamando a API direto. Server Component não
 * caberia aqui — POST /search é disparado por interação e tem efeito colateral
 * (persiste as cotações), e os estados de carregamento incremental são
 * preocupação de cliente por natureza. Um route handler de proxy só somaria um
 * salto de rede e distorceria os elapsedMs que a tela mostra.
 */
export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Speed Milhas</h1>
          <p className="mt-1 text-sm text-slate-600">
            Compare passagens em milhas de três fornecedores em uma busca só.
          </p>
        </div>

        <Link
          href="/reservas"
          className="shrink-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-white"
        >
          Minhas reservas
        </Link>
      </header>

      <SearchScreen />
    </main>
  );
}
