import { toTrimmedString } from '../common/coercion';

/**
 * Os fornecedores não concordam nem em como chamar a companhia aérea:
 * A e B mandam o nome ("GOL"), C manda o código IATA ("G3"). Sem traduzir, a
 * mesma companhia apareceria duas vezes na tela com nomes diferentes.
 */
const CARRIERS = [
  { name: 'LATAM', iata: 'LA' },
  { name: 'GOL', iata: 'G3' },
  { name: 'AZUL', iata: 'AD' },
] as const;

export interface Carrier {
  name: string;
  iata: string | null;
}

/** Largura das colunas correspondentes no banco. */
const MAX_NAME_LENGTH = 40;
const MAX_IATA_LENGTH = 3;

/**
 * Companhia desconhecida NÃO invalida a oferta: o preço continua real e o
 * usuário continua podendo comparar. Só devolvemos `null` quando o campo é
 * inutilizável (ausente, vazio ou de outro tipo) — aí não há o que exibir.
 */
export function carrierFromName(raw: unknown): Carrier | null {
  const name = toTrimmedString(raw, MAX_NAME_LENGTH)?.toUpperCase();

  if (!name) {
    return null;
  }

  const known = CARRIERS.find((carrier) => carrier.name === name);

  return known ? { name: known.name, iata: known.iata } : { name, iata: null };
}

/** O caminho do fornecedor C, que identifica a companhia pelo código IATA. */
export function carrierFromIata(raw: unknown): Carrier | null {
  const code = toTrimmedString(raw, MAX_NAME_LENGTH)?.toUpperCase();

  if (!code) {
    return null;
  }

  const known = CARRIERS.find((carrier) => carrier.iata === code);

  if (known) {
    return { name: known.name, iata: known.iata };
  }

  // Código fora do catálogo: preservamos como nome. Só o promovemos a
  // carrierCode se couber na coluna — um valor de 10 caracteres não é IATA e
  // estouraria o VarChar(3).
  return { name: code, iata: code.length <= MAX_IATA_LENGTH ? code : null };
}
