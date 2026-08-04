import type { INestApplication } from '@nestjs/common';

import { HttpExceptionFilter } from './common/http/http-exception.filter';

/**
 * Configuração compartilhada entre o bootstrap de produção e o de teste.
 *
 * Existe porque a alternativa mordeu: com o filtro de exceção registrado só no
 * main.ts, os testes e2e subiam uma aplicação SEM ele e viam um formato de erro
 * diferente do que a API devolve de verdade. O teste passava ou falhava por
 * motivos que não tinham a ver com o código sob teste.
 *
 * Regra: toda configuração que altera o contrato HTTP mora aqui, não no main.
 */
export function configureApp(app: INestApplication): void {
  // O `web` roda em outra porta. `Idempotent-Replay` precisa ser exposto
  // explicitamente, senão o header existe mas o fetch do browser não o enxerga.
  app.enableCors({ exposedHeaders: ['Idempotent-Replay'] });

  app.useGlobalFilters(new HttpExceptionFilter());
}
