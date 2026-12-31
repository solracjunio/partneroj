import { expect, test } from "@playwright/test";

test("a visitor gets in, records an expense and votes", async ({ page }) => {
  await test.step("enter as a visitor", async () => {
    await page.goto("/");
    await page.getByRole("button", { name: "Entrar como visitante" }).click();
    await expect(page.getByRole("heading", { name: /^Olá, / })).toBeVisible();
    await expect(page.getByText("Casa Exemplo")).toBeVisible();
  });

  await test.step("record an expense", async () => {
    await page.getByRole("button", { name: "Fiz um gasto" }).click();
    await page.getByLabel("Valor (R$)").fill("123,45");
    await page.getByRole("button", { name: "Material" }).click();
    await page.getByLabel(/^Descrição/).fill("Areia do teste E2E");
    await page.getByRole("button", { name: "Salvar" }).click();
    await expect(
      page.getByRole("heading", { name: "Gasto salvo." }),
    ).toBeVisible();

    // Read back from the server, on a page loaded again.
    await page.goto("/atividades");
    await expect(page.getByText('"Areia do teste E2E"')).toBeVisible();
  });

  await test.step("vote in the open ballot", async () => {
    await page.goto("/votacoes");
    const waiting = page
      .getByRole("listitem")
      .filter({ hasText: "Falta o seu voto" });
    await waiting.getByRole("link").click();
    await page.getByRole("button", { name: "Concordo", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar: Concordo" }).click();
    // The other two had voted yes: this vote closes the ballot.
    await expect(page.getByText("Aprovada", { exact: true })).toBeVisible();
  });
});
