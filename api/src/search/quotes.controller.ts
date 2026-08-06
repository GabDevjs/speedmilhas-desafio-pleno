import { Controller, Get, NotFoundException, Param } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import type { QuoteDetailResponse, QuoteAvailability } from './dto/quote-detail.types';
import { toQuoteResponse } from './search-response.mapper';

/**
 * `GET /quotes/:id` — uma cotação sozinha, com o contexto da busca que a gerou.
 *
 * Existe porque a reserva virou uma PÁGINA PRÓPRIA (`/reservar/:quoteId`), e uma
 * página precisa se sustentar sem depender do que estava na memória do
 * navegador. Recarregar a aba, colar o link em outro lugar ou abrir em nova aba
 * têm que funcionar; antes, quando a reserva era um diálogo, a cotação vinha do
 * estado da tela de busca e nada disso existia.
 *
 * Fica em `search/` e não em `orders/` porque é a busca que cria e é dona das
 * linhas de Quote. O que a reserva faz com elas é outro assunto.
 *
 * Note que expiração e "já reservada" NÃO viram erro HTTP aqui. A página quer
 * mostrar a oferta de qualquer jeito — inclusive para explicar por que não dá
 * para reservá-la. Devolver 410 obrigaria a tela a inventar o que exibir.
 */
@Controller('quotes')
export class QuotesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get(':id')
  async findOne(@Param('id') id: string): Promise<QuoteDetailResponse> {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: { search: true, order: true },
    });

    if (!quote) {
      throw new NotFoundException({
        code: 'QUOTE_NOT_FOUND',
        message: 'Cotação não encontrada.',
      });
    }

    return {
      quote: toQuoteResponse(quote),
      query: {
        origin: quote.search.origin,
        destination: quote.search.destination,
        date: quote.search.departureDate,
      },
      availability: this.availabilityOf(quote),
    };
  }

  /**
   * A ordem importa: uma cotação já reservada e também expirada deve dizer
   * "já reservada". O prazo deixou de ser relevante no instante em que alguém
   * a tomou, e mandar a pessoa refazer a busca por causa do prazo esconderia o
   * motivo real.
   */
  private availabilityOf(quote: {
    order: unknown | null;
    expiresAt: Date;
    bookable: boolean;
  }): QuoteAvailability {
    if (quote.order) {
      return 'already_booked';
    }

    if (!quote.bookable) {
      return 'not_bookable';
    }

    return quote.expiresAt.getTime() <= Date.now() ? 'expired' : 'available';
  }
}
