# Teste manual — telas dos relatórios

Use uma sociedade fictícia, com um administrador e um leitor, e um projeto aberto. Use a API local na porta 3000 ou um ambiente descartável acessível pelo celular. Não faça isto numa sociedade real.

## Preparar

Na raiz, dentro de `devbox shell`:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/ReportsPage.test.tsx
pnpm --filter @partneroj/web dev
```

## Conferir

1. Antes de qualquer lançamento, abra **Relatórios ▸**. Cada lista avisa que não há nada.
2. Registre dois gastos em categorias diferentes, um sem categoria, uma receita e um aporte em bens, com pelo menos duas competências.
3. Nos relatórios, confira o total de cada categoria, o total geral e o aporte em bens fora dele.
4. No fluxo mensal, o mês mais recente vem primeiro e valores zerados não aparecem.
5. Desfaça um gasto. O total da categoria e o do mês diminuem; uma linha que zera desaparece.
6. Como leitor, o link aparece e os valores são os mesmos.
7. Desligue a internet, abra a tela e, com a internet de volta, toque em **Tentar de novo**.
