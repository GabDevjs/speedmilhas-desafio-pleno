import type { SearchResponse, SupplierResult, SupplierResultStatus } from '../lib/types';

/**
 * Como cada estado de fornecedor é apresentado.
 *
 * Note que `ok` e `empty` são ambos neutros e ambos contam como "respondeu".
 * Um fornecedor que devolveu lista vazia fez o trabalho dele — sinalizá-lo como
 * problema faria a tela reclamar de algo que não aconteceu.
 */
const APARENCIA: Record<SupplierResultStatus, { icone: string; rotulo: string; cor: string }> =
  {
    ok: { icone: '✓', rotulo: 'respondeu', cor: 'text-emerald-700 bg-emerald-50' },
    empty: { icone: '✓', rotulo: 'sem ofertas', cor: 'text-slate-600 bg-slate-100' },
    timeout: { icone: '⏱', rotulo: 'demorou demais', cor: 'text-warn-700 bg-warn-50' },
    error: { icone: '!', rotulo: 'falhou', cor: 'text-warn-700 bg-warn-50' },
    rate_limited: { icone: '⏸', rotulo: 'limite atingido', cor: 'text-warn-700 bg-warn-50' },
  };

function respondeu(supplier: SupplierResult): boolean {
  return supplier.status === 'ok' || supplier.status === 'empty';
}

export function SupplierChips({ suppliers }: { suppliers: SupplierResult[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {suppliers.map((supplier) => {
        const { icone, rotulo, cor } = APARENCIA[supplier.status];

        return (
          <li
            key={supplier.code}
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${cor}`}
            title={supplier.message ?? `${supplier.elapsedMs}ms`}
          >
            <span aria-hidden>{icone}</span>
            <span>
              {supplier.name} · {rotulo}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * O aviso de resultado parcial.
 *
 * Três decisões deliberadas:
 *  - fica ACIMA da lista, mas não no lugar dela: a lista continua sendo o
 *    conteúdo principal, porque continua útil;
 *  - âmbar, nunca vermelho — ver o comentário do token em globals.css;
 *  - diz o que a ausência SIGNIFICA ("pode haver preços melhores"), não só que
 *    houve falha. Um usuário não sabe o que fazer com "erro no fornecedor B";
 *    sabe muito bem o que fazer com "pode haver preços melhores".
 */
export function PartialBanner({
  result,
  onRetry,
  loading,
}: {
  result: SearchResponse;
  onRetry: () => void;
  loading: boolean;
}) {
  const ausentes = result.suppliers.filter((supplier) => !respondeu(supplier));

  if (ausentes.length === 0) {
    return null;
  }

  const responderam = result.suppliers.length - ausentes.length;
  const nomes = ausentes.map((supplier) => supplier.name).join(' e ');
  const motivo =
    ausentes.length === 1 && ausentes[0].status === 'timeout'
      ? 'não respondeu a tempo'
      : 'não respondeu';

  return (
    <div className="rounded-lg border border-warn-200 bg-warn-50 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex gap-3">
          <span className="text-lg leading-none" aria-hidden>
            ⚠️
          </span>
          <div>
            <p className="text-sm font-semibold text-warn-900">
              Lista incompleta: {responderam} de {result.suppliers.length} fornecedores
              responderam
            </p>
            <p className="mt-1 text-sm text-warn-700">
              {nomes} {motivo}. Os preços abaixo são reais — mas pode haver opções
              melhores que não apareceram.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRetry}
          disabled={loading}
          className="shrink-0 rounded-md border border-warn-200 bg-white px-3 py-1.5 text-sm font-medium text-warn-900 hover:bg-warn-50 disabled:opacity-50"
        >
          Buscar de novo
        </button>
      </div>
    </div>
  );
}
