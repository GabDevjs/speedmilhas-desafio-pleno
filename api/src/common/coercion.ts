/**
 * Coerção de campos vindos de fornecedor externo.
 *
 * POR QUE ESCRITO À MÃO, E NÃO `z.coerce`:
 *
 * `z.coerce.number()` usa `Number()` por baixo, e `Number()` é perigosamente
 * permissivo com exatamente os valores que o fornecedor C manda quando resolve
 * sujar o payload:
 *
 *   Number(null)  === 0      <- a sujeira `null` viraria taxa de R$ 0,00
 *   Number('')    === 0
 *   Number([])    === 0
 *   Number(true)  === 1
 *
 * Ou seja: usar `z.coerce` no campo `fee` produziria silenciosamente uma tarifa
 * zerada — que é precisamente o bug que a sujeira quer provocar. Aqui, o que não
 * for inequivocamente um número vira `null`, e quem chama decide o que fazer com
 * a ausência.
 */

/**
 * Milhas: inteiro positivo. Aceita a forma numérica e a forma string (a sujeira
 * `string` do fornecedor C manda `"17500"`, que é inequívoco e não deve ser
 * motivo para descartar a oferta mais barata).
 */
export function toPositiveInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  // Só dígitos: rejeita '', '-1', '1.5', '1e3', 'abc', '0x10' e afins.
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Valores monetários: não-negativo, com no máximo 2 casas.
 *
 * Zero é aceito de propósito — taxa zerada é um valor legítimo. O que não é
 * legítimo é *inferir* zero a partir de ausência, e é por isso que `null`,
 * `undefined` e `''` retornam `null` aqui em vez de `0`.
 */
export function toMoney(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }

    return Math.round(value * 100) / 100;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

/**
 * String não vazia, aparada e limitada. O limite existe porque os campos de
 * texto têm largura no banco (carrier é VarChar(40)); sem ele um payload
 * malformado derrubaria o INSERT da busca inteira, e não só daquele item.
 */
export function toTrimmedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();

  return trimmed === '' ? null : trimmed.slice(0, maxLength);
}
