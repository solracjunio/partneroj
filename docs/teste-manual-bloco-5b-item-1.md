# Teste manual — contas e categorias

Use uma sociedade fictícia, com um administrador e um sócio, e um projeto aberto. Use a API local na porta 3000 ou um ambiente descartável acessível pelo celular. Não faça isto numa sociedade real.

## Preparar

Na raiz, dentro de `devbox shell`:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/ChoicesPage.test.tsx
pnpm --filter @partneroj/web dev
```

## Conferir

1. Como administrador, toque em **Contas e categorias ▸** na tela inicial.
2. Crie a conta **Teste** e a categoria **Teste**. Registre um aporte na conta e um gasto pago por ela com essa categoria.
3. Tente arquivar a conta. O app pede confirmação e, com saldo, recusa com o motivo.
4. Zere o saldo com uma retirada e arquive. Ela passa para **Arquivadas** e some dos botões de lançamento.
5. Tente criar outra conta **Teste**. A mensagem lembra que o nome pode estar arquivado. Restaure a conta.
6. Renomeie a categoria, arquive e restaure. Tente salvar um nome vazio e um com mais de 60 caracteres.
7. Desligue a internet e tente criar um item: o nome digitado continua no campo.
8. Como sócio, o link não aparece; abrindo `/contas-e-categorias` direto, só o aviso.
