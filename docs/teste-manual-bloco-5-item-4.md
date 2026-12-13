# Teste manual — transferência e reembolso

Use uma sociedade fictícia, nunca a real. Deixe a API no ar com um projeto atual, exatamente duas contas ativas (uma com R$ 20,00 e outra zerada), uma conta arquivada, um sócio que possa lançar e um leitor com peso no projeto.

## Preparar

Na raiz do repositório, dentro de `devbox shell`, execute na ordem:

```sh
pnpm --filter './packages/*' build
pnpm --filter @partneroj/web test --reporter=dot src/MovementPage.test.tsx src/HomePage.test.tsx
pnpm --filter @partneroj/web dev
```

O build e os testes devem passar. O Vite serve o app com proxy para a API local na porta 3000. Se já houver um ambiente descartável publicado, use o endereço dele. Abra no celular ou em uma janela estreita.

## Conferir

1. Abra **Outros lançamentos**. Devem aparecer os seis tipos, incluindo **Transferência** e **Reembolso**. **Fiz um gasto** continua levando direto ao formulário com comprovante.
2. Abra **Transferência**. A conta arquivada não aparece. Escolha uma origem e confirme que ela não pode ser também o destino. Depois de preencher ambas as contas, limpe os campos com **Escolha uma opção** para inverter os lados. Escolha a conta zerada como origem e a outra como destino; tente transferir R$ 5,00. O erro de saldo deve manter contas, valor, data e descrição.
3. Inverta novamente a origem e o destino, transferindo R$ 5,00 da conta que tinha R$ 20,00 para a zerada. O detalhe deve mostrar as duas contas no sentido correto, e o feed deve identificar **Transferência**. Em **Saldos**, confira R$ 15,00 na origem e R$ 5,00 no destino.
4. Abra **Reembolso**. A tela deve pedir qual conta pagou e qual sócio recebeu, sem pedir um gasto vinculado. Use a conta de R$ 5,00, o leitor com peso e um valor de R$ 6,00. O saldo insuficiente deve manter o formulário. Corrija apenas o valor para R$ 2,00 e salve. Confira a conta pagadora, o destinatário e o autor no detalhe, e que o saldo da conta ficou em R$ 3,00.
5. Como leitor, abra diretamente `/lancamentos/transferencia` e `/lancamentos/reembolso`. O app deve informar que o acesso não permite lançar e não exibir o formulário.
