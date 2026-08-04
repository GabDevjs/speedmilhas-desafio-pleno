import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

/**
 * Valida o corpo da requisição contra um schema zod.
 *
 * Optamos por zod em vez de class-validator porque o desafio tem DOIS problemas
 * de validação, não um: o contrato do nosso cliente (onde rejeitar é a resposta
 * certa) e o payload dos fornecedores (onde rejeitar é caro — ver suppliers/).
 * Uma biblioteca só cobre os dois; class-validator, sendo orientado a decorator
 * sobre classes nossas, não ajuda no segundo.
 *
 * O pipe é aplicado por parâmetro em vez de global (APP_PIPE) porque assim o
 * TypeScript infere o tipo do DTO a partir do schema, sem declarar a classe.
 */
export class ZodValidationPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): unknown {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Requisição inválida',
        details: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    return result.data;
  }
}
