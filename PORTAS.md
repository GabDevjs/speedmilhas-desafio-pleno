# Portas e processos

Notas operacionais deste repo. Nada aqui é requisito do desafio — é o que se aprende
rodando três serviços ao mesmo tempo numa máquina que já tem outras coisas de pé.

## O mapa

| Serviço | Porta do enunciado | Onde o `.env.example` aponta |
|---|---|---|
| API (Nest) | 3000 | 3000 |
| Web (Next) | 3001 | 3001 |
| Postgres | 5432 | 5432 |
| Fornecedores mock | 4000 | 4000 |

Os `.env.example` mantêm os defaults do enunciado, e é assim que devem ficar: o avaliador
clona e roda sem ajustar nada. Se na sua máquina 3000 ou 5432 já estiverem ocupadas — 3000
é porta de Docker por padrão em metade dos projetos — mude apenas o `.env` local, que é
gitignorado:

```bash
# .env da raiz
POSTGRES_PORT=5433

# api/.env
DATABASE_URL="postgresql://postgres:postgres@localhost:5433/speedmilhas?schema=public"
PORT=3100

# web/.env  — precisa casar com o PORT acima
NEXT_PUBLIC_API_URL=http://localhost:3100
```

Uma segunda instância da API (para exercitar o RF4 à mão) sobe com `PORT=3110 npm run start:dev`.

## Porta ocupada: quem está lá?

**Use `ss`, não `lsof`.** Constatado nesta máquina: com um `next-server` escutando em `*:3001`,
o socket estava no `/proc/net/tcp6` e o `/proc/PID/fd` apontava para ele — e mesmo assim
`lsof -i tcp:3001` voltava vazio. O `ss` acertou sempre.

```bash
ss -ltnp | grep 3001
fuser 3001/tcp
```

## Matar de verdade: por grupo, não por PID

Um dev server não é um processo, é uma árvore — e **quem segura a porta é a folha**:

```
npm run dev                      ← o que você tenta matar
 └ sh -c next dev -p 3001
   └ node .../next dev -p 3001
     └ next-server               ← quem segura :3001
       └ pool_entry-[turbopack-node]

npm run start                    ← idem
 └ sh -c nest start
   └ node .../nest start
     └ sh -c node dist/main
       └ node dist/main          ← quem segura :3100
```

`npm run X` já insere duas camadas antes do seu comando começar. `kill <pid-do-topo>` mata
uma e deixa as outras órfãs, ainda com a porta presa. O certo é o **process group**:

```bash
kill -- -$(ps -o pgid= -p <PID> | tr -d ' ')
```

O `-` antes do número transforma PID em PGID. Cuidado: `ss` devolve PID, nunca PGID, e o PGID
costuma ser um número que não aparece na lista (o líder do grupo pode já ter morrido).

Função que faz a tradução inteira:

```bash
killport() {
  local pid=$(ss -ltnp | grep -oP "(?<=:$1\s)\s*.*pid=\K\d+" | head -1)
  [[ -z $pid ]] && { echo "porta $1 livre"; return 1 }
  kill -- -$(ps -o pgid= -p $pid | tr -d ' ')
}
```

**Nunca comece por `kill -9`.** O SIGKILL não dá chance de limpeza: o `next dev` não chega a
avisar o `next-server` nem os workers do Turbopack, e eles sobrevivem órfãos. O `-9` fabrica
o problema que deveria resolver. Nas duas vezes em que precisei limpar aqui, SIGTERM por
grupo derrubou a árvore inteira sem sobreviventes.

## Quando o Ctrl-C não alcança

Ctrl-C não se propaga de pai para filho. O driver do terminal entrega `SIGINT` ao **process
group em primeiro plano daquele tty**, de uma vez — todos os processos da árvore herdam o
mesmo PGID e recebem juntos. Por isso, quando funciona, funciona inteiro.

Três colunas dizem se ele tem chance:

```bash
ps -eo pid,pgid,sid,tty,args | grep next
```

| Sintoma | Significado |
|---|---|
| `TTY ?` | sem terminal de controle — **Ctrl-C não tem caminho**, só `kill` |
| `PGID == SID` | lançado por shell **sem job control** (`sh -c`, task de IDE, ferramenta de agente) |
| `ps -p <SID>` vazio | o líder da sessão morreu; ela nunca mais recebe sinal de terminal |

Compare com uma árvore saudável: rodando `npm run dev` num terminal interativo, o zsh coloca o
job num grupo **próprio** (`PID == PGID`, `SID` diferente, `TTY pts/N`). É essa separação que
permite ao Ctrl-C atingir o job sem matar o shell junto.

**Consequência prática:** qualquer coisa iniciada com `(comando &)` a partir de um shell que
sai em seguida — inclusive ferramentas automatizadas — nasce sem tty e só morre por `kill`
explícito. Se você compartilha a máquina com um processo assim, ele vai parecer que o seu
servidor "morreu sozinho": na verdade ele foi derrubado e substituído por um invisível que
ficou com a porta.
