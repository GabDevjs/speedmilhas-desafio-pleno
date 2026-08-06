/**
 * MÁSCARAS DE ENTRADA.
 *
 * Uma função base dirigida por padrão, e um registro de tipos de documento que
 * a configura. Incluir um documento novo (RG, CNH, RNE…) é acrescentar uma
 * entrada em `DOCUMENTOS` — não escrever outro formatador.
 *
 * Regra que atravessa o módulo: **a máscara é da TELA, nunca do dado.** O que
 * vai para a API e para o banco é sempre o valor limpo (`limparDocumento`), e a
 * formatação é reaplicada na exibição. Guardar "123.456.789-01" tornaria
 * impossível procurar por CPF sem normalizar a coluna inteira, e faria o mesmo
 * documento existir em duas grafias.
 */

/**
 * Tokens do padrão:
 *   `#` um dígito
 *   `A` uma letra
 *   `*` letra ou dígito
 * Qualquer outro caractere é literal e sai como está (pontos, hífens, barras).
 */
const TOKENS: Record<string, RegExp> = {
  '#': /\d/,
  A: /[a-zA-Z]/,
  '*': /[a-zA-Z0-9]/,
};

/**
 * A FUNÇÃO BASE. Aplica um padrão a um valor cru.
 *
 * Descarta o que não couber no token da posição em vez de parar: quem cola
 * "CPF 123.456.789-01" de outro lugar recebe "123.456.789-01", e não uma
 * string vazia porque o primeiro caractere era um "C".
 */
export function aplicarMascara(valor: string, padrao: string): string {
  let saida = '';
  let indice = 0;

  for (const simbolo of padrao) {
    if (indice >= valor.length) {
      break;
    }

    const regra = TOKENS[simbolo];

    if (!regra) {
      saida += simbolo;

      // Se a pessoa digitou o próprio separador, ele não conta duas vezes.
      if (valor[indice] === simbolo) {
        indice += 1;
      }

      continue;
    }

    while (indice < valor.length && !regra.test(valor[indice])) {
      indice += 1;
    }

    if (indice >= valor.length) {
      break;
    }

    saida += valor[indice];
    indice += 1;
  }

  // Separador pendurado no fim ("123." depois de apagar o 4º dígito) faz o
  // cursor brigar com o backspace: a tecla apaga o ponto, a máscara o devolve.
  return saida.replace(/[^a-zA-Z0-9]+$/, '');
}

export type TipoDocumento = 'cpf' | 'passaporte';

export interface Documento {
  rotulo: string;
  padrao: string;
  exemplo: string;
  /** Modo de teclado que faz sentido no celular. */
  inputMode: 'numeric' | 'text';
  /** Roda antes da máscara (o passaporte é sempre em maiúsculas). */
  normalizar?: (valor: string) => string;
  /** Recebe o valor JÁ LIMPO. Orienta o usuário; não é a fronteira de confiança. */
  valido: (limpo: string) => boolean;
}

export const DOCUMENTOS: Record<TipoDocumento, Documento> = {
  cpf: {
    rotulo: 'CPF',
    padrao: '###.###.###-##',
    exemplo: '000.000.000-00',
    inputMode: 'numeric',
    valido: (limpo) => cpfValido(limpo),
  },

  /**
   * Passaporte NÃO ganha máscara posicional, e isso é deliberado.
   *
   * O brasileiro é "AA######", mas passaporte americano tem 9 dígitos, o
   * português mistura letras e números em outra ordem, e por aí vai. Um padrão
   * "AA######" deixaria de fora quem tem documento estrangeiro — e recusar um
   * cliente para deixar o campo bonito é o pior negócio possível.
   *
   * O que sobra ainda é máscara: limita a 9 posições, aceita só alfanumérico e
   * força maiúsculas, que é como o documento é impresso.
   */
  passaporte: {
    rotulo: 'Passaporte',
    padrao: '*********',
    exemplo: 'AB123456',
    inputMode: 'text',
    normalizar: (valor) => valor.toUpperCase(),
    valido: (limpo) => limpo.length >= 5,
  },
};

/** Mascara para exibir/digitar. */
export function mascararDocumento(valor: string, tipo: TipoDocumento): string {
  const documento = DOCUMENTOS[tipo];
  const preparado = documento.normalizar ? documento.normalizar(valor) : valor;

  return aplicarMascara(preparado, documento.padrao);
}

/** Tira a máscara: é isto que viaja para a API e chega ao banco. */
export function limparDocumento(valor: string): string {
  return valor.replace(/[^a-zA-Z0-9]/g, '');
}

/**
 * Dígitos verificadores do CPF.
 *
 * Sem isto, a máscara é enfeite: o campo aceitaria "111.111.111-11" com toda a
 * pontuação no lugar. Um CPF errado numa passagem só aparece no balcão de
 * embarque, que é tarde demais para ser um bom lugar de descobrir.
 */
export function cpfValido(limpo: string): boolean {
  if (limpo.length !== 11 || /^(\d)\1{10}$/.test(limpo)) {
    return false;
  }

  const digito = (ate: number): number => {
    let soma = 0;

    for (let i = 0; i < ate; i += 1) {
      soma += Number(limpo[i]) * (ate + 1 - i);
    }

    const resto = (soma * 10) % 11;

    return resto === 10 ? 0 : resto;
  };

  return digito(9) === Number(limpo[9]) && digito(10) === Number(limpo[10]);
}
