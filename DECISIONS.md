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
mesmo problema por outro caminho.

**Streaming/SSE foi descartado aqui e reaberto depois**, por pressão minha e não por revisão
técnica — virou endpoint *aditivo*, não substituto. A história está na pergunta 3; o desenho,
na seção 6.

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

**Ferramenta:** Claude Code (Opus 5), em três sessões — a primeira do planejamento à API e à
tela de busca, a segunda no fluxo de reserva, a terceira reabrindo o fluxo de exibição inteiro
(streaming, cache, página de reserva, máscaras, lista de reservas).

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

**Onde discordei.** Três vezes, e as três mudaram o produto.

**1. O canal da busca.** A IA entregou o fluxo em REST: um `POST /search` que agrega os três
fornecedores e responde de uma vez. Está certo pelo enunciado — o RF1 pede resposta agregada — e
o `DECISIONS.md` chegou a listar streaming entre as alternativas descartadas, com a justificativa
de que mudaria o contrato.

Discordei olhando a tela, não o código. Os três fornecedores **não respondem no mesmo tempo**: o
A leva ~400 ms, o C ~1 s, o B até 4,5 s. Uma resposta agregada obriga a tela a esperar o mais
lento para mostrar qualquer coisa — dados que existem há quatro segundos ficam invisíveis por
causa de um fornecedor. Pedi um canal persistente, que entregasse cada fornecedor conforme ele
chegasse.

A saída não foi trocar REST por streaming, foi **somar**: `GET /search/stream` novo, `POST
/search` intacto byte a byte. Assim o RF1 continua avaliado sobre a resposta agregada e a tela
para de pagar pelo fornecedor mais lento. Primeira oferta na tela: de 3840 ms para 168 ms.

Uma correção de vocabulário que vale registrar, porque eu pedi "socket": o que serve aqui é
**SSE**, não WebSocket. O tráfego é todo de mão única — o servidor empurra, o cliente não fala
nada durante a busca — e SSE é HTTP puro, reproduzível num `curl -N` e sem handshake nem
biblioteca. WebSocket resolveria o mesmo problema com mais peças para manter.

E esse pedido cobrou um preço que não estava previsto: mostrar a oferta cedo só vale se ela já
for reservável, então a persistência teve que virar incremental (seção 6.1). Foi a mudança mais
invasiva do projeto, e veio de uma decisão de produto, não de arquitetura.

**2. A reserva como página, não como diálogo.** A IA implementou a reserva num `<dialog>` nativo,
e a escolha era defensável — foco preso, `inert`, Escape e backdrop de graça, sem navegação.

Discordei por UX. Reserva é o passo em que a pessoa para, lê e digita: merece espaço, respiração
e um endereço próprio. Num diálogo não dá para recarregar no meio, abrir em outra aba, mandar o
link ou voltar pelo botão do navegador — um diálogo é um estado da tela de busca, uma página é um
lugar. Virou `/reservar/:quoteId`, com fluxo em três passos e o resumo da oferta fixo ao lado.

Também cobrou preço: uma página precisa se sustentar sozinha, o que exigiu o `GET /quotes/:id`, e
sair da busca passou a desmontar a tela, o que exigiu guardar a última busca fora do componente.
Nenhum dos dois existia enquanto a reserva era um diálogo.

**3. O cache não é bônus.** O enunciado lista cache como item bônus, e tratar bônus como opcional
é o comportamento correto por padrão. Pedi que fosse implementado assim mesmo, porque neste
desenho ele não é otimização: o rate limit do fornecedor B é de 5 req/s **por IP**, e como o mock
roda em Docker sem `trust proxy` todas as instâncias dividem o mesmo balde. Sem cache, escalar
horizontalmente **piora** a taxa de resultado completo. É a mitigação principal do problema
descrito na pergunta 2, não um extra.

**E onde a IA discordou de mim.** Na última sessão propus trocar o cache do Postgres por um `Map`
em memória, com a justificativa de que bônus deve ser simples e de que em produção viraria Redis.
O contra-argumento me convenceu e mantive o banco: a entrada de cache **é** a linha `Search`, não
uma cópia dela. Com um `Map` existiriam duas representações da mesma busca — a do processo e as
linhas de `Quote` — livres para divergir. O modo de falha é concreto: o expurgo de buscas antigas
(que ainda não existe) apaga as linhas, o `Map` segue servindo os mesmos `quote.id`, e o `POST
/orders` devolve 404 para uma oferta que a tela acabou de mostrar como reservável. Com uma cópia
só, isso não pode acontecer.

---

## 4. Quanto tempo você demorou para concluir o desafio?

**Cerca de 12 horas**, em quatro sessões ao longo de dois dias. O escopo obrigatório fechou nas
primeiras ~3 h; o resto é trabalho sobre o produto.

| Sessão | Janela | Entregou | Volume | Estimado |
|---|---|---|---|---|
| 1 | 04/08 17:54–19:52 | mock lido linha a linha, plano, API inteira (RF1–RF4), 3 suítes, tela de busca | 4542 linhas, 55 arq. | **~3 h** |
| 2 | 04/08 19:52–22:57 | `DECISIONS.md` e a seção da solução no README | 277 linhas de prosa | **~2 h** |
| 3 | 05/08 22:57–02:33 | seletor de data próprio, fluxo de reserva com idempotência | 1283 linhas, 11 arq. | **~2,5 h** |
| 4 | 05/08 22:33–23:17 | streaming SSE, cache no cliente, reserva em página, máscaras, lista de reservas | 4782 linhas, 47 arq. | **~5 h** |

**Como cheguei nesse número, e por que o relógio dos commits não serve sozinho.** Somando as
janelas entre o primeiro e o último commit de cada sessão dá **2 h 43**, o que é obviamente
falso. O motivo aparece nos intervalos: as sessões 3 e 4 terminam em **rajada** — quatro commits
em 58 segundos numa, sete em dois minutos na outra. Commit em rajada é commit no fim; o trabalho
aconteceu no intervalo anterior, que o `git log` registra como "gap" e não como sessão.

Então a conta usa três fontes, nesta ordem:

1. **Janela medida**, quando os commits são espaçados (sessão 1: 1 h 58 de relógio).
2. **Intervalo anterior à rajada**, com teto de 3 h por bloco — acima disso é mais provável haver
   pausa do que trabalho ininterrupto (sessões 2 e 3).
3. **Volume comparado**, para a sessão 4, cujo intervalo anterior é de 20 h e não diz nada. Ela
   moveu 4782 linhas contra 4542 da sessão 1, com mais idas e voltas (seis rodadas de feature,
   cada uma com verificação e correção própria, mais uma migração e a depuração de uma suíte que
   travava). Daí ~5 h contra as ~3 h da primeira.

O que a janela medida **não** captura em nenhuma sessão é o que vem antes do primeiro commit. Na
sessão 1 isso é a leitura do `mock-suppliers/src/index.js` e o plano — os sete comportamentos não
documentados da pergunta 3 saíram dali, antes de existir uma linha de código.

Os números das sessões 2 a 4 são estimativa declarada, não medição. O da sessão 1 é o único com
relógio de verdade por trás.

---

## 5. O cache das buscas (bônus)

Chave `(origem, destino, data)`, TTL de **60 s**, e **só resultado `COMPLETE` entra**. Cache hit
não toca em nenhum fornecedor, e a resposta diz `cached: true` com `cachedAt` — a tela mostra "em
cache há 12 s · atualizar" em vez de fingir que o resultado é fresco.

**Ele vive no Postgres, e a entrada de cache É a linha `Search`** — não uma cópia dela. Essa é a
decisão que carrega o resto, e o motivo é específico deste desenho: as cotações são linhas de
`Quote` que precisam continuar **reserváveis** depois de servidas do cache. Com um `Map` em
memória existiriam duas representações da mesma busca, livres para divergir — o expurgo apaga as
linhas, o `Map` segue servindo os mesmos ids, e o `POST /orders` devolve 404 para uma oferta que
a tela acabou de mostrar. Com uma cópia só, não há como divergir.

O ganho secundário é que o cache passa a ser **compartilhado entre instâncias** sem infra extra,
o que importa porque o RF4 é avaliado com duas. Um cache em memória cairia para ~1/3 de acerto
com três processos, justamente onde o rate limit compartilhado do fornecedor B mais dói.

**Por que 60 s.** O catálogo do mock é determinístico, então tecnicamente horas seria "correto" —
e é exatamente por isso que o TTL não pode ser escolhido pelo mock. Preço de milha muda no mundo
real. Existe também uma invariante dura: `SEARCH_CACHE_TTL (60 s) << QUOTE_TTL (600 s)`. Se o
cache vivesse mais que a cotação, serviria cotação expirada e todo `POST /orders` seguinte daria
410.

**Por que parcial não entra.** Congelar um parcial por 60 s esconderia a recuperação do
fornecedor: o usuário continuaria vendo uma lista incompleta muito depois de o fornecedor ter
voltado. Como só `COMPLETE` recebe `cacheExpiresAt`, a leitura só precisa filtrar por validade —
não há risco de servir parcial congelado por descuido.

**Single-flight** por cima: buscas idênticas e simultâneas dentro do mesmo processo compartilham
uma Promise, cobrindo a janela entre o início da busca e a escrita no cache. É explicitamente por
instância, e a limitação está nomeada na pergunta 2.

Um acerto de cache aparece no log como `CACHE_HIT`. Antes só o caminho lento logava, e a pergunta
"o cache está funcionando?" — a que se faz quando a conta de chamadas a fornecedor sobe — só
tinha resposta indo ao banco.

Nota de método, porque custou tempo: a prova de que o cache não toca fornecedor usa
`stats.calls`, **nunca** `stats.ok`. Ao abortar por timeout o mock não é notificado (o `sleep`
dele é `setTimeout` puro) e segue até o fim incrementando `ok` para uma resposta que nunca
recebemos. `ok` mede o que o fornecedor fez; `calls` mede o que pedimos.

---

## 6. Como a tela mostra o resultado (e por que ela não mostra os erros)

Três mudanças no fluxo de exibição, todas com o mesmo alvo: **o usuário deve ver o resultado,
não o sistema.**

### 6.1. Canal incremental — `GET /search/stream`

A busca custa quase 5 s porque o B tem teto de 4,5 s. Só que o A costuma responder em ~400 ms e
o C em ~1 s: numa resposta agregada, esses dados **existem há quatro segundos** antes de alguém
poder vê-los.

Medido nesta máquina, cache frio:

| | primeira oferta na tela |
|---|---|
| `POST /search` | 3840 ms |
| `GET /search/stream` | **168 ms** |

O endpoint é **aditivo**: o `POST /search` não mudou um byte, porque o RF1 é avaliado sobre a
resposta agregada e trocá-la por preferência de tela seria trocar requisito por gosto. Os dois
caminhos compartilham o mesmo `SearchService` — não há lógica duplicada para divergir. Um teste
garante que as ofertas emitidas em parcelas são exatamente as do envelope final.

**A persistência precisou virar incremental por causa disso.** Antes, `persist()` rodava uma vez
depois do `Promise.all`. Como os ids de `Quote` são nossos (`randomUUID`), dava para emitir a
oferta assim que o fornecedor respondesse — mas mostrar uma oferta que ainda não está no banco
abriria uma janela de até 4,6 s em que "Reservar" devolveria 404. Agora a gravação acontece em
três momentos: a linha `Search` antes dos fornecedores, as cotações de cada fornecedor conforme
ele responde, e o status final no fim. Quando o cliente vê a oferta, ela já é reservável — e há
um teste que reserva no meio da busca e prova pelo relógio que fechou antes do `done`.

Efeito colateral bem-vindo: o `POST /search` ficou **mais rápido**, porque os inserts de A e C
agora acontecem enquanto ainda se espera o B, em vez de somarem ao fim.

O que degrada de propósito: um cache hit e uma busca que pega carona no single-flight fecham num
`done` único, sem parcelas. Nos dois casos não há espera para dividir.

### 6.2. Cache no cliente, revalidação e prefetch

- **Cache em memória** por `(origem, destino, data)`, TTL de 60 s espelhando o do servidor.
  Refazer uma busca recente pinta a lista anterior na hora e revalida por baixo — o skeleton
  saiu do caminho de repetição, que é o mais frequente.
- **Prefetch** 700 ms depois de o formulário assentar, uma vez por combinação. O intervalo não é
  enfeite: o rate limit do B é de 5 req/s por IP e é o mesmo balde da busca de verdade.
- **`expiresAt` deixou de ser ignorado.** A cotação vive 600 s; um minuto antes do prazo a busca
  se refaz sozinha por baixo da lista. Sem isso, quem deixasse a aba aberta descobriria o prazo
  clicando em "Reservar" e tomando um 410.

**O cache do cliente guarda parcial; o do servidor, não — e a diferença é o ponto.** No servidor
o cache é *terminal*: o que entra vira resposta final por 60 s, e congelar um parcial esconderia
a recuperação do fornecedor. No cliente ele é só *pintura imediata* enquanto a busca de verdade
corre por baixo — quem lê de lá sempre revalida.

Isso vale enquanto todas as portas de leitura revalidarem, e uma delas não revalidava: a
restauração ao voltar da página de reserva promovia o cache a estado final direto. Bastava
reservar com o fornecedor B fora e voltar para ficar preso na lista incompleta por 60 s — exatamente
a falha que a regra do servidor existe para evitar, reintroduzida um andar acima. Agora um
`partial` restaurado dispara revalidação silenciosa na montagem: a lista continua na tela, a
busca se refaz por baixo dela.

O cache do cliente também ganhou teto de 20 entradas. A expiração ali é preguiçosa — só acontece
na leitura da própria chave — então sem o teto uma sessão longa acumularia toda combinação já
buscada, cada uma segurando uma resposta inteira que ninguém vai ler de novo.

**Um acerto de cache agora aparece no log** (`CACHE_HIT`). Antes só o caminho lento logava, e a
pergunta "o cache está funcionando?" — a que se faz quando a conta de chamadas a fornecedor
sobe — só tinha resposta indo ao banco.

### 6.3. A tela não fala de infraestrutura

A regra: **nada de `error.message` renderizado.** A tela escolhe o texto por `code`, a partir de
um catálogo (`web/lib/mensagens.ts`); o detalhe técnico vai para o console e para um `data-erro`
no DOM. Continua depurável, deixa de ser visível. Isso fechou quatro vazamentos reais — a URL da
API numa instrução de dev, as mensagens de validação do zod concatenadas com `;`, o `??
supplier.status` caindo em enum inglês (`timeout`, `rate_limited`), e o `default` do diálogo de
reserva.

**Os chips de fornecedor e o banner de parcialidade saíram.** Diziam "Fornecedor B · falhou"
embaixo de toda lista — informação verdadeira, acionável por ninguém. Onde havia um bloco âmbar
com ⚠️ nomeando quem caiu, agora há uma linha: *"Pode haver mais opções para esta data. Buscar
de novo."* Diz o que fazer, cala de quem foi a culpa.

A garantia disso é **estrutural, não editorial**: o evento `progresso` do SSE carrega
`{ concluidos, total }` e mais nada — sem código, sem status, sem mensagem. O cliente não pode
exibir a falha porque nunca a recebe. Um teste assere que nenhum evento anterior ao `done`
contém vocabulário de fornecedor.

**Duas telas viraram uma.** Antes: "os três fornecedores caíram" (503) e "a nossa API caiu"
(rede), com textos e cores distintos. A distinção é real — e descreve a *nossa* infraestrutura.
Para quem está comprando passagem as duas significam "não há ofertas agora" e pedem a mesma
ação. Ela sobrevive no `data-erro` e no console. **Isto reverte uma decisão que eu mesmo tinha
documentado como deliberada**, e reverto porque o critério mudou: a pergunta não é "as causas
são diferentes?" (são), é "o usuário faz algo diferente por causa disso?" (não).

Antes de chegar nessa tela, a busca **tenta de novo sozinha uma vez**, após 400 ms — mas só se a
falha veio rápida (< 2 s). Repetir depois de um timeout de 8 s transformaria a espera em 16;
já uma falha instantânea quase sempre passa na segunda. É barato porque o single-flight e o
cache de 60 s da API absorvem a repetição. Falha passageira deixou de virar tela de erro.

### 6.4. A reserva virou uma página, com fluxo em passos

Era um `<dialog>` sobre a lista. Virou a rota `/reservar/:quoteId`, e o que a mudança compra
além do espaço é que **a reserva ganhou um endereço**: dá para recarregar no meio, abrir em
outra aba, voltar pelo botão do navegador. Um diálogo é um estado da tela de busca; uma página
é um lugar.

Isso obrigou dois ajustes que o diálogo escondia:

- **`GET /quotes/:id`** (novo). Uma página precisa se sustentar sem depender do que estava na
  memória do navegador. Devolve a cotação, a rota/data da busca que a gerou, e um campo
  `availability` (`available` | `expired` | `not_bookable` | `already_booked`) — as mesmas
  recusas do `POST /orders`, só que consultáveis **antes** de tentar, para a página não oferecer
  um botão que já sabe que vai falhar. Expiração e "já reservada" **não** viram erro HTTP: a
  página quer exibir a oferta de qualquer jeito, inclusive para explicar por que não dá para
  reservá-la. O `POST /orders` continua sendo a autoridade — entre carregar e clicar, alguém
  pode ter tomado o assento.
- **`web/lib/sessao.ts`**. Com o diálogo, a tela de busca nunca desmontava. Agora sai e volta:
  sem guardar a última busca e as reservas feitas fora do componente, o usuário voltaria da
  reserva para um formulário em branco — depois de ter esperado a busca inteira.

O fluxo tem três passos (**Passageiro → Revisão → Confirmação**), com o resumo da oferta numa
coluna fixa ao lado, visível o tempo todo: quem está digitando o nome precisa poder conferir o
que está comprando sem voltar. Os passos já concluídos são botões — voltar e corrigir o nome é
o motivo mais provável de alguém olhar para a trilha. Os passos à frente não são clicáveis:
pular a revisão não é atalho, é confirmar sem revisar.

**A chave de idempotência ficou mais exercitada, não menos.** O fluxo em passos torna comum o
caso que antes era raro: voltar e corrigir o nome. Como a chave é indexada pela *assinatura* do
payload, o pedido corrigido ganha chave nova em vez de tomar um 409 `IDEMPOTENCY_KEY_CONFLICT`
— que seria a resposta certa da API para a pergunta errada.

**O botão "Reservar" virou `<Link>`.** Reservar é navegação, não ação. De graça: prefetch da
rota, abrir em nova aba, copiar endereço, e o anúncio correto no leitor de tela. Quando a oferta
não é reservável vira `<span aria-disabled>` — link desabilitado não existe, e um `<a>` sem
`href` sumiria da ordem de tabulação em vez de aparecer como indisponível.

**Documento com tipo e máscara — e a máscara nunca chega ao banco.** O passo do passageiro tem
um seletor CPF/Passaporte que troca a máscara do campo. A regra que atravessa a implementação:
*a máscara é da tela, o dado é limpo.* `123.456.789-01` vira `12345678901` antes de sair do
cliente, **e é normalizado de novo no schema do `POST /orders`** — a API não pode confiar que o
cliente limpou, senão um `curl` grava a pontuação e o mesmo CPF passa a existir em duas grafias
numa coluna que ninguém consegue mais pesquisar sem tratar linha a linha.

Isso conecta com o RF2 de um jeito que não é óbvio: como o `requestHash` é calculado **sobre o
valor já normalizado**, mandar `111.444.777-35` e depois `11144477735` é o *mesmo* pedido. Sem
normalizar antes de hashear, a repetição legítima viraria `409 IDEMPOTENCY_KEY_CONFLICT`.
Verificado ponta a ponta: o banco guarda `11144477735 | cpf` e o reenvio sem máscara volta com
`Idempotent-Replay: true`.

O tipo virou coluna (`passengerDocumentType`, migração aditiva e nullable). Sem ele o valor
limpo é uma sequência sem significado: não dá para remascarar na exibição nem para saber o que
validar. É o que permite a confirmação exibir `111.444.777-35` a partir do que voltou do banco,
e o que faria uma futura tela de histórico funcionar sem gambiarra.

`web/lib/mascaras.ts` é a função base pedida: um motor dirigido por padrão (`#` dígito, `A`
letra, `*` alfanumérico, o resto literal) mais um registro de tipos. Incluir RG ou CNH é
acrescentar uma entrada, não escrever outro formatador — `aplicarMascara('12345678',
'##/##/####')` devolve `12/34/5678` sem saber o que é um documento.

Duas decisões dentro dele que valem justificar:

- **CPF valida dígito verificador.** Sem isso a máscara é enfeite: o campo aceitaria
  `111.111.111-11` com toda a pontuação no lugar. Um CPF errado numa passagem só aparece no
  balcão de embarque.
- **Passaporte NÃO ganha máscara posicional.** O brasileiro é `AA######`, mas o americano tem 9
  dígitos e o português tem outra ordem. Um padrão rígido recusaria cliente com documento
  estrangeiro — e recusar cliente para deixar o campo bonito é o pior negócio possível. O que
  resta ainda é máscara: 9 posições, só alfanumérico, maiúsculas.

**A contagem regressiva finalmente usa o `expiresAt`.** Numa página onde a pessoa fica parada
digitando, mostrar quanto tempo o preço está garantido é o mínimo — e é o oposto de descobrir o
prazo clicando em "Confirmar" e recebendo um 410.

### 6.5. "Minhas reservas" sem ter login

A pergunta que a página levanta antes de qualquer código: **de quem** são as reservas, num
sistema sem autenticação? Só há uma resposta honesta — *as que este navegador fez* — e quem sabe
isso é o cliente, não o servidor.

Daí a forma do endpoint: **`GET /orders?ids=a,b,c`, e sem `ids` a resposta é lista vazia.** Não
existe listagem sem filtro. Uma entregaria nome e documento de todo passageiro a quem passasse
pela URL; exigir os ids faz do próprio id a credencial. E o default é invertido de propósito: o
padrão de listagem é "sem filtro = tudo", mas aqui o filtro **é** a autorização, então esquecê-lo
não pode significar "me dê tudo". O caminho do descuido tem que ser o inofensivo — e há um teste
que semeia reservas, chama `GET /orders` sem parâmetro e exige `[]`.

Isso é **URL-capacidade, não autorização**: quem tem o id vê a reserva. Para um desafio sem login
é a fronteira honesta; em produção o filtro passaria a ser o dono da sessão, e o `?ids=` viraria
no máximo um refinamento. Registro isso como limitação assumida, não como solução.

**Os ids ficam em `localStorage`, e isso contradiz `sessao.ts` de propósito.** Lá a última busca
vive só em memória, e morrer no recarregamento é a feature — cotação de preço envelhece. Uma
reserva confirmada é um fato: não envelhece, e perdê-la num F5 seria apagar a única trilha que a
pessoa tem para reencontrá-la. Naturezas diferentes, tempos de vida diferentes.

Só os **ids** ficam locais; os dados vêm sempre da API. Um id salvo que o banco já não conhece é
tratado como normal e contado ("uma reserva antiga não está mais disponível"), nunca como erro —
o registro local é trilha, não fonte da verdade.

**`OrderResponse` ganhou `trecho`.** A falta só ficou óbvia com a lista na frente: "GOL · 18.500
milhas" sem dizer para onde não é uma reserva, é um recibo de algo indeterminado. Incluir não
arranha o RF2 — origem, destino e data são fatos imutáveis da `Search`, então a resposta do
replay continua idêntica à da criação.

### 6.6. A lista ficou comparável, não só legível

Cada card ganhou uma barra proporcional ao maior valor da lista e o delta contra a melhor oferta
(`+2.500 vs. a melhor`). Uma coluna de números alinhados é legível; saber se 21.000 é *muito*
pior que 18.500 exigia fazer a conta. A barra parte do zero — esticar a escala para exagerar as
diferenças deixaria a comparação mais "clara" e mentiria sobre a proporção.

A barra de progresso da busca combina duas medidas reais e nunca inventa uma terceira:
`concluidos / total`, que salta quando um parceiro entrega, e o tempo decorrido contra o teto de
6 s, que faz a barra andar entre uma entrega e outra. Ela não passa de 95% enquanto houver algo
por chegar.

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
  TTL, ou particionamento por data. Ficou mais relevante depois que a persistência virou
  incremental: uma busca interrompida no meio agora deixa uma linha `Search` sem status final.
  Ela nasce com `cacheExpiresAt` null e nunca é servida, então é lixo inerte e não resultado
  errado — mas é lixo que ninguém recolhe. O expurgo teria que preservar `Search` com `Order`
  pendurada, porque `Order.quote` é `RESTRICT`: um assento vendido não pode sumir por efeito
  colateral de faxina.
- **Assento bloqueado durante a reserva.** Hoje a cotação só fica indisponível quando a reserva
  commita; entre a escolha e o `POST /orders` ela segue reservável por outra pessoa, que recebe
  409 `QUOTE_ALREADY_BOOKED`. Perder a corrida no fim é pior do que não poder entrar nela, mas
  resolver exigiria estado de "em reserva" com expiração — outra máquina de estados inteira. Com
  6 fornecedores reais e não um mock, seria a próxima coisa que eu faria.
- **`strict: true` no tsconfig da API.** Deixei como veio. Ligar mexeria em configuração que o
  enunciado não pediu e arriscaria brigar com o client gerado do Prisma; escrevi tipos
  explícitos no código novo em vez disso.
