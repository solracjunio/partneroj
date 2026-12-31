# Teste manual — modo demo

Só em ambiente local, com um banco vazio.

## Preparar

Na raiz, dentro de `devbox shell`, com a API na porta 3000 em modo demo:

```sh
pnpm build
DEMO_MODE=true PUBLIC_URL=http://localhost:5173 \
  DATABASE_URL=<banco local já preparado> UPLOADS_DIR=/tmp/partneroj-demo \
  node apps/api/dist/main.js
```

Em outro terminal, `pnpm --filter @partneroj/web dev`. Não defina as chaves VAPID.

## Conferir

1. Em uma janela anônima, a primeira tela mostra **Entrar como visitante**, sem pedir convite nem digital.
2. Um toque leva à tela inicial, com o saldo. Não há cartão de digital, de instalação nem de avisos.
3. Em **Fiz um gasto** não há campo de foto. Salve um gasto.
4. Nas atividades, abra um gasto com comprovante: o recibo fictício abre, e não há botão para anexar.
5. Em **Votações**, vote na votação aberta. Ela encerra.
6. Em outra janela anônima, entre: o gasto e o voto da primeira não aparecem.
7. Pare a API e suba de novo com `PUBLIC_URL=https://partneroj.com.br`: ela não sobe.
8. Suba sem `DEMO_MODE`: a primeira tela volta a pedir convite ou digital.
