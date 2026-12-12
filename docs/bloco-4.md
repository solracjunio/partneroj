# Bloco 4: lançamentos, votação e acerto

Desenho aprovado em 10/12/2026. É a lista de trabalho do bloco: **quem fechar um PR marca a caixa e anota o número no mesmo PR.** Se o desenho mudar, mude aqui e registre em [Mudanças no desenho](#mudanças-no-desenho).

Regras da votação: [ADR 0004](adr/0004-votacao-sobre-lancamento-por-unanimidade.md). Estimativa do plano: 40 h. Modo normal ([ADR 0003](adr/0003-uso-de-ia-no-desenvolvimento.md)).

## Ponto de partida

| Já existia | Faltava |
|---|---|
| Abrir votação sobre lançamento e votar, no `db` (`entry-ballots.ts`, `ballot-votes.ts`) | Encerrar e aplicar o resultado |
| Apuração (`tallyBallot`) e os 4 resultados, no `domain` | Rotas, telas, job, lembrete e avisos |
| Tabelas de votação e de períodos | Votação sobre membro |
| Despesa do bolso e estorno | Outros tipos de lançamento, períodos e anúncio do acerto |

## PRs, em ordem

- [x] **1. `db`: trava da sociedade** nos caminhos que já existem (estorno, abrir votação, votar), com testes de corrida. (#160)
- [x] **2. `db`: encerrar e aplicar** (`closeBallotIfDue`), com a auditoria das votações. O estorno do autor encerra a votação como "prejudicada". (#162)
- [x] **3. `api`: abrir, listar, detalhar e votar.** A leitura de uma votação vencida a encerra antes de responder. Cada rota ganha um caso em `apps/api/src/isolation.test.ts` e entra no OpenAPI. (#164)
- [x] **4. `worker`: job de encerramento, lembrete de 24 h e avisos** (abertura, lembrete só para quem não votou, resultado). (#166)
- [x] **5. `web`: "Discordo deste lançamento"** (arquivar ou corrigir, com motivo) e tela de votações com "Concordo" e "Não concordo". (#168, #169)
- [x] **6. `db` + `api`: aporte e retirada.** `recordAccountEntry` e as rotas `POST /entries/contributions` e `/entries/withdrawals`, com o aviso nomeando o sócio. (#171)
- [x] **7. `db` + `api`: receita, aporte em bens, transferência e reembolso.** (#173)
- [x] **8. `api`: fechar período**, recusado se houver votação aberta sobre um lançamento dele ou uma correção proposta para ele. Votações já vencidas são encerradas antes.
- [x] **9. `db` + `api`: anúncio do acerto** (7 dias antes; depois dele não se abre votação, e o acerto é gerado quando as abertas terminarem) e conferência de `relatorios/saldos`.
- [x] **10. Votação sobre membro** (migration, `db`, `api`, `worker` e `web`). Como a votação pode tornar leitor quem votava, `changeRole` e a aplicação do resultado pegam a trava da sociedade, depois as dos administradores. [Roteiro de teste manual](teste-manual-bloco-4-item-10.md). (#178)

## Decisões técnicas

### Uma trava por sociedade

Toda transação que mexe em dinheiro, votação ou período começa travando a linha da sociedade (`FOR NO KEY UPDATE`) e **depois lê os dados num comando novo**.

- **Por quê:** nada serializa o saldo de uma conta. Duas retiradas ao mesmo tempo podem passar pela conferência e deixá-la negativa.
- A trava só ordena; quem recusa é a conferência feita depois dela.
- Ordem fixa quando houver mais de uma: sociedade, depois linhas de administradores (como em `member-roles.ts`).

### Um só lugar encerra a votação

`closeBallotIfDue` trava, relê, apura e, se aprovada, grava na mesma transação o estorno, o lançamento corrigido (`source = 'ballot'`), o feed, a auditoria e o aviso. É idempotente. Quem chama: o voto, o estorno do autor, o job do prazo e a leitura.

Conta arquivada ou saldo insuficiente na hora de aplicar: "sem efeito", com o motivo.

### Job agendado na abertura

- Encerramento e lembrete entram na fila na mesma transação que abre a votação.
- Job que dispara antes da hora (relógio do banco e da aplicação) se reagenda.
- Ao subir, o worker procura votações vencidas.

## Decisões de produto

- **10/12:** o bloco 4 faz só as telas de votação (PR 5). As telas dos novos tipos de lançamento ficam no bloco 5.
- **10/12:** remover um sócio é a pessoa virar **Leitor**: perde o voto, e os pesos nos projetos e o histórico não mudam.
- Votação sobre membro é por maioria absoluta (ADR 0004). Alvo leitor: a proposta é virar sócio. Alvo sócio ou administrador: virar leitor. Sem coluna nova de proposta.
- Votação sobre membro que deixaria menos de 2 administradores: "sem efeito".
- Votação sobre membro precisa de um índice único novo: uma aberta por pessoa.

## Pronto quando

- [x] `relatorios/saldos` bate com a regra de ouro.
- [x] Uma votação de correção aprovada gera o estorno e o lançamento corrigido.
- [x] Uma votação vencida com o worker parado é encerrada na leitura.

Casos de teste obrigatórios: votação empatada, com abstenções, autoestorno durante a votação, aprovação que deixaria a conta negativa, contestar o lançamento corrigido, mudança de papel depois da abertura e apuração repetida.

## Fora deste bloco

- Limpeza de inscrições de push: a remoção quando o serviço responde 404 ou 410 já existe.
- Fechamento de período na interface (bloco 7).

## Mudanças no desenho

- **11/12:** no item 5 a tela só **corrige despesa paga do bolso de um sócio**; os outros tipos de lançamento podem ser arquivados, e o formulário de correção deles vem com as telas do bloco 5. A tela do lançamento ganhou `canContest` e `openBallotId` (o servidor decide, como `canReverse`), e a leitura do lançamento encerra antes a votação vencida.
- **11/12:** no item 6, aporte e retirada **não checam período fechado nem acerto anunciado**, como o gasto e o estorno também não checam hoje. As duas checagens entram nos itens 8 e 9, que devem cobrir os quatro caminhos (gasto, estorno, aporte e retirada). Aporte e retirada aceitam qualquer sócio com peso no projeto (inclusive um leitor que tenha peso), registrados por quem vota.
- **Item 7:** quem vota registra receita para conta ativa ou para o bolso de sócio com peso, aporte em bens de sócio com peso, transferência entre duas contas ativas distintas e reembolso de conta ativa para sócio com peso. O reembolso não aponta para uma despesa específica. A competência é a própria data do lançamento, como no item 6; os itens 8 e 9 também precisam cobrir estes quatro tipos. Arquivar uma conta agora pega a trava da sociedade antes de conferir se o saldo é zero.
- **Item 8:** um administrador fecha um período existente de projeto contínuo por `POST /periods/:periodId/close`. Se outra votação aberta impedir o fechamento, as apurações já feitas ainda são gravadas. Períodos fechados recusam novos lançamentos e estornos na competência, sem impedir a repetição idempotente de um lançamento já gravado.
- **Item 9:** um administrador anuncia o acerto de uma obra por `POST /projects/:projectId/settlement/announce`. O anúncio bloqueia imediatamente novas votações e lançamentos manuais (inclusive estorno), mas preserva as votações já abertas e as repetições idempotentes de lançamentos. Repetir o anúncio não muda a data. Qualquer membro pode consultar `GET /projects/:projectId/settlement`: a consulta calcula as sugestões a partir do razão depois de 168 horas e da apuração de todas as votações da obra. Votações vencidas são apuradas na leitura se o worker ainda não as encerrou. Não há job de acerto, pagamento automático nem tela neste item. O teste de `GET /projects/current/balances` confere no centavo que a soma dos saldos dos sócios é igual à soma dos saldos nas contas.
- **Item 10:** a proposta é inferida pelo eleitorado congelado: se o alvo votava, vira leitor; se não votava, vira sócio. Os avisos usam os jobs de votação existentes. O resultado coletivo é auditado sem atribuir a mudança a um único membro.
