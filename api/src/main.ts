// Carrega o api/.env. Sem isto, DATABASE_URL e SUPPLIERS_BASE_URL chegam undefined.
import 'dotenv/config';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { env } from './common/config/env';
import { HttpExceptionFilter } from './common/http/http-exception.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  // O `web` roda em outra porta, então precisa de CORS.
  // `Idempotent-Replay` é exposto para o browser poder distinguir uma reserva nova
  // de um replay do RF2 — sem isto o header existe mas o fetch não o enxerga.
  app.enableCors({ exposedHeaders: ['Idempotent-Replay'] });

  app.useGlobalFilters(new HttpExceptionFilter());

  // Sem isto o onModuleDestroy do PrismaService NÃO roda em SIGINT/SIGTERM e o
  // pool do Postgres fica aberto até o processo morrer à força.
  app.enableShutdownHooks();

  // A porta vem de env para ser possível subir duas instâncias em paralelo (RF2).
  await app.listen(env.PORT);

  new Logger('bootstrap').log(`ouvindo em http://localhost:${env.PORT}`);
}

void bootstrap();
