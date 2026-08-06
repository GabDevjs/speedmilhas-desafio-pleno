import { BookingFlow } from '../../../components/booking-flow';

export const metadata = {
  title: 'Reservar passagem — Speed Milhas',
};

/**
 * A reserva tem endereço próprio: `/reservar/:quoteId`.
 *
 * Server Component fino, como o `/` — só extrai o parâmetro da rota e entrega
 * ao pedaço interativo. A cotação é carregada no cliente, e não aqui, para o
 * fluxo ser um só: se ela fosse buscada no servidor, o caso "expirou enquanto a
 * página estava aberta" precisaria de um segundo caminho de dados só para ele.
 *
 * `params` é Promise nesta versão do Next.
 */
export default async function ReservarPage({
  params,
}: {
  params: Promise<{ quoteId: string }>;
}) {
  const { quoteId } = await params;

  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <BookingFlow quoteId={quoteId} />
    </main>
  );
}
