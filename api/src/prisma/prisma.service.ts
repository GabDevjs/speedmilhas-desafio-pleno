import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';

import { env } from '../common/config/env';
import { PrismaClient } from '../generated/prisma/client';

/**
 * No Prisma 7 o bloco `datasource db` do schema não tem `url` — e isso não é
 * esquecimento do esqueleto. O generator novo (`provider = "prisma-client"`) usa
 * o query compiler, que exige um driver adapter em runtime; por isso
 * `@prisma/adapter-pg` já vinha nas dependências.
 *
 * Consequência prática: a URL do `prisma.config.ts` é lida SÓ pelo CLI
 * (migrate/generate). O runtime precisa recebê-la explicitamente, aqui.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    // O adapter cria e é dono do pool `pg`; `$disconnect()` o encerra.
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('conectado ao Postgres');
  }

  /**
   * Só roda se `app.enableShutdownHooks()` estiver ligado (main.ts) ou se alguém
   * chamar `app.close()` — que é exatamente o que os testes fazem no afterAll.
   * Sem fechar o pool, o Jest fica pendurado depois do último teste passar.
   */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
