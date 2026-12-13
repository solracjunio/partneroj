# Teste manual — aporte em dinheiro e retirada

Use uma sociedade fictícia, nunca a real. Deixe a API do ambiente descartável no ar, com um projeto atual, um sócio que possa lançar, um leitor com peso nesse projeto, uma conta ativa zerada, uma conta arquivada e uma categoria de gasto.

## Preparar

Na raiz do repositório, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/HomePage.test.tsx src/MovementPage.test.tsx src/ExpenseForm.test.tsx
pnpm --filter @partneroj/web dev
```

O build e os testes devem passar. O último comando serve o app com proxy para a API local na porta 3000. Se a API já estiver em um ambiente descartável com aplicativo próprio, use o endereço desse ambiente em vez do Vite. No navegador, use uma janela estreita ou a simulação de celular.

## Conferir

1. Como sócio, abra **Outros lançamentos**. Devem aparecer só **Aporte em dinheiro** e **Retirada**. Volte e confirme que **Fiz um gasto** ainda abre diretamente o formulário com comprovante.
2. Faça um **Aporte em dinheiro** de R$ 12,50, do leitor com peso para a conta zerada. Confira o nome do projeto, a data local inicial e a ausência da conta arquivada. Ao salvar, o detalhe deve distinguir o leitor que aportou de quem registrou. O feed deve nomear o aporte.
3. Faça uma **Retirada** de R$ 2,50, da mesma conta para o leitor. O detalhe e o feed devem identificá-la como retirada. Tente retirar mais que o saldo restante: a tela deve informar saldo insuficiente e manter as escolhas e o valor para ajuste.
4. Com o formulário preenchido, simule uma falha de rede: abra **Rede** nas ferramentas do navegador, ative **Offline** e toque em **Salvar**. A tela deve avisar que não conseguiu confirmar o envio e orientar a salvar **sem editar**. Volte a ficar online e faça isso. Para conferir também a perda de resposta *depois* da gravação, use um proxy de teste que encaminhe o primeiro POST à API, mas descarte sua resposta. O reenvio deve repetir corpo e `Idempotency-Key`, abrir o detalhe e deixar só um lançamento no feed. O modo **Offline** sozinho não simula uma gravação que já chegou à API.
5. Como leitor, confirme que **Outros lançamentos** não aparece no início. Abra `/lancamentos/novo`, `/lancamentos/aporte` e `/lancamentos/retirada` diretamente: as três telas devem bloquear o registro.
6. Como sócio, registre um gasto com comprovante. Confira a conclusão do envio e o acesso à foto no detalhe do gasto.
