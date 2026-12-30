# Bloco 5B: contas, relatórios e acerto no app

Desenho aprovado em 14/12/2026. O bloco segue em modo normal: o quiz do fechamento do bloco 5 terminou em 3/5 ([registro](horas.md), [ADR 0003](adr/0003-uso-de-ia-no-desenvolvimento.md)).

## Objetivo

Completar o app web previsto no plano antes do marco de portfólio. O [bloco 5](bloco-5.md) entregou os lançamentos e as correções. Faltam três assuntos: cadastrar contas e categorias, ver para onde o dinheiro foi e fazer o acerto de uma obra.

O bloco não é só de telas:

| Assunto | O que já existe | O que falta |
| --- | --- | --- |
| Contas e categorias | Rotas para listar, criar, renomear, arquivar e restaurar | A tela. O `admin-cli` cria categorias, mas não contas |
| Relatórios | Saldos e "quanto cada um já colocou". No domínio, `totalsByCategory`, ainda sem uso | Rotas e telas de gastos por categoria e de fluxo mensal |
| Acerto | Rotas para anunciar e consultar | A tela e o tipo do projeto no contrato que o app lê |

## Como fica no celular

A tela inicial ganha **Relatórios ▸** e, em projeto de obra, **Acerto ▸**. Os dois aparecem para qualquer membro, leitor incluído. **Contas e categorias ▸** aparece só para o administrador.

**Contas e categorias.** Duas listas, cada uma com criar, renomear, arquivar e restaurar. Os itens arquivados ficam separados dos ativos. A conta nova começa em zero e a tela não pede saldo inicial.

**Relatórios**, sempre do projeto atual:

- **Gastos por categoria:** só as despesas (`expense`), com o total de cada categoria e o total geral. Categorias arquivadas aparecem com o nome, e despesa sem categoria vira a linha **Sem categoria**, para o total fechar. O aporte em bens aparece em uma linha separada, fora do total de gastos.
- **Fluxo mensal:** para cada mês da competência (não da data do pagamento), os gastos, as receitas e os aportes em bens. Abertura, aporte, retirada, transferência e reembolso não entram: movem dinheiro entre sócios e contas, ou registram o que já havia ([ADR 0007](adr/0007-lancamento-de-abertura.md)).

Os relatórios são listas com texto e valor. Gráficos ficam fora.

**Acerto**, conforme o estado devolvido pelo servidor:

| Estado | O que a tela mostra |
| --- | --- |
| Não anunciado | Explicação do acerto. O administrador vê **Anunciar acerto** |
| Aguardando | A data do anúncio, a data a partir da qual o acerto pode sair e o aviso de que votações abertas precisam terminar antes, com um atalho para **Votações** |
| Pronto | Quem paga quem: retiradas sugeridas (de uma conta para um sócio) e Pix (de sócio para sócio), que cada um faz por fora do app |

Em todos os estados aparece o aviso: "Este acerto mostra quanto cada um contribuiu. Ele não define quem é dono do imóvel."

## Regras para a implementação

- **A API decide.** A tela esconde atalhos pelo papel, mas quem recusa é o servidor. A API devolve o código da recusa e o web escreve a mensagem em português. Em nome já usado, a mensagem lembra que o nome pode estar em um item arquivado, que dá para restaurar.
- **Arquivar conta trava o desfazer.** Só é possível arquivar conta zerada. Enquanto ela estiver arquivada, os lançamentos que passaram por ela não podem ser desfeitos; a tela avisa antes de arquivar.
- **Anunciar não tem volta.** Não existe rota para cancelar. O anúncio bloqueia na hora novos lançamentos, estornos e votações sobre lançamentos. Votações já abertas continuam e, se aprovadas, ainda gravam a correção. A tela explica isso e pede uma confirmação separada antes de enviar.
- **Estorno anula na mesma linha.** O estorno mantém tipo, categoria e competência do original, com o valor invertido. Os relatórios somam com sinal e não filtram lançamentos desfeitos.
- **Soma no servidor, em centavos.** As rotas novas devolvem os valores como texto ([ADR 0005](adr/0005-dinheiro-em-centavos-com-bigint.md)). O web só formata.
- **Isolamento por sociedade.** Sociedade e projeto vêm da sessão, e os testes das rotas novas conferem o acesso de outra sociedade.
- **Projeto contínuo não tem acerto.** A consulta responde 404 para ele. O app precisa saber o tipo do projeto para não mostrar o atalho.
- **Nomes em inglês nas rotas** ([ADR 0001](adr/0001-idioma-do-projeto.md)). Os relatórios seguem o padrão `projects/current/...`. O acerto já existe em `projects/:projectId/settlement`, e o app pega o id em `GET /projects/current`.

## PRs, em ordem

Quem fechar um item marca a caixa e anota o número do PR aqui. Cada item com tela tem um roteiro de teste manual.

- [x] **1. Contas e categorias.** Só web. Primeiro da fila porque é o único caminho para criar uma conta sem chamar a API à mão. PR #199.
- [x] **2. Rotas dos relatórios.** `db`, `contracts` e `api`: por categoria (reaproveitando `totalsByCategory`) e fluxo mensal. Testar estorno, lançamento substituído por votação, aporte em bens e acesso de outra sociedade. PR #200.
- [x] **3. Telas dos relatórios.** Só web, incluindo o projeto sem lançamentos. PR #202.
- [x] **4. Acerto.** Informar o tipo do projeto ao app. Na tela, anunciar com confirmação e mostrar os três estados. Os nomes dos sócios e das contas vêm da rota de saldos, porque a lista de membros é só do administrador. PR #203.

## Pronto quando

- [ ] Um administrador cria uma conta e uma categoria no celular e as usa em um lançamento. Arquivar uma conta com saldo é recusado com o motivo.
- [ ] Os gastos por categoria e o fluxo mensal batem no centavo com uma sociedade fictícia preparada, inclusive depois de desfazer um lançamento.
- [ ] O administrador anuncia o acerto, o app passa pelos três estados e, no cálculo, as transferências sugeridas zeram os saldos.

O teste de uso com os sócios, incluindo votar numa contestação sem ajuda, fica para o fim do projeto, como o plano já prevê. Os roteiros manuais usam sempre uma sociedade fictícia, porque o anúncio do acerto não pode ser desfeito. O estado **Pronto** só chega 7 dias depois do anúncio: o roteiro do item 4 roda em ambiente local e recua a data do anúncio direto no banco de teste.

**Em produção, o teste do acerto para em "Não anunciado" e nunca confirma o anúncio.** Criar um projeto só para o teste não resolve: o app usa o projeto mais recente da sociedade, que passaria a ser o de teste para todos.

## Fora deste desenho

- Fechamento de período na interface e criação de períodos (bloco 7).
- Chave Pix no app: cadastrar, mostrar ou copiar. O plano previa isso; ficou fora do escopo em 14/12/2026. A coluna `members.pix_key` continua no banco, sem uso.
- Criar sociedade ou projeto pelo app, e um seletor de projetos.
- Cancelar um anúncio de acerto e registrar que uma transferência foi paga. Hoje o anúncio bloqueia novos lançamentos, então as retiradas sugeridas não podem ser registradas no sistema. Isso precisa ser resolvido antes do acerto real, em dezembro de 2027.
- `relatorios/uso` (métricas de uso), que é do marco de portfólio.
- Gráficos e exportação.
