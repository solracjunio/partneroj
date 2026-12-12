# Teste manual — novos lançamentos do Bloco 4

Use uma sociedade descartável com um projeto sem lançamentos, dois sócios com peso e duas contas ativas, **Banco** e **Caixa**. Entre como sócio ou administrador no ambiente de teste. O item não tem telas próprias: o roteiro usa a API na sessão do navegador.

1. Abra o console do navegador na origem do app. Substitua os quatro IDs no trecho abaixo por IDs de teste. O projeto vem de `GET /api/projects/current`, as contas de `GET /api/accounts` e os sócios com peso de `GET /api/projects/current/balances`.

   ```js
   const projectId = "UUID do projeto";
   const bank = "UUID do Banco";
   const cash = "UUID do Caixa";
   const memberId = "UUID do outro sócio";
   const key = crypto.randomUUID();
   const send = async (path, body, idempotencyKey) => {
     const headers = { "Content-Type": "application/json" };
     if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
     const response = await fetch(`/api/entries/${path}`, {
       method: "POST",
       headers,
       body: JSON.stringify(body),
     });
     return { status: response.status, body: await response.json() };
   };
   const record = (path, amountCents, sides, idempotencyKey) =>
     send(path, { projectId, occurredOn: "2027-01-12", amountCents, ...sides }, idempotencyKey);
   ```

2. Execute os comandos abaixo um por vez, em ordem. Os quatro primeiros retornam `201` com um `id` cada (digite `transfer` para ver a terceira resposta). O quinto retorna `201` e **o mesmo ID da transferência**, sem debitar novamente. O sexto retorna `422` com `account-overdrawn`.

   ```js
   await record("incomes", "10000", { to: { accountId: bank } });
   await record("in-kind-contributions", "2000", { memberId });
   const transfer = await record("transfers", "4000", { fromAccountId: bank, toAccountId: cash }, key);
   await record("reimbursements", "1500", { accountId: cash, memberId });
   await record("transfers", "4000", { fromAccountId: bank, toAccountId: cash }, key);
   await record("reimbursements", "2501", { accountId: cash, memberId });
   ```

3. Rode `await (await fetch("/api/projects/current/balances")).json()`. Confira `resultCents: "8000"`, Banco com `"6000"`, Caixa com `"2500"` e o outro sócio com `contributedCents: "2000"` e `withdrawnCents: "1500"`.
4. Tente estornar a transferência. O resultado esperado é `422` com `account-overdrawn`: o Caixa já não tem os `"4000"` necessários para desfazer a entrada.

   ```js
   await send(`${transfer.body.id}/reverse`, { reason: "Teste" });
   ```
