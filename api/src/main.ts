// Carrega o api/.env. Sem isto, DATABASE_URL e SUPPLIERS_BASE_URL chegam undefined.
import 'dotenv/config';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { env } from './common/config/env';
import { configureApp } from './configure-app';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  // CORS e filtro de erro vivem em configure-app.ts para que os testes e2e
  // subam uma aplicação idêntica a esta. Ver o comentário lá.
  configureApp(app);

  // Sem isto o onModuleDestroy do PrismaService NÃO roda em SIGINT/SIGTERM e o
  // pool do Postgres fica aberto até o processo morrer à força.
  app.enableShutdownHooks();

  // A porta vem de env para ser possível subir duas instâncias em paralelo (RF2).
  await app.listen(env.PORT);

  new Logger('bootstrap').log(`ouvindo em http://localhost:${env.PORT}`);
}

void bootstrap();
