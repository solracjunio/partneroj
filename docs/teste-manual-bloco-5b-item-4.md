# Teste manual — acerto

**Só em ambiente local, com uma sociedade fictícia.** Anunciar o acerto não tem volta. Em produção, pare na tela "O acerto ainda não foi anunciado" e não toque em **Sim, anunciar**.

Use a API local na porta 3000, com um administrador, um sócio e um leitor, e um projeto de obra.

## Preparar

Na raiz, dentro de `devbox shell`:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/SettlementPage.test.tsx
pnpm --filter @partneroj/web dev
```

Registre um gasto de cada sócio, com valores diferentes, e um aporte em uma conta.

## Conferir

1. Os três veem **Acerto ▸**. Só o administrador vê **Anunciar acerto**.
2. Toque em **Anunciar acerto** e depois em **Voltar**: nada muda.
3. Confirme. A tela mostra a data do anúncio e a data mínima, 7 dias depois.
4. Tente registrar um gasto e desfazer outro: os dois dizem que o acerto foi anunciado.
5. Recue o anúncio no banco **local** e reabra a tela:

   ```sql
   update projects set settlement_announced_at = now() - interval '8 days'
   where settlement_announced_at is not null;
   ```

6. Em **Pronto**, as retiradas e os Pix, somados aos saldos da tela **Saldos**, zeram o que cada um tem a receber ou a pagar.
