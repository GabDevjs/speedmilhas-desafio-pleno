import type { QuoteResponse } from './search-response.types';

/**
 * Por que esta cotação pode (ou não) ser reservada agora.
 *
 * É o mesmo conjunto de recusas que o `POST /orders` aplica — `QUOTE_EXPIRED`,
 * `QUOTE_NOT_BOOKABLE`, `QUOTE_ALREADY_BOOKED` — só que consultável ANTES de
 * tentar. A página de reserva usa isso para não oferecer um botão que já sabe
 * que vai falhar; o `POST /orders` continua sendo a autoridade, porque entre a
 * consulta e o clique alguém pode ter tomado o assento.
 */
export type QuoteAvailability =
  | 'available'
  | 'expired'
  | 'not_bookable'
  | 'already_booked';

export interface QuoteDetailResponse {
  quote: QuoteResponse;
  /** A busca que gerou esta cotação — a página mostra a rota e a data. */
  query: { origin: string; destination: string; date: string };
  availability: QuoteAvailability;
}
