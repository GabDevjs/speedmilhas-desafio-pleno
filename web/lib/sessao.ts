import type { SearchQuery } from './types';

/**
 * O pouco de estado que precisa atravessar uma navegação de página.
 *
 * Com a reserva num diálogo, a tela de busca nunca desmontava e um `useState`
 * bastava. Agora `/reservar/:id` é uma rota de verdade: sair e voltar desmonta a
 * SearchScreen inteira, e sem isto o usuário voltaria da reserva para um
 * formulário em branco — depois de ter esperado a busca.
 *
 * Módulo em memória, não localStorage. Sobrevive à navegação do lado do cliente
 * (é o mesmo contexto de JS) e morre no recarregamento, que é exatamente o
 * tempo de vida que preço de milha merece.
 */
let ultima: SearchQuery | null = null;

const reservadas = new Set<string>();

export function lembrarBusca(query: SearchQuery): void {
  ultima = query;
}

export function ultimaBusca(): SearchQuery | null {
  return ultima;
}

/**
 * A cotação reservada continua marcada mesmo depois de uma busca nova: num
 * acerto de cache os ids se repetem, e o card precisa continuar dizendo
 * "Reservada" em vez de oferecer um botão que devolveria 409.
 */
export function marcarReservada(quoteId: string): void {
  reservadas.add(quoteId);
}

export function reservasFeitas(): Set<string> {
  return new Set(reservadas);
}
