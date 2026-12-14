# Bloco 5: registrar e corrigir lançamentos no app

O primeiro item foi aprovado para implementação. O bloco segue em modo normal: o quiz do bloco 4 terminou em 4/5 ([registro](horas.md), [ADR 0003](adr/0003-uso-de-ia-no-desenvolvimento.md)).

## Objetivo

Um sócio consegue registrar no celular o que aconteceu com o dinheiro ou os bens do projeto. Se um lançamento estiver errado, outro sócio consegue propor a correção no próprio lançamento, sem precisar saber como o razão funciona.

O [bloco 4](bloco-4.md#mudanças-no-desenho) entregou as rotas de registro. Deixou para este bloco as telas de **aporte em dinheiro, retirada, receita, aporte em bens, transferência e reembolso**, além do formulário de correção para os tipos além da despesa paga do bolso. **Fiz um gasto** já funciona e continua disponível.

## Como fica no celular

Na tela inicial, quem pode lançar mantém o atalho **Fiz um gasto** e ganha **Outros lançamentos**. O tipo escolhido abre um formulário com valor, data e descrição opcional, mais os campos abaixo. O projeto em uso aparece na tela, sem acrescentar um seletor de projetos.

| Tipo | O que a pessoa escolhe |
| --- | --- |
| Aporte em dinheiro | De qual sócio sai e em qual conta da sociedade entra. |
| Retirada | De qual conta sai e para qual sócio vai. |
| Receita | Onde o dinheiro entrou: em uma conta da sociedade ou no bolso de um sócio. |
| Aporte em bens | Qual sócio aportou o bem e o valor atribuído a ele. Não movimenta uma conta. |
| Transferência | De qual conta sai e em qual outra conta entra. |
| Reembolso | Qual conta pagou e qual sócio recebeu. Não pede um gasto para vincular. |

O lançamento salvo abre seus detalhes. A tela mostra quem ou qual conta movimentou o valor, sem confundir essa informação com quem registrou a operação. No feed, o tipo aparece pelo nome: uma retirada não deve ser chamada de gasto, nem quando for desfeita.

Na tela de um lançamento contestável, **Discordo deste lançamento** mantém **Arquivar** e oferece **Corrigir** para os tipos cobertos. A correção começa com os dados do original, mantém seu tipo e projeto, pede um motivo e mostra a proposta para revisão antes de enviar. Na votação, quem vota consegue ler o que mudaria antes de decidir. Aprovar não edita o original: o servidor estorna e grava a substituição, conforme os [ADRs de votação](adr/0004-votacao-sobre-lancamento-por-unanimidade.md) e [estorno](adr/0006-lancamentos-imutaveis-com-estorno.md).

## Regras para a implementação

- **Opções vêm da sociedade e do projeto certo.** Listar contas ativas, inclusive as zeradas, e participantes com peso no projeto, mesmo que sejam leitores. Ser elegível como parte de um lançamento não dá permissão para registrá-lo. O autor continua vindo da sessão.
- **A API decide se pode gravar.** O formulário usa os contratos existentes, sem copiar regras de saldo, período, acerto ou votação. Mostrar os motivos de recusa em português e preservar os campos para ajuste. Ações de contestação continuam subordinadas a `canContest`.
- **Valor e reenvio seguem o gasto.** Entrada em reais, conversão para centavos sem ponto flutuante ([ADR 0005](adr/0005-dinheiro-em-centavos-com-bigint.md)) e data local como valor inicial. Reutilizar a mesma `Idempotency-Key` se um registro for reenviado sem alteração; gerar outra após editar o rascunho.
- **Correção usa o projeto do original.** Buscar os participantes pelo projeto do lançamento, não pelo projeto atual. Preservar opções antigas no resumo histórico; uma categoria arquivada pode exigir outra escolha, mas uma conta original arquivada impede a contestação, pois a aprovação precisaria estornar o original. Usar as propostas já previstas em `packages/contracts/src/ballots.ts`.
- **Não perder a competência histórica.** Se ela já for diferente da data do lançamento, preservá-la explicitamente na proposta; sem esse campo, a API assume a nova data do lançamento. Quando as datas coincidem no original, a competência acompanha a data corrigida.

## PRs, em ordem

Quem fechar um item marca a caixa e anota o número do PR aqui.

- [x] **1. Detalhes e feed.** Completar `GET /entries/:entryId` com o projeto, os lados da operação e o ID da categoria, sem esconder os dados históricos de contas e categorias arquivadas. Usar esses dados no detalhe. Nomear os novos tipos no feed e no estorno. Preservar o isolamento por sociedade. [Roteiro de teste manual](teste-manual-bloco-5-item-1.md). (#184)
- [x] **2. Seletor, aporte em dinheiro e retirada.** Mostrar no seletor apenas tipos já entregues. Usar `GET /accounts` para contas ativas, não a lista dos saldos, que inclui arquivadas. Para participantes do projeto atual, reaproveitar `/projects/current/balances` inicialmente, conferindo se o projeto coincide com `/projects/current` antes de usar as opções. Reaproveitar o que já funciona em **Fiz um gasto**: valor, data, erros, envio e reenvio. [Roteiro de teste manual](teste-manual-bloco-5-item-2.md). (#186)
- [x] **3. Receita e aporte em bens.** Testar receita tanto em conta quanto no bolso. No aporte em bens, mostrar que nenhum dinheiro entra em conta. [Roteiro de teste manual](teste-manual-bloco-5-item-3.md). (#188)
- [x] **4. Transferência e reembolso.** Mostrar claramente origem e destino, impedir escolher duas vezes a mesma conta e tratar saldo insuficiente sem apagar o formulário. [Roteiro de teste manual](teste-manual-bloco-5-item-4.md). (#189)
- [x] **5. Preparar a votação para correções.** Mostrar original e proposta antes dos botões de voto, usando os dados que a API já devolve para a proposta. Acrescentar ao contrato de `GET /entries/:entryId` a competência original, mesmo durante votação aberta; condicionar a `canContest` só a lista de participantes com peso para o formulário. A leitura parte do lançamento já autorizado na sociedade da sessão e usa o projeto vinculado a ele, sem aceitar `projectId` do cliente. Testar uma votação aberta, um lançamento do projeto não atual e a recusa de acesso a outra sociedade. Migrar a correção de gasto do bolso para esse contexto e para as categorias da sociedade, sem procurar a categoria original pelo nome. Gasto do bolso não usa conta. [Roteiro de teste manual](teste-manual-bloco-5-item-5.md). (#191)
- [x] **6. Habilitar a correção dos seis novos tipos.** Reusar os campos dos formulários de registro, mas validar o envio com o contrato de proposta. Manter arquivamento e a correção de despesa do bolso funcionando. [Roteiro de teste manual](teste-manual-bloco-5-item-6.md). (#193)

## Pronto quando

- [x] Um sócio registra os seis tipos no celular e encontra cada um no detalhe e no feed. Um leitor não lança, mas pode ser escolhido quando tem peso no projeto. Uma conta ativa com saldo zero pode ser escolhida onde faz sentido.
- [x] Reenviar o mesmo registro após perder a resposta resulta em um só lançamento. Saldo insuficiente, período fechado e acerto anunciado têm mensagens distintas. **Fiz um gasto** e seu comprovante seguem funcionando.
- [x] Um sócio consegue propor correção de cada tipo coberto. Um lançamento de outro projeto usa as opções de seu próprio projeto, sem expor dados de outra sociedade. Os testes conferem que, antes de votar, é possível comparar valor, data, origem e destino, descrição, categoria e competência, quando aplicáveis, incluindo um lançamento cuja competência difere da data.
- [x] Uma correção aprovada gera um estorno e uma substituição. Uma rejeitada mantém o original. O saldo reflete o resultado no centavo.

Antes do fechamento, registrar um roteiro de navegador com a API no ar e uma sociedade fictícia. Preparar duas contas (uma zerada), um leitor com peso, membros suficientes para votar e um lançamento de outro projeto da mesma sociedade. Usar esses dados para conferir os casos acima, incluindo uma transferência recusada e um reenvio depois de perder a resposta.

## Fora deste desenho

- Fechamento de período na interface (reservado ao bloco 7) e telas de anúncio ou consulta do acerto.
- Cadastro de contas, categorias ou projetos, e um novo seletor de projetos.
- Novo fluxo de comprovantes para os seis tipos. O de **Fiz um gasto** e a ação de adicionar comprovante no detalhe continuam como estão.
- Nova forma de registrar despesa paga por conta da sociedade. A correção desse tipo, caso já exista no histórico, fica como ponto a confirmar na aprovação do desenho.
