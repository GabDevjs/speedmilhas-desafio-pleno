/**
 * Os oito aeroportos que os fornecedores atendem.
 *
 * Como <select>, entrada inválida deixa de ser possível — o usuário não toma
 * um 400 por digitar "SAO". A API valida de novo, claro: o front é conveniência,
 * não a fronteira de confiança.
 *
 * Dois rótulos por aeroporto, porque são dois usos diferentes:
 *
 *   `name` — no seletor, junto do código: "São Paulo — Guarulhos". Quem escolhe
 *            precisa saber DE QUAL aeroporto se trata.
 *   `city` — na prosa dos resultados: "8 opções de São Paulo para o Rio". Ali o
 *            terminal é ruído; a frase é sobre a viagem, não sobre a pista.
 */
export const AIRPORTS = [
  { code: 'GRU', city: 'São Paulo', name: 'São Paulo — Guarulhos' },
  { code: 'GIG', city: 'Rio de Janeiro', name: 'Rio de Janeiro — Galeão' },
  { code: 'BSB', city: 'Brasília', name: 'Brasília' },
  { code: 'SSA', city: 'Salvador', name: 'Salvador' },
  { code: 'REC', city: 'Recife', name: 'Recife' },
  { code: 'POA', city: 'Porto Alegre', name: 'Porto Alegre' },
  { code: 'CNF', city: 'Belo Horizonte', name: 'Belo Horizonte — Confins' },
  { code: 'FOR', city: 'Fortaleza', name: 'Fortaleza' },
] as const;

export function cityOf(code: string): string {
  return AIRPORTS.find((airport) => airport.code === code)?.city ?? code;
}

/**
 * O rótulo com o terminal — o mesmo do seletor.
 *
 * Na lista de resultados o terminal é ruído, e por isso ali se usa `cityOf`. Na
 * reserva ele deixa de ser: quem está confirmando a compra precisa saber que
 * embarca em Guarulhos e não em Congonhas. É a única tela em que o erro sai
 * caro.
 */
export function nameOf(code: string): string {
  return AIRPORTS.find((airport) => airport.code === code)?.name ?? code;
}

export function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-');

  return `${day}/${month}/${year}`;
}
