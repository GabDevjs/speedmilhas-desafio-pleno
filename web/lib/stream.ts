import { API_URL, ApiError, CLIENT_TIMEOUT_MS } from './api';
import type { SearchQuery, SearchResponse, StreamQuote } from './types';

export interface StreamHandlers {
  /** Um lote de ofertas — já persistidas no servidor, logo já reserváveis. */
  onOfertas: (quotes: StreamQuote[]) => void;
  onProgresso: (concluidos: number, total: number) => void;
}

/**
 * Consome GET /search/stream e resolve com o envelope final.
 *
 * ─── POR QUE NÃO `EventSource` ──────────────────────────────────────────────
 *
 * Seria uma linha em vez de cinquenta, mas ele RECONECTA SOZINHO quando o
 * servidor fecha o stream — e aqui o servidor fecha em toda busca bem-sucedida.
 * O resultado seria uma busca nova disparada a cada resultado, para sempre.
 * Dá para contornar chamando `close()` no `done`, mas isso é uma corrida com o
 * navegador que não vale a pena correr.
 *
 * `fetch` também aproveita o AbortController que a tela já mantém para cancelar
 * a busca anterior, e permite o teto de tempo do cliente.
 * ────────────────────────────────────────────────────────────────────────────
 *
 * Lança se o stream falhar OU terminar sem `done`. Quem chama trata os dois do
 * mesmo jeito: refaz pelo POST. É por isso que o servidor encerra sem `done` em
 * vez de emitir um evento de erro — um erro emitido viraria texto para exibir.
 */
export async function buscarComStream(
  query: SearchQuery,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const timeout = AbortSignal.timeout(CLIENT_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const params = new URLSearchParams({
    origin: query.origin,
    destination: query.destination,
    date: query.date,
  }).toString();

  const response = await fetch(`${API_URL}/search/stream?${params}`, {
    headers: { accept: 'text/event-stream' },
    signal: combined,
  });

  if (!response.ok || !response.body) {
    throw new ApiError('stream indisponível', 'STREAM_UNAVAILABLE');
  }

  // `getReader()` e não `for await`: iteração assíncrona sobre ReadableStream
  // ainda é exclusividade do Firefox entre os navegadores.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let buffer = '';
  let envelope: SearchResponse | null = null;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      // Eventos SSE são separados por linha em branco. Um chunk da rede pode
      // trazer meio evento, ou três e meio — só processamos o que fechou.
      let corte = buffer.indexOf('\n\n');

      while (corte !== -1) {
        const evento = parseSse(buffer.slice(0, corte));

        buffer = buffer.slice(corte + 2);

        if (evento?.type === 'ofertas') {
          handlers.onOfertas((evento.data as { quotes: StreamQuote[] }).quotes);
        } else if (evento?.type === 'progresso') {
          const { concluidos, total } = evento.data as {
            concluidos: number;
            total: number;
          };

          handlers.onProgresso(concluidos, total);
        } else if (evento?.type === 'done') {
          envelope = evento.data as SearchResponse;
        }

        corte = buffer.indexOf('\n\n');
      }
    }
  } finally {
    // Se saímos por cancelamento ou exceção, a conexão precisa morrer junto —
    // senão o navegador segura o socket até o servidor desistir.
    reader.cancel().catch(() => undefined);
  }

  if (!envelope) {
    throw new ApiError('stream encerrado sem resultado', 'STREAM_INCOMPLETE');
  }

  return envelope;
}

interface EventoSse {
  type: string;
  data: unknown;
}

function parseSse(bruto: string): EventoSse | null {
  let type = 'message';
  const dados: string[] = [];

  for (const linha of bruto.split('\n')) {
    if (linha.startsWith('event:')) {
      type = linha.slice(6).trim();
    } else if (linha.startsWith('data:')) {
      dados.push(linha.slice(5).trim());
    }
  }

  if (dados.length === 0) {
    return null;
  }

  try {
    return { type, data: JSON.parse(dados.join('\n')) as unknown };
  } catch {
    // Evento truncado ou corrompido: ignorar é melhor que derrubar a busca
    // inteira. Se o que faltou era o `done`, quem chamou cai no POST.
    return null;
  }
}
