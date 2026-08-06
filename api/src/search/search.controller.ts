import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  MessageEvent,
  Post,
  Query,
  Res,
  Sse,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';

import { ZodValidationPipe } from '../common/http/zod-validation.pipe';
import { searchRequestSchema, type SearchRequest } from './dto/search-request.schema';
import type { SearchResponse } from './dto/search-response.types';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(private readonly searchService: SearchService) {}

  /**
   * 200 sempre que ao menos um fornecedor respondeu — inclusive parcial, porque
   * uma lista incompleta ainda é útil.
   *
   * 503 quando os três falharam, mas COM O MESMO ENVELOPE no corpo. Isso é
   * deliberado: o front precisa continuar sabendo QUEM falhou e por quê, para
   * mostrar "A: timeout · B: erro · C: erro" em vez de um "erro" genérico.
   * Por isso o status é trocado aqui, na borda, em vez de lançar exceção — uma
   * exceção passaria pelo filtro global e perderia esse corpo.
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  async search(
    @Body(new ZodValidationPipe(searchRequestSchema)) body: SearchRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SearchResponse> {
    const result = await this.searchService.search(body);

    if (result.unavailable) {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return result.response;
  }

  /**
   * O MESMO RESULTADO, EM PARCELAS. Aditivo — o POST acima não mudou nada.
   *
   * A busca custa quase 5 segundos porque o fornecedor B tem teto de 4500ms.
   * Mas A costuma responder em ~400ms e C em ~1s: numa resposta agregada, esses
   * dados existem há 4 segundos antes de alguém poder vê-los. Este canal entrega
   * cada fornecedor assim que ele chega, e fecha com o envelope completo.
   *
   * Por que um endpoint novo em vez de trocar o POST: o RF1 é avaliado sobre a
   * resposta agregada, e mudá-la para atender à tela seria trocar um requisito
   * por uma preferência. Os dois caminhos compartilham o mesmo SearchService,
   * então não há lógica duplicada para divergir.
   *
   * GET com query params (e não POST) para ser reproduzível num `curl -N`.
   *
   * Sem status 503 aqui: os cabeçalhos vão embora no primeiro evento, muito
   * antes de sabermos o desfecho. Quem consome o stream lê `status` do `done`.
   */
  @Sse('stream')
  stream(
    @Query(new ZodValidationPipe(searchRequestSchema)) query: SearchRequest,
  ): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      // O cliente pode fechar a aba no meio da busca. Sem esta guarda, o
      // `next` posterior escreveria numa conexão morta.
      let ativo = true;

      this.searchService
        .search(query, ({ quotes, concluidos, total }) => {
          if (!ativo) {
            return;
          }

          // Fornecedor sem ofertas (respondeu vazio ou falhou) não gera evento
          // de lista — só move o progresso. É o que mantém a falha invisível:
          // do lado de fora, "não trouxe nada" e "não respondeu" são o mesmo.
          if (quotes.length > 0) {
            subscriber.next({ type: 'ofertas', data: { quotes } });
          }

          subscriber.next({ type: 'progresso', data: { concluidos, total } });
        })
        .then((result) => {
          if (!ativo) {
            return;
          }

          subscriber.next({ type: 'done', data: result.response });
          subscriber.complete();
        })
        .catch((error: unknown) => {
          this.logger.error(
            `stream ${query.origin}->${query.destination} ${query.date} falhou`,
            error instanceof Error ? error.stack : String(error),
          );

          if (!ativo) {
            return;
          }

          // Encerra SEM `done`, de propósito. O contrato com o cliente é
          // "stream que fecha sem done falhou" — e aí ele refaz a busca pelo
          // POST. Emitir um evento de erro daria ao cliente uma mensagem
          // técnica para exibir, que é exatamente o que não queremos que exista.
          subscriber.complete();
        });

      return () => {
        ativo = false;
      };
    });
  }
}
