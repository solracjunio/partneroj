# Teste manual — receita e aporte em bens

Use uma sociedade fictícia, com a API no ar, um projeto atual, um sócio que possa lançar, um leitor com peso, uma conta ativa e outra arquivada. Anote o saldo inicial da conta ativa antes dos lançamentos.

## Preparar

Na raiz do repositório, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/MovementPage.test.tsx src/HomePage.test.tsx
pnpm --filter @partneroj/web dev
```

O build e os testes devem passar. O Vite serve o app com proxy para a API local na porta 3000. Em um ambiente descartável já publicado, use o endereço dele em vez do Vite. Abra no celular ou use uma janela estreita no navegador.

## Conferir

1. Como sócio, abra **Outros lançamentos**. Devem aparecer **Aporte em dinheiro**, **Retirada**, **Receita** e **Aporte em bens**. **Fiz um gasto** ainda deve abrir diretamente o formulário com comprovante.
2. Registre uma **Receita** de R$ 12,50 **em uma conta da sociedade**. Confira o nome do projeto, a data local inicial e que a conta arquivada não aparece. Ao salvar, o detalhe deve mostrar a conta de destino e o feed deve chamar o lançamento de receita. Em **Saldos**, a conta ativa deve aumentar R$ 12,50.
3. Registre outra **Receita**, agora **no bolso de um sócio**, de R$ 5,00 para o leitor com peso. Alterne primeiro de conta para bolso e confira que só a escolha de sócio fica visível. O detalhe deve mostrar o sócio como destino e distinguir quem registrou; o saldo da conta não deve mudar.
4. Registre um **Aporte em bens** de R$ 20,00. A tela deve pedir o valor atribuído ao bem e quem aportou, avisar que nenhum dinheiro entra em conta e não exibir seletor de conta. Após salvar, confira o tipo, o sócio e o valor no detalhe e no feed. Em **Saldos**, a conta deve continuar com o valor apurado no passo 2.
5. Como leitor, abra diretamente `/lancamentos/receita` e `/lancamentos/aporte-em-bens`. O app deve informar que seu acesso não permite lançar e não exibir os formulários.
