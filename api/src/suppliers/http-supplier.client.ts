import { Logger } from '@nestjs/common';

import type {
  NormalizedPayload,
  SearchQuery,
  SupplierClient,
  SupplierCode,
  SupplierFailureReason,
  SupplierOutcome,
} from './supplier.types';

interface AttemptFailure {
  reason: SupplierFailureReason;
  httpStatus: number | null;
  message: string;
}

type AttemptResult = { ok: true; payload: NormalizedPayload } | ({ ok: false } & AttemptFailure);

/**
 * O que os três fornecedores têm em comum: falar HTTP dentro de um orçamento de
 * tempo, cronometrar, decidir se vale tentar de novo e traduzir falha em valor.
 *
 * O que cada um tem de diferente — verbo, nomes de parâmetro, formato da
 * resposta e até a chave onde o erro vem — fica nas subclasses.
 */
export abstract class HttpSupplierClient implements SupplierClient {
  abstract readonly code: SupplierCode;
  abstract readonly displayName: string;

  /** Teto de UMA tentativa, não do total. */
  protected abstract readonly perAttemptTimeoutMs: number;
  protected abstract readonly maxAttempts: number;

  /**
   * A chave onde o fornecedor põe a mensagem de erro. Muda em cada um:
   * A usa `error`, B usa `erro`, C usa `message`. Não há parser único.
   */
  protected abstract readonly errorKey: string;

  protected abstract buildRequest(query: SearchQuery): { url: string; init: RequestInit };

  /** Traduz o payload cru para o formato canônico. Nunca lança. */
  protected abstract normalize(payload: unknown): NormalizedPayload;

  protected readonly logger = new Logger(this.constructor.name);

  async fetchQuotes(query: SearchQuery, deadlineAt: number): Promise<SupplierOutcome> {
    const startedAt = Date.now();
    let attempts = 0;
    let lastFailure: AttemptFailure = {
      reason: 'timeout',
      httpStatus: null,
      message: 'Sem tempo no orçamento da busca',
    };

    while (attempts < this.maxAttempts) {
      // O timeout efetivo é o menor entre o teto do fornecedor e o que sobra do
      // orçamento global. Sem isto, um fornecedor com 2 tentativas de 1500ms
      // poderia começar a segunda faltando 200ms para o teto de 6s.
      const remainingMs = deadlineAt - Date.now();
      const effectiveTimeoutMs = Math.min(this.perAttemptTimeoutMs, remainingMs);

      if (effectiveTimeoutMs <= 0) {
        break;
      }

      attempts += 1;
      const result = await this.attempt(query, effectiveTimeoutMs);

      if (result.ok) {
        const { payload } = result;

        return {
          kind: 'ok',
          supplier: this.code,
          quotes: payload.quotes,
          itemsRaw: payload.itemsRaw,
          itemsDropped: payload.itemsDropped,
          elapsedMs: Date.now() - startedAt,
          attempts,
        };
      }

      lastFailure = result;

      if (!this.shouldRetry(result.reason)) {
        break;
      }

      // Só tenta de novo se couber uma tentativa INTEIRA. Meia tentativa é
      // tempo gasto com chance quase nula de resposta útil.
      if (deadlineAt - Date.now() <= this.perAttemptTimeoutMs) {
        break;
      }
    }

    return {
      kind: 'fail',
      supplier: this.code,
      reason: lastFailure.reason,
      httpStatus: lastFailure.httpStatus,
      message: lastFailure.message,
      elapsedMs: Date.now() - startedAt,
      attempts,
    };
  }

  /**
   * 429 NUNCA é retentado.
   *
   * O rate limit do fornecedor B conta a requisição bloqueada dentro da própria
   * janela — insistir mantém o balde cheio e o cliente travado indefinidamente.
   * O jeito de sair do 429 é parar de bater; então ele é estado terminal e vira
   * resultado parcial.
   *
   * `malformed` também não: payload irreconhecível não melhora por insistência.
   */
  private shouldRetry(reason: SupplierFailureReason): boolean {
    return reason === 'error' || reason === 'timeout';
  }

  private async attempt(query: SearchQuery, timeoutMs: number): Promise<AttemptResult> {
    const { url, init } = this.buildRequest(query);

    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });

      if (!response.ok) {
        return {
          ok: false,
          reason: response.status === 429 ? 'rate_limited' : 'error',
          httpStatus: response.status,
          message: await this.extractErrorMessage(response),
        };
      }

      const payload: unknown = await response.json();

      return { ok: true, payload: this.normalize(payload) };
    } catch (error) {
      return { ok: false, ...this.classifyError(error, timeoutMs) };
    }
  }

  /**
   * Erro 4xx/5xx do fornecedor vem como JSON, mas a chave muda em cada um — e
   * um 400 do Express com JSON malformado nem JSON é, vem HTML. Por isso tudo
   * aqui é defensivo: a mensagem é informativa, não pode derrubar a busca.
   */
  private async extractErrorMessage(response: Response): Promise<string> {
    try {
      const body: unknown = await response.json();

      if (typeof body === 'object' && body !== null) {
        const value = (body as Record<string, unknown>)[this.errorKey];

        if (typeof value === 'string' && value.trim() !== '') {
          return value;
        }
      }
    } catch {
      // Corpo não-JSON. O status já diz o suficiente.
    }

    return response.status === 429
      ? 'Limite de requisições excedido'
      : `Respondeu HTTP ${response.status}`;
  }

  private classifyError(error: unknown, timeoutMs: number): AttemptFailure {
    // Lemos `name` por duck typing em vez de `instanceof Error`, de propósito.
    //
    // `AbortSignal.timeout()` rejeita com um DOMException criado pelo realm do
    // Node. Sob Jest, o código de teste roda num realm diferente, e `instanceof`
    // não atravessa realms: o `Error` visível aqui não é o mesmo objeto global
    // que originou a exceção, então a checagem dá false e TODO timeout seria
    // classificado como erro genérico. O bug só aparece nos testes, que é o
    // pior lugar para um bug aparecer.
    const name = this.readStringProperty(error, 'name');

    if (name === 'TimeoutError' || name === 'AbortError') {
      return {
        reason: 'timeout',
        httpStatus: null,
        message: `Não respondeu em ${timeoutMs}ms`,
      };
    }

    // JSON malformado (SyntaxError) ou queda de conexão.
    if (name === 'SyntaxError') {
      return { reason: 'malformed', httpStatus: null, message: 'Resposta não era JSON válido' };
    }

    return {
      reason: 'error',
      httpStatus: null,
      message: this.readStringProperty(error, 'message') || 'Falha de rede',
    };
  }

  private readStringProperty(value: unknown, property: string): string {
    if (typeof value !== 'object' || value === null || !(property in value)) {
      return '';
    }

    const found = (value as Record<string, unknown>)[property];

    return typeof found === 'string' ? found : '';
  }
}
