import { Controller, Get } from '@nestjs/common';

/**
 * Readiness simples. Existe para os testes: o RF4 sobe duas instâncias em portas
 * efêmeras e precisa de um jeito barato de esperar as duas estarem de pé antes de
 * disparar a corrida — se uma ainda estiver aquecendo o pool, a corrida vira uma
 * sequência e o teste passa sem provar nada.
 */
@Controller('health')
export class HealthController {
  @Get()
  check(): { status: string } {
    return { status: 'ok' };
  }
}
