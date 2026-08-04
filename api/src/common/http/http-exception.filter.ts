import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface ErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Dá a todos os erros o mesmo envelope: `{ error: { code, message, details? } }`.
 *
 * O `code` é estável e legível por máquina (QUOTE_EXPIRED, IDEMPOTENCY_KEY_CONFLICT);
 * a `message` é para humanos. Sem isso o front teria que distinguir erro por texto,
 * que quebra na primeira vez que alguém melhora uma frase.
 *
 * Atenção: o POST /search responde 503 com o envelope de SUCESSO no corpo (para o
 * front saber QUEM falhou), não com este envelope. Aquele caso não passa por aqui —
 * é um retorno normal com status trocado, não uma exceção.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const body = this.toErrorBody(exception, status);

    // 5xx é bug nosso e precisa de stack; 4xx é o cliente errando e vira ruído no log.
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.url} -> ${status} ${body.code}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    response.status(status).json({ error: body });
  }

  private toErrorBody(exception: unknown, status: number): ErrorBody {
    if (exception instanceof HttpException) {
      const payload = exception.getResponse();

      // Quem lança com um objeto já no formato certo (ZodValidationPipe, services)
      // passa direto. É o caminho normal.
      if (typeof payload === 'object' && payload !== null && 'code' in payload) {
        return payload as ErrorBody;
      }

      // Exceções padrão do Nest (NotFoundException sem argumento, etc.) chegam
      // como string ou como { statusCode, message }. Normalizamos.
      const message =
        typeof payload === 'string'
          ? payload
          : ((payload as { message?: unknown }).message ?? exception.message);

      return {
        code: this.fallbackCode(status),
        message: Array.isArray(message) ? message.join('; ') : String(message),
      };
    }

    // Erro não previsto: nunca vazar stack ou mensagem interna para o cliente.
    return { code: 'INTERNAL_ERROR', message: 'Erro interno' };
  }

  private fallbackCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.GONE:
        return 'GONE';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'UNPROCESSABLE_ENTITY';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'SERVICE_UNAVAILABLE';
      default:
        return 'INTERNAL_ERROR';
    }
  }
}
