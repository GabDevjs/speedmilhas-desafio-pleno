/**
 * Os oito aeroportos atendidos pelos fornecedores.
 *
 * Como <select>, entrada inválida deixa de ser possível — o usuário não toma
 * um 400 por digitar "SAO". A API valida de novo, claro: o front é conveniência,
 * não a fronteira de confiança.
 */
export const AIRPORTS = [
  { code: 'GRU', city: 'São Paulo', airport: 'Guarulhos' },
  { code: 'GIG', city: 'Rio de Janeiro', airport: 'Galeão' },
  { code: 'BSB', city: 'Brasília', airport: 'Juscelino Kubitschek' },
  { code: 'SSA', city: 'Salvador', airport: 'Deputado Luís Eduardo Magalhães' },
  { code: 'REC', city: 'Recife', airport: 'Guararapes' },
  { code: 'POA', city: 'Porto Alegre', airport: 'Salgado Filho' },
  { code: 'CNF', city: 'Belo Horizonte', airport: 'Confins' },
  { code: 'FOR', city: 'Fortaleza', airport: 'Pinto Martins' },
] as const;

export function cityOf(code: string): string {
  return AIRPORTS.find((airport) => airport.code === code)?.city ?? code;
}

/** Hoje em ISO local — usar UTC adiantaria a virada do dia em fuso negativo. */
export function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);

  return local.toISOString().slice(0, 10);
}

export function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-');

  return `${day}/${month}/${year}`;
}
