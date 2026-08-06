import type { StreamQuote } from './types';

/**
 * A MESMA ordenação total da API, reproduzida aqui.
 *
 * Espelha `compareQuotes` em api/src/search/search-response.mapper.ts, e a
 * duplicação é deliberada: as ofertas chegam em lotes pelo canal incremental,
 * então quem ordena é o cliente até o `done` chegar. Se as duas divergirem, a
 * lista dá um salto no fim da busca — o usuário veria os cards se reorganizarem
 * sozinhos no exato momento em que ia clicar.
 *
 * Os desempates não são preciosismo: o mock arredonda milhas para múltiplos de
 * 500 e repete (companhia, milhas) dentro do mesmo fornecedor. Sem eles a ordem
 * dependeria da ordem de chegada dos lotes, que varia a cada busca.
 *
 * Oferta sem taxa vai para o fim do empate: não dá para afirmar que é a mais
 * barata quando falta uma parcela do custo.
 */
export function compararOfertas(a: StreamQuote, b: StreamQuote): number {
  if (a.miles !== b.miles) {
    return a.miles - b.miles;
  }

  const taxaA = a.taxesBrl ?? Number.POSITIVE_INFINITY;
  const taxaB = b.taxesBrl ?? Number.POSITIVE_INFINITY;

  if (taxaA !== taxaB) {
    return taxaA - taxaB;
  }

  if (a.supplier !== b.supplier) {
    return a.supplier.localeCompare(b.supplier);
  }

  return a.supplierIndex - b.supplierIndex;
}

/** Junta um lote novo ao que já está na tela, sem duplicar e já ordenado. */
export function mesclarOfertas(
  atuais: StreamQuote[],
  novas: StreamQuote[],
): StreamQuote[] {
  const vistas = new Set(atuais.map((quote) => quote.id));
  const inéditas = novas.filter((quote) => !vistas.has(quote.id));

  if (inéditas.length === 0) {
    return atuais;
  }

  return [...atuais, ...inéditas].sort(compararOfertas);
}
