/**
 * Aritmética de calendário para o seletor de data.
 *
 * Tudo opera em UTC sobre strings 'YYYY-MM-DD'. Data de voo é um DIA do
 * calendário, não um instante — e essa distinção não é teórica aqui: em
 * qualquer fuso negativo (o Brasil inteiro), `new Date('2026-08-15')` é
 * 14/08 às 21h. Fazer a conta em UTC e formatar com `getUTC*` mantém o dia
 * que o usuário clicou igual ao dia que a API recebe.
 */

export const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

const MESES_CURTOS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
] as const;

const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;

/** Cabeçalho da grade. Semana começando no domingo, como o calendário brasileiro. */
export const INICIAIS_SEMANA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'] as const;

/**
 * Hoje em ISO, no fuso LOCAL.
 *
 * É a única função do módulo que não usa UTC, e tem que ser assim: quem está
 * em Brasília às 21h de 15/08 está no dia 15, mas em UTC já é dia 16. Aqui a
 * pergunta é "que dia é hoje para esta pessoa", não "que instante é agora".
 */
export function hojeIso(): string {
  const agora = new Date();
  const local = new Date(agora.getTime() - agora.getTimezoneOffset() * 60_000);

  return local.toISOString().slice(0, 10);
}

function paraData(iso: string): Date {
  const [ano, mes, dia] = iso.split('-').map(Number);

  return new Date(Date.UTC(ano, mes - 1, dia));
}

function paraIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

function diasNoMes(ano: number, mes: number): number {
  // Dia 0 do mês seguinte é o último dia deste mês — resolve fevereiro e
  // bissexto sem tabela.
  return new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
}

export function primeiroDoMes(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function mesmoMes(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

export function somarDias(iso: string, dias: number): string {
  const data = paraData(iso);

  data.setUTCDate(data.getUTCDate() + dias);

  return paraIso(data);
}

/**
 * Soma meses preservando o dia quando ele existe no mês de destino.
 *
 * O `setUTCMonth` cru transbordaria: 31/01 + 1 mês viraria 03/03, e a seta
 * "próximo mês" pularia fevereiro inteiro. Aqui o dia é limitado ao último
 * do mês alvo.
 */
export function somarMeses(iso: string, meses: number): string {
  const data = paraData(iso);
  const alvo = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + meses, 1));
  const dia = Math.min(
    data.getUTCDate(),
    diasNoMes(alvo.getUTCFullYear(), alvo.getUTCMonth()),
  );

  return paraIso(
    new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), dia)),
  );
}

/**
 * A grade do mês em 42 casas (6 semanas), `null` onde não há dia.
 *
 * Sempre 6 linhas, mesmo quando 5 bastariam: com altura variável o popover
 * mudaria de tamanho ao navegar entre meses e os dias fugiriam de baixo do
 * cursor. 42 é o teto real — mês de 31 dias começando no sábado ocupa 37.
 */
export function gradeDoMes(iso: string): (string | null)[] {
  const primeiro = paraData(primeiroDoMes(iso));
  const deslocamento = primeiro.getUTCDay();
  const total = diasNoMes(primeiro.getUTCFullYear(), primeiro.getUTCMonth());
  const casas: (string | null)[] = new Array(42).fill(null);

  for (let dia = 1; dia <= total; dia += 1) {
    casas[deslocamento + dia - 1] = `${iso.slice(0, 7)}-${String(dia).padStart(2, '0')}`;
  }

  return casas;
}

/** 'agosto de 2026' — título do popover. */
export function rotuloMes(iso: string): string {
  const data = paraData(iso);

  return `${MESES[data.getUTCMonth()]} de ${data.getUTCFullYear()}`;
}

/** 'sex, 15 ago 2026' — curto o bastante para caber no gatilho. */
export function rotuloCurto(iso: string): string {
  const data = paraData(iso);

  return (
    `${DIAS_CURTOS[data.getUTCDay()]}, ${data.getUTCDate()} ` +
    `${MESES_CURTOS[data.getUTCMonth()]} ${data.getUTCFullYear()}`
  );
}

/** '15 de agosto de 2026' — é o que o leitor de tela anuncia em cada dia. */
export function rotuloLongo(iso: string): string {
  const data = paraData(iso);

  return `${data.getUTCDate()} de ${MESES[data.getUTCMonth()]} de ${data.getUTCFullYear()}`;
}
