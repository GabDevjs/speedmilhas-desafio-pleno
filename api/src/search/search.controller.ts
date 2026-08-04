import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import type { Response } from 'express';

import { ZodValidationPipe } from '../common/http/zod-validation.pipe';
import { searchRequestSchema, type SearchRequest } from './dto/search-request.schema';
import type { SearchResponse } from './dto/search-response.types';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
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
}
