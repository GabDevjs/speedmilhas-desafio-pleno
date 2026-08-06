/**
 * OS IDS DAS RESERVAS QUE ESTE NAVEGADOR FEZ.
 *
 * Sem autenticação, "as minhas reservas" só pode significar isto — e quem sabe
 * a resposta é o cliente, não o servidor. A API se recusa a listar sem receber
 * ids justamente porque a lista de quem-é-dono-do-quê mora aqui.
 *
 * ─── POR QUE localStorage, SE `sessao.ts` É EM MEMÓRIA ──────────────────────
 *
 * São dados de naturezas diferentes. Lá guardamos a última busca, que é uma
 * cotação de preço: morrer no recarregamento é a feature, porque preço de milha
 * envelhece. Uma reserva confirmada é um fato — ela não envelhece, e perdê-la
 * ao dar F5 seria perder a única trilha que a pessoa tem para reencontrá-la.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Só os ids ficam aqui. Os dados vêm sempre da API, para a tela nunca mostrar
 * uma versão congelada de algo que o banco pode ter mudado.
 */
const CHAVE = 'speedmilhas:reservas';

/** Teto do `?ids=` da API. Guardar mais do que cabe numa consulta não serve. */
const MAX = 50;

/**
 * Toda leitura passa por aqui porque localStorage falha de formas reais: modo
 * privado do Safari lança em `setItem`, a cota estoura, e o conteúdo pode ter
 * sido editado à mão. Nenhuma dessas merece derrubar a página — no pior caso a
 * pessoa vê a lista vazia, que é o que veria sem a funcionalidade.
 */
function ler(): string[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const bruto = window.localStorage.getItem(CHAVE);
    const valor: unknown = bruto ? JSON.parse(bruto) : [];

    return Array.isArray(valor) ? valor.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function escrever(ids: string[]): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(CHAVE, JSON.stringify(ids.slice(0, MAX)));
  } catch {
    // Cota cheia ou storage bloqueado. A reserva foi feita do mesmo jeito — o
    // que se perde é o atalho para reencontrá-la, não a reserva.
  }
}

/** Mais recente primeiro, sem repetir: o replay do RF2 devolve o mesmo id. */
export function registrarReserva(orderId: string): void {
  escrever([orderId, ...ler().filter((id) => id !== orderId)]);
}

export function reservasSalvas(): string[] {
  return ler();
}
