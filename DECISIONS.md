# DECISIONS

## 1. O que acontece quando o fornecedor B demora 8 segundos?

Ele é cortado em **4,5 s** e a busca responde em ~4,6 s com `status: "partial"`, trazendo
as ofertas de A e C e um envelope que diz `B: timeout — "Não respondeu em 4500ms"`.

O teto vem de um **deadline absoluto**, não de timeouts soltos. No início da busca calculo
`deadlineAt = agora + 5000ms` e passo esse instante para os três clientes. Cada tentativa usa
`min(teto do fornecedor, tempo restante até o deadline)`, e uma segunda tentativa só começa se
couber inteira. Como todo cliente respeita os dois limites, o `Promise.all` termina dentro do
orçamento sem precisar de uma corrida global por cima.

A aritmética:

| | timeout/tentativa | tentativas | pior caso |
|---|---|---|---|
| A | 1500 ms | 2 | 3000 ms |
| **B** | **4500 ms** | **1** | 4500 ms |
| C | 1000 ms | 1 | 1000 ms |

`SEARCH_BUDGET_MS = 5000` deixa ~1 s para persistir e serializar, dentro do teto de 6 s.

**Por que 4500 e não 5500.** O B leva de 1 a 5 s, então cortar em 4,5 s descarta ~12,5% das
respostas boas dele. É uma perda que escolhi: alargar para 5,2 s subiria o aproveitamento mas
reduziria a margem de 1 s para 300 ms. *"Nunca passar de 6 segundos" é requisito; "incluir o B"
é otimização* — e requisito ganha de otimização.

**Por que uma tentativa só no B**, e é aqui que ler o mock mudou a decisão:

1. O mock sorteia a falha **depois** de dormir. O B pode gastar os 5 s inteiros e ainda
   devolver 500. Um retry custaria até mais 5 s sobre um orçamento de 6.
2. O rate limit dele (5 req/s por IP) conta **a requisição bloqueada dentro da própria
   janela**. Insistir mantém o balde cheio e empurra a recuperação para mais longe. Por isso
   429 é estado terminal aqui: nunca há retry em rate limit.

O A é o único que tenta duas vezes, porque é o único sem rate limit.

**Alternativas descartadas.** Retry com backoff no B: não cabe no orçamento e alimenta o rate
limit. Circuit breaker: resolveria o custo de bater num fornecedor sabidamente fora, mas com um
único cliente e 6 s de teto o ganho é pequeno perto do estado extra — o cache acabou cobrindo o
mesmo problema por outro caminho. Streaming/SSE mandando cada fornecedor conforme chega: é a
melhor resposta de produto para esse tipo de latência, mas muda o contrato do RF1, que pede uma
resposta agregada.

Uma nota que vale para quem for medir: **abortar não cancela nada no mock** — o `sleep` dele é
um `setTimeout` puro, sem tratamento de desconexão. Ele termina e incrementa `stats.ok` para
uma resposta que nunca recebemos. O corte é uma decisão nossa de parar de esperar. Por isso, ao
provar cache, uso `stats.calls` e nunca `stats.ok`.

---

## 2. Como você garante uma única reserva sob concorrência?

Com um **índice único em `Order.idempotencyKey`** e tratamento da violação. Só isso.

Não usei advisory lock, `SELECT ... FOR UPDATE` nem isolamento serializável. O índice único
**é** o lock, e é o único mecanismo que funciona entre instâncias sem infraestrutura extra,
porque ele vive no Postgres e não no processo.

O fluxo do `POST /orders`:

1. **Fast path**: `findUnique({ idempotencyKey })`. Se existe e o hash do corpo bate, devolve a
   reserva original com `Idempotent-Replay: true`. Se o hash difere, 409 — mesma chave com
   conteúdo diferente é erro do cliente, não replay.
2. Valida a cotação: 404 se não existe, 410 se expirou, 422 se não é reservável.
3. `create()`. Se estourar P2002, pergunto ao banco quem ganhou: se há reserva com a chave,
   viro replay; se não há, a violação foi no unique de `quoteId` e respondo 409
   `QUOTE_ALREADY_BOOKED`.

Dois detalhes que não são óbvios:

- **O fast path vem antes de validar a cotação.** Um replay que chega depois de a cotação
  expirar tem que receber a reserva original, não 410 — a reserva já foi feita, a validade da
  cotação não é mais assunto dele.
- **O `create` não pode estar dentro de `$transaction` interativo.** Um INSERT que falha com a
  transação aberta a deixa em estado abortado, e o SELECT seguinte morreria com
  `current transaction is aborted`.

**O caso difícil — a segunda requisição chegar antes de a primeira commitar — é resolvido pelo
próprio Postgres.** Ele não devolve erro na hora: **bloqueia** no tuple lock do índice até a
primeira transação resolver. Se ela tivesse dado rollback, o INSERT da segunda teria sucedido e
a reserva continuaria única. Não existe janela — e é por isso que READ COMMITTED basta. A
correção vem da constraint, não do nível de isolamento.

Ambas as requisições recebem **201** e o **mesmo corpo**. Status faz parte da resposta, e
diferenciar criação de replay tornaria o resultado dependente de quem ganhou a corrida, que é
indeterminado. Um mapper único constrói o corpo nos dois caminhos, e tudo deriva da linha de
`Order` — `createdAt` do banco e nunca `new Date()`, preço do snapshot e nunca relido da
`Quote`. A única diferença é o header `Idempotent-Replay`.

### O que quebra com três instâncias

**A idempotência não quebra.** É a propriedade que o desenho protege: o lock é do banco, e três
processos disputam o mesmo índice exatamente como dois. O teste do RF4 sobe duas aplicações com
containers de injeção e pools separados justamente para provar isso — se a solução dependesse
de um `Map` em memória, ele falharia.

O que **degrada**, e vale nomear:

1. **O single-flight é por instância.** Ele colapsa buscas idênticas simultâneas dentro de um
   processo, na janela em que o cache ainda não foi escrito. Com três instâncias, três buscas
   idênticas simultâneas geram três chamadas a fornecedor em vez de uma. É perda de eficiência,
   não de correção. Resolver exigiria lock distribuído — custo desproporcional aqui.
2. **O rate limit do fornecedor B é compartilhado, e pior do que parece.** São 5 req/s por IP, e
   como o mock roda em Docker sem `trust proxy`, todas as instâncias saem pelo mesmo IP do
   gateway. Três instâncias não ganham três baldes: dividem o mesmo. Com carga real, `429` vira
   comum e mais buscas saem parciais. O cache é a mitigação principal; a definitiva seria uma
   fila com throttle global por fornecedor.
3. **Escrita concentrada.** Toda busca grava `Search` + N `Quote` + 3 `SupplierRun`. Escala
   linearmente com instâncias e o Postgres vira o gargalo antes dos fornecedores. Mitigação
   natural: TTL curto e expurgo agendado das buscas antigas, que hoje não existe.

Nada disso é hipotético a ponto de precisar de prova: o item 2 é consequência direta de ler o
código do mock.

---

## 3. Como você usou IA?

**Ferramenta:** Claude Code (Opus 5), em sessão única, do planejamento à implementação.

**Método:** análise do contrato antes de qualquer código, plano escrito e aprovado, e então
implementação incremental com verificação a cada etapa.

O passo que mais rendeu foi o primeiro: em vez de partir do README, mandei analisar o
`mock-suppliers/src/index.js` linha a linha, porque ele é o enunciado executável. Saíram dali
sete comportamentos que não estão documentados e que mudaram decisões de arquitetura:

- o mock sorteia a falha **depois** do sleep, então o B pode gastar 5 s e ainda dar 500 —
  é o que eliminou o retry no B;
- o rate limit conta a requisição bloqueada dentro da própria janela, o que torna retry em
  429 auto-sabotagem;
- a sujeira do fornecedor C atinge sempre o índice 0, que é sempre a oferta **mais barata** —
  descartar o item corrompido custaria justamente a melhor oferta;
- ~4% das respostas trazem duplicatas de (companhia, milhas) dentro do mesmo fornecedor, o que
  inviabiliza `quoteId` derivado de hash dos campos e me levou a persistir as cotações;
- os três fornecedores devolvem ofertas **diferentes** (verifiquei em 4704 combinações: zero
  colisões), então deduplicar entre eles estaria errado.

Também usei os testes como instrumento de investigação, e isso pegou um bug real que eu não
teria encontrado lendo o código: o cliente classificava todo timeout como erro genérico porque
usava `error instanceof Error` para ler o nome da exceção, e `instanceof` não atravessa realms
— sob Jest, o `DOMException` do `AbortSignal.timeout()` vem de outro realm e a checagem dava
`false`. O sintoma só aparecia nos testes, que é o pior lugar para um bug se esconder.

**Onde discordei:**

<!-- TODO (Gabriel): completar com um caso concreto seu.
     A pergunta pede um ponto em que você seguiu por outro caminho — vale registrar algo
     que surja na sua revisão do código, ou uma decisão sua que contrarie o que foi sugerido
     aqui. Sem isso a resposta fica incompleta, e é a parte que o avaliador mais lê. -->

---

## 4. Quanto tempo você demorou para concluir o desafio?

Cerca de **4 horas** de trabalho efetivo, distribuídas aproximadamente assim:

- ~40 min lendo o mock e o enunciado e levantando as armadilhas
- ~20 min de decisões de arquitetura e plano
- ~2h de implementação (API, testes, frontend)
- ~1h de verificação contra os cenários adversos e correção dos dois bugs que apareceram

<!-- TODO (Gabriel): ajustar se você continuar trabalhando depois desta sessão. -->

---

## O que ficou de fora, e como eu faria

Cortes conscientes, seguindo a orientação do enunciado de que priorizar conta a favor:

- **Circuit breaker no fornecedor B.** O cache acabou cobrindo boa parte do mesmo problema
  (menos chamadas a um fornecedor instável) com menos estado. Faria com uma janela deslizante
  de falhas por fornecedor, persistida — em memória ela teria a mesma limitação do
  single-flight com múltiplas instâncias.
- **Paginação.** Cada busca devolve 6 a 12 ofertas; paginar seria complexidade sem problema
  correspondente. Com mais fornecedores, faria por cursor sobre `(miles, id)`.
- **Log estruturado por fornecedor.** Os dados já são persistidos em `SupplierRun` (status,
  tempo, tentativas, itens recebidos e mantidos), que é a parte difícil. Falta só emitir em
  JSON com um logger próprio.
- **Expurgo das buscas antigas.** Em produção seria um job diário apagando `Search` além do
  TTL, ou particionamento por data.
- **Assento bloqueado durante a reserva.** Hoje a cotação só fica indisponível quando a reserva
  commita; entre a escolha e o `POST /orders` ela segue reservável por outra pessoa, que recebe
  409 `QUOTE_ALREADY_BOOKED`. Perder a corrida no fim é pior do que não poder entrar nela, mas
  resolver exigiria estado de "em reserva" com expiração — outra máquina de estados inteira. Com
  6 fornecedores reais e não um mock, seria a próxima coisa que eu faria.
- **`strict: true` no tsconfig da API.** Deixei como veio. Ligar mexeria em configuração que o
  enunciado não pediu e arriscaria brigar com o client gerado do Prisma; escrevi tipos
  explícitos no código novo em vez disso.
