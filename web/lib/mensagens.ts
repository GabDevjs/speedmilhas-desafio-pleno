/**
 * O CATÁLOGO DE TEXTO. A tela nunca renderiza `error.message`.
 *
 * A regra existe porque `message` é escrita para quem mantém o sistema, não
 * para quem compra passagem. Sem este catálogo, o caminho `default` de um
 * switch acaba jogando na tela coisas como "connect ECONNREFUSED 127.0.0.1:3000"
 * ou a concatenação de mensagens de validação do zod — texto correto e inútil.
 *
 * Então a tela decide o texto pelo `code`, que é estável e legível por máquina,
 * e o detalhe técnico vai para `registrarFalha` (console) e para o atributo
 * `data-erro` do elemento. Continua depurável; deixa de ser visível.
 *
 * `acao: null` significa "repetir não resolve" — e aí o botão de repetir não
 * aparece, em vez de convidar a pessoa a bater na mesma porta.
 */
export interface Mensagem {
  titulo: string;
  texto: string;
  acao: string | null;
}

const CATALOGO: Record<string, Mensagem> = {
  QUOTE_EXPIRED: {
    titulo: 'Esta oferta expirou',
    texto: 'Os preços em milhas mudam rápido. Refaça a busca para ver os atuais.',
    acao: null,
  },

  QUOTE_NOT_FOUND: {
    titulo: 'Esta oferta não está mais disponível',
    texto: 'Refaça a busca para ver as opções atuais.',
    acao: null,
  },

  QUOTE_NOT_BOOKABLE: {
    titulo: 'Esta oferta não pode ser reservada',
    texto: 'O valor das taxas não foi informado, então não dá para fechar a compra.',
    acao: null,
  },

  QUOTE_ALREADY_BOOKED: {
    titulo: 'Esta oferta já foi reservada',
    texto: 'Escolha outra opção da lista.',
    acao: null,
  },

  IDEMPOTENCY_KEY_CONFLICT: {
    titulo: 'Os dados mudaram no meio da reserva',
    texto: 'Feche e comece a reserva de novo para garantir que nada seja duplicado.',
    acao: null,
  },

  // Rede caída ou API fora. O texto NÃO menciona a API nem a URL dela: para
  // quem está do outro lado, é a conexão que não está funcionando.
  NETWORK: {
    titulo: 'Sem conexão no momento',
    texto:
      'Não conseguimos concluir agora. Se você tentar de novo, nada será ' +
      'cobrado nem reservado em duplicidade.',
    acao: 'Tentar de novo',
  },

  // Só alcançável por um cliente fora do formulário: a tela usa selects e um
  // calendário com data mínima, então não há como montar uma busca inválida.
  VALIDATION_ERROR: {
    titulo: 'Não foi possível fazer esta busca',
    texto: 'Confira origem, destino e data e tente novamente.',
    acao: null,
  },
};

const PADRAO: Mensagem = {
  titulo: 'Não foi possível concluir',
  texto: 'Tente de novo em instantes.',
  acao: 'Tentar de novo',
};

export function mensagemDeErro(code: string): Mensagem {
  return CATALOGO[code] ?? PADRAO;
}

/**
 * Nenhuma oferta para mostrar — e é de propósito que este texto não distingue
 * "os fornecedores caíram" de "a nossa API caiu". Ver o comentário do
 * SearchUiState em types.ts.
 */
export const BUSCA_SEM_RESULTADO: Mensagem = {
  titulo: 'Nenhuma oferta disponível agora',
  texto:
    'Não encontramos passagens em milhas para esta rota neste momento. ' +
    'Costuma ser passageiro — vale tentar de novo ou escolher outra data.',
  acao: 'Buscar de novo',
};

/**
 * O detalhe técnico continua existindo, só não na tela.
 *
 * `console.debug` em vez de `console.error` de propósito: isto não é uma
 * exceção não tratada, é um caminho previsto que a interface já absorveu.
 */
export function registrarFalha(contexto: string, error: unknown): void {
  if (process.env.NODE_ENV === 'production') {
    return;
  }

  console.debug(`[${contexto}]`, error);
}
