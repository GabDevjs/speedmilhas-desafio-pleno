import { Module } from '@nestjs/common';

import { HealthController } from './health.controller';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { SearchModule } from './search/search.module';

/**
 * Um módulo por área do problema:
 *
 *   PrismaModule    acesso ao banco (@Global — é infraestrutura transversal)
 *   SuppliersModule tudo que sabe falar com fornecedor externo
 *   SearchModule    o RF1: orquestrar, normalizar, agregar
 *   OrdersModule    o RF2: reservar sem duplicar
 *
 * O corte é por domínio e não por camada (controllers/, services/) porque o que
 * varia junto neste desafio é o domínio: mexer no fornecedor C não deveria abrir
 * um arquivo de reserva.
 */
@Module({
  imports: [PrismaModule, SearchModule, OrdersModule],
  controllers: [HealthController],
  providers: [],
})
export class AppModule {}
