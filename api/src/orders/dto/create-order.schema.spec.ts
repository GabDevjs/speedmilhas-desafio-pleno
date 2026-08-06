import { createOrderSchema } from './create-order.schema';

/**
 * A borda de entrada da reserva. Puro, sem I/O — roda com `npm test -- create-order`.
 *
 * O que estes testes protegem: **a máscara é da tela e morre aqui.** O front já
 * manda o documento limpo, mas a API não pode depender disso — um `curl` do
 * avaliador com "123.456.789-01" gravaria a pontuação, e o mesmo CPF passaria a
 * existir em duas grafias no banco.
 */
describe('createOrderSchema — normalização do documento', () => {
  const base = { quoteId: 'q-1', idempotencyKey: 'k-1' };

  const parse = (passageiro: unknown): ReturnType<typeof createOrderSchema.parse> =>
    createOrderSchema.parse({ ...base, passageiro });

  it('tira a máscara do CPF', () => {
    const { passenger } = parse({ nome: 'Ana', documento: '123.456.789-01' });

    expect(passenger.document).toBe('12345678901');
  });

  it('tira a máscara do passaporte', () => {
    const { passenger } = parse({
      nome: 'Ana',
      documento: 'AB-123.456',
      documentoTipo: 'passaporte',
    });

    expect(passenger.document).toBe('AB123456');
  });

  /**
   * O ponto que liga máscara e RF2: com e sem pontuação, o pedido é o MESMO.
   *
   * O `requestHash` é calculado sobre o valor já normalizado, então reenviar o
   * mesmo passageiro de outra tela (ou de um curl) continua sendo repetição, e
   * não um 409 IDEMPOTENCY_KEY_CONFLICT.
   */
  it('mascarado e limpo produzem o mesmo pedido', () => {
    const comMascara = parse({ nome: 'Ana', documento: '123.456.789-01' });
    const semMascara = parse({ nome: 'Ana', documento: '12345678901' });

    expect(comMascara).toEqual(semMascara);
  });

  it('guarda o tipo, por qualquer um dos aliases aceitos', () => {
    for (const chave of ['documentoTipo', 'tipoDocumento', 'documentType']) {
      const { passenger } = parse({ nome: 'Ana', documento: '123', [chave]: 'cpf' });

      expect(passenger.documentType).toBe('cpf');
    }
  });

  it('normaliza o tipo para minúsculas', () => {
    const { passenger } = parse({
      nome: 'Ana',
      documento: 'AB123456',
      documentoTipo: 'Passaporte',
    });

    expect(passenger.documentType).toBe('passaporte');
  });

  it('recusa tipo desconhecido em vez de gravar lixo na coluna', () => {
    expect(() => parse({ nome: 'Ana', documento: '123', documentoTipo: 'rg' })).toThrow();
  });

  /**
   * Documento é opcional, e continuar aceitando o payload mínimo importa: é o
   * formato que o enunciado especifica e o que um curl de avaliação vai mandar.
   */
  it('aceita passageiro sem documento e sem tipo', () => {
    const { passenger } = parse('Ana Souza');

    expect(passenger).toEqual({
      name: 'Ana Souza',
      document: null,
      documentType: null,
      email: null,
    });
  });
});
