# Teste manual — detalhes e feed dos lançamentos

Use um ambiente descartável, com a API rodando a versão deste item. Não teste na sociedade real. Prepare uma sociedade com dois participantes com peso no projeto, um leitor, duas contas ativas e uma categoria. Prepare uma sessão em outro perfil para uma segunda sociedade.

## Preparar

Na raiz do repositório, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/db test --reporter=dot src/entry-details.test.ts
pnpm --filter @partneroj/api test --reporter=dot src/entries/entries.controller.test.ts src/isolation.test.ts
pnpm --filter @partneroj/web test --reporter=dot src/EntryPage.test.tsx src/entry.test.ts src/feed.test.ts
```

Os comandos devem passar. Os testes de API e banco usam o Kiri conforme `AGENTS.md`. Para o navegador, abra o aplicativo do ambiente descartável. Se a API de teste estiver rodando localmente na porta 3000, use `pnpm --filter @partneroj/web dev` e abra o endereço anunciado pelo Vite.

## Conferir no navegador

1. No projeto inicial, registre um gasto pela tela **Fiz um gasto**, com categoria e comprovante. Abra **Atividades → gasto**. Confira **Quem pagou**, **Quem registrou**, **Dia do gasto**, o projeto original e o acesso ao comprovante.
2. Ainda no projeto inicial, use as rotas `POST /entries/contributions`, `/entries/in-kind-contributions`, `/entries/incomes`, `/entries/withdrawals`, `/entries/transfers` e `/entries/reimbursements` da API de teste. Os corpos estão em `/api/openapi.json` no mesmo endereço do aplicativo. Registre nessa ordem: o aporte deve deixar saldo suficiente para as saídas. Use contas diferentes na transferência e indique outro participante como destinatário do reembolso. Os formulários no celular não fazem parte deste item.
3. Abra **Atividades**. Cada registro precisa trazer seu nome próprio, sem ser chamado de gasto. No detalhe da transferência, confira as duas contas; no reembolso, confira a conta de origem e o participante como destino, separado de quem registrou. No aporte em bens, não deve aparecer conta de destino.
4. No detalhe da transferência, toque em **Desfazer este lançamento**, informe um motivo e confirme. No feed, confira **desfez a transferência**, valor sem sinal negativo e motivo. Abra o estorno e siga o link de volta ao original; as contas devem aparecer na mesma ordem.
5. Arquive a categoria do gasto e a conta de destino da transferência estornada. Crie um projeto mais novo. Como leitor da sociedade original, reabra as duas entradas antigas: devem mostrar o projeto original, a categoria e as contas, apesar do arquivamento. A resposta de `GET /api/entries/{entryId}` deve trazer também o ID da categoria no gasto.
6. No perfil da outra sociedade, abra a mesma URL de detalhe. A tela deve informar que o lançamento não foi encontrado; `GET /api/entries/{entryId}` deve responder `404`.
