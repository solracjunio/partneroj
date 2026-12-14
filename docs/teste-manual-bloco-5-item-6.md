# Teste manual — propor correções de lançamentos

Use uma sociedade de teste, com contas Banco e Caixa ativas, pelo menos dois votantes e um leitor com peso no projeto. Use a API local na porta 3000 ou um ambiente descartável acessível pelo celular. Não faça estes lançamentos numa sociedade real.

## Preparar

Na raiz, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/api test --reporter=dot src/ballots/ballots.controller.test.ts
pnpm --filter @partneroj/web test --reporter=dot src/ContestEntry.test.tsx src/contest.test.ts src/BallotPage.test.tsx
pnpm --filter @partneroj/web dev
```

O build e os testes devem passar. Com a API no ar, abra o app e use **Outros lançamentos** para registrar os seis tipos. Faça um aporte que deixe saldo suficiente para retirada, transferência e reembolso. Anote as URLs do detalhe e o saldo das contas.

## Conferir

1. Em cada detalhe, abra **Discordo deste lançamento → Corrigir os dados do lançamento**. Confira os campos preenchidos: sócio e conta no aporte em dinheiro, retirada e reembolso; só o destino na receita; somente o sócio no aporte em bens; duas contas distintas na transferência. Na receita, troque conta por bolso (ou vice-versa) e confira que a revisão mostra só o destino novo.
2. Mude valor, data ou descrição, escreva o motivo e toque em **Revisar correção**. Nenhuma votação deve abrir ainda. Compare **Original** e **Proposta**; volte para editar e confira que os dados não sumiram. Confirme a abertura. Na sessão de outro votante, leia a comparação antes dos botões de voto.
3. Aprove uma transferência de R$ 10,00 corrigida para R$ 12,01. Ao atingir o quórum, o original deve constar como estornado e a substituição como R$ 12,01. Em relação ao saldo imediatamente anterior à aprovação, Banco deve perder R$ 2,01 e Caixa deve ganhar R$ 2,01. Rejeite outra proposta com votos suficientes: o original continua em vigor e o saldo não muda.
4. Em outro lançamento, tente corrigir uma retirada para um valor maior que o saldo permite. A API deve recusar a abertura, explicar o saldo insuficiente e manter valor, motivo e demais escolhas. Ajuste o valor e revise novamente.
5. Se houver um lançamento de projeto anterior ainda contestável, abra-o pelo link: confira o nome do projeto original e os sócios com peso nele, inclusive o leitor quando aplicável. Teste uma mudança de data com competência igual (acompanha a nova data) e outra com competência distinta (permanece a original).
6. Em uma receita ou aporte em bens com categoria original arquivada, a revisão não deve prosseguir até escolher outra categoria ou **Sem categoria**. Se outra sessão arquivar uma categoria ou uma conta escolhida na proposta durante a edição, confirme a proposta: a recusa deve oferecer **Atualizar opções** sem apagar valores, data, motivo ou outras escolhas válidas. Escolha uma opção disponível e revise novamente. Se a conta do original estiver arquivada, o detalhe preserva o nome, mas não oferece contestação.
7. Repita com um gasto do bolso com comprovante: o comprovante continua acessível, e **Corrigir os dados do gasto** e **Arquivar** continuam disponíveis quando o lançamento é contestável. Em despesa paga por conta, a opção de correção não deve aparecer.
8. Bloqueie temporariamente o POST de abertura. Após tentar confirmar, desbloqueie e clique em **Verificar se a votação abriu**. Se não houver votação, o app volta ao formulário com os dados preenchidos. Se o servidor tiver recebido o POST, o app oferece o link da votação sem repetir o envio.
