import { toMoney, toPositiveInt } from '../common/coercion';
import { carrierFromIata, carrierFromName } from './carriers';
import { SupplierAClient } from './supplier-a.client';
import { SupplierBClient } from './supplier-b.client';
import { SupplierCClient } from './supplier-c.client';
import type { NormalizedPayload } from './supplier.types';

/**
 * Testes puros: sem docker, sem rede, sem banco. Rodam em milissegundos.
 *
 * `normalize` é protected — a alternativa seria extrair funções soltas só para
 * poder testá-las, o que espalharia a lógica para agradar o teste. Preferimos
 * o cast pontual aqui.
 */
type Normalizable = { normalize(payload: unknown): NormalizedPayload };

const supplierA = new SupplierAClient() as unknown as Normalizable;
const supplierB = new SupplierBClient() as unknown as Normalizable;
const supplierC = new SupplierCClient() as unknown as Normalizable;

describe('coerção de campos de fornecedor', () => {
  describe('toPositiveInt', () => {
    it('aceita inteiro positivo e a forma string', () => {
      expect(toPositiveInt(17500)).toBe(17500);
      expect(toPositiveInt('17500')).toBe(17500);
      expect(toPositiveInt('  17500  ')).toBe(17500);
    });

    it('recusa os valores que Number() converteria silenciosamente', () => {
      // É esta linha que justifica não usar z.coerce.number(): todos estes
      // valores virariam 0 ou 1 e passariam despercebidos.
      expect(toPositiveInt(null)).toBeNull();
      expect(toPositiveInt(undefined)).toBeNull();
      expect(toPositiveInt('')).toBeNull();
      expect(toPositiveInt('   ')).toBeNull();
      expect(toPositiveInt([])).toBeNull();
      expect(toPositiveInt(true)).toBeNull();
      expect(toPositiveInt({})).toBeNull();
    });

    it('recusa não-inteiro, negativo, zero e notação científica', () => {
      expect(toPositiveInt(17500.5)).toBeNull();
      expect(toPositiveInt('17500.5')).toBeNull();
      expect(toPositiveInt(-1)).toBeNull();
      expect(toPositiveInt(0)).toBeNull();
      expect(toPositiveInt('1e3')).toBeNull();
      expect(toPositiveInt(NaN)).toBeNull();
      expect(toPositiveInt(Infinity)).toBeNull();
    });
  });

  describe('toMoney', () => {
    it('aceita as três serializações que o mock produz', () => {
      // O JSON corta zeros à direita: 75.51, 155.7 e 168 são todos válidos.
      expect(toMoney(75.51)).toBe(75.51);
      expect(toMoney(155.7)).toBe(155.7);
      expect(toMoney(168)).toBe(168);
      expect(toMoney('75.51')).toBe(75.51);
    });

    it('aceita zero mas nunca o INFERE a partir de ausência', () => {
      expect(toMoney(0)).toBe(0);
      expect(toMoney(null)).toBeNull();
      expect(toMoney(undefined)).toBeNull();
      expect(toMoney('')).toBeNull();
      expect(toMoney(-1)).toBeNull();
    });
  });
});

describe('mapeamento de companhias', () => {
  it('traduz nos dois sentidos: A e B mandam nome, C manda IATA', () => {
    expect(carrierFromName('GOL')).toEqual({ name: 'GOL', iata: 'G3' });
    expect(carrierFromIata('G3')).toEqual({ name: 'GOL', iata: 'G3' });
    expect(carrierFromName('latam')).toEqual({ name: 'LATAM', iata: 'LA' });
    expect(carrierFromIata('AD')).toEqual({ name: 'AZUL', iata: 'AD' });
  });

  it('mantém a oferta quando a companhia é desconhecida — o preço continua real', () => {
    expect(carrierFromName('TAP')).toEqual({ name: 'TAP', iata: null });
    expect(carrierFromIata('XX')).toEqual({ name: 'XX', iata: 'XX' });
  });

  it('não promove a carrierCode um valor que estouraria a coluna VarChar(3)', () => {
    expect(carrierFromIata('CODIGOLONGO')).toEqual({ name: 'CODIGOLONGO', iata: null });
  });

  it('devolve null só quando o campo é inutilizável', () => {
    expect(carrierFromName('')).toBeNull();
    expect(carrierFromName(null)).toBeNull();
    expect(carrierFromIata(42)).toBeNull();
  });
});

describe('fornecedor A', () => {
  it('normaliza a resposta documentada', () => {
    const resultado = supplierA.normalize({
      results: [
        { miles: 18500, taxes_brl: 75.51, carrier: 'GOL' },
        { miles: 22000, taxes_brl: 98.36, carrier: 'LATAM' },
      ],
    });

    expect(resultado.itemsRaw).toBe(2);
    expect(resultado.itemsDropped).toBe(0);
    expect(resultado.quotes[0]).toEqual({
      supplier: 'A',
      carrier: 'GOL',
      carrierCode: 'G3',
      miles: 18500,
      taxesBrl: 75.51,
      supplierIndex: 0,
    });
  });

  it('preserva duplicatas de (companhia, milhas) que o mock produz em ~4% das respostas', () => {
    // Se a identidade da cotação fosse um hash de (fornecedor, cia, milhas),
    // estas duas colidiriam e o /orders reservaria a errada. O supplierIndex
    // é o que as mantém distinguíveis até virarem linhas com PK própria.
    const resultado = supplierA.normalize({
      results: [
        { miles: 16000, taxes_brl: 165.66, carrier: 'GOL' },
        { miles: 16000, taxes_brl: 59.21, carrier: 'GOL' },
      ],
    });

    expect(resultado.quotes).toHaveLength(2);
    expect(resultado.quotes[0].supplierIndex).toBe(0);
    expect(resultado.quotes[1].supplierIndex).toBe(1);
    expect(resultado.quotes[0].taxesBrl).not.toBe(resultado.quotes[1].taxesBrl);
  });

  it('descarta o item sem milhas mas mantém os demais', () => {
    const resultado = supplierA.normalize({
      results: [
        { miles: null, taxes_brl: 75.51, carrier: 'GOL' },
        { miles: 22000, taxes_brl: 98.36, carrier: 'LATAM' },
      ],
    });

    expect(resultado.quotes).toHaveLength(1);
    expect(resultado.itemsDropped).toBe(1);
    expect(resultado.quotes[0].miles).toBe(22000);
  });

  it('não quebra com envelope irreconhecível', () => {
    expect(supplierA.normalize(null).quotes).toEqual([]);
    expect(supplierA.normalize({}).quotes).toEqual([]);
    expect(supplierA.normalize({ results: 'nada disso' }).quotes).toEqual([]);
  });
});

describe('fornecedor B', () => {
  it('desaninha a taxa e traduz o vocabulário em português', () => {
    const resultado = supplierB.normalize({
      dados: [{ pontos: 16000, taxa: { valor: 167.99, moeda: 'BRL' }, cia: 'AZUL' }],
    });

    expect(resultado.quotes[0]).toEqual({
      supplier: 'B',
      carrier: 'AZUL',
      carrierCode: 'AD',
      miles: 16000,
      taxesBrl: 167.99,
      supplierIndex: 0,
    });
  });

  it('mantém a oferta quando a taxa aninhada não veio', () => {
    const resultado = supplierB.normalize({ dados: [{ pontos: 16000, cia: 'AZUL' }] });

    expect(resultado.quotes).toHaveLength(1);
    expect(resultado.quotes[0].taxesBrl).toBeNull();
  });
});

describe('fornecedor C — as três sujeiras', () => {
  it('normaliza a resposta limpa, traduzindo o IATA', () => {
    const resultado = supplierC.normalize({
      data: [
        { price_miles: 17500, fee: 55.79, airline_code: 'LA' },
        { price_miles: 22500, fee: 155.7, airline_code: 'AD' },
      ],
    });

    expect(resultado.quotes[0]).toEqual({
      supplier: 'C',
      carrier: 'LATAM',
      carrierCode: 'LA',
      miles: 17500,
      taxesBrl: 55.79,
      supplierIndex: 0,
    });
  });

  it('sujeira `empty`: lista vazia não é erro, é ausência de oferta', () => {
    const resultado = supplierC.normalize({ data: [] });

    expect(resultado.quotes).toEqual([]);
    expect(resultado.itemsRaw).toBe(0);
    expect(resultado.itemsDropped).toBe(0);
  });

  it('sujeira `string`: coage "17500" em vez de descartar a oferta mais barata', () => {
    const resultado = supplierC.normalize({
      data: [
        { price_miles: '17500', fee: 55.79, airline_code: 'LA' },
        { price_miles: 22500, fee: 155.7, airline_code: 'AD' },
      ],
    });

    expect(resultado.quotes).toHaveLength(2);
    expect(resultado.itemsDropped).toBe(0);
    expect(resultado.quotes[0].miles).toBe(17500);
    expect(typeof resultado.quotes[0].miles).toBe('number');

    // Sem a coerção a ordenação quebraria silenciosamente: comparado como
    // string, "17500" viria antes de 9000.
    expect(resultado.quotes[0].miles).toBeLessThan(resultado.quotes[1].miles);
  });

  it('sujeira `null`: mantém a oferta com taxa nula em vez de perdê-la ou zerá-la', () => {
    // A sujeira atinge sempre o índice 0, que é sempre a oferta mais barata.
    const resultado = supplierC.normalize({
      data: [
        { price_miles: 17500, fee: null, airline_code: 'LA' },
        { price_miles: 22500, fee: 155.7, airline_code: 'AD' },
      ],
    });

    expect(resultado.quotes).toHaveLength(2);
    expect(resultado.itemsDropped).toBe(0);
    expect(resultado.quotes[0].miles).toBe(17500);
    expect(resultado.quotes[0].taxesBrl).toBeNull();

    // O ponto central: NÃO virou zero. Uma taxa de R$ 0,00 seria uma mentira
    // sobre o preço total, e o usuário só descobriria ao tentar pagar.
    expect(resultado.quotes[0].taxesBrl).not.toBe(0);
  });
});
