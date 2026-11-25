import { expect, test } from "@playwright/test";

// Smoke: login, mandar mensagem no #general, achar pela busca (Ctrl+K) e abrir o sino.
const API = "http://localhost:4100/api";
const TENANT = "studio-1001";
const MARK = `smoke-${Date.now().toString(36)}`;

test("login, mensagem, busca e notificações", async ({ page, request }) => {
  const email = process.env.SEED_ADMIN_EMAIL!;
  const password = process.env.SEED_ADMIN_PASSWORD!;

  // Espera o React assumir o formulário (antes disso o clique faria um submit comum).
  await page.goto("/login");
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return !!form && Object.keys(form).some((k) => k.startsWith("__react"));
  });
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(new RegExp(`/${TENANT}$`));

  await page.getByRole("link", { name: "general" }).click();
  await expect(page).toHaveURL(new RegExp(`/${TENANT}/c/general`));
  const composer = page.getByPlaceholder(/Mensagem para #general/);
  await composer.fill(`Smoke test do Playwright ${MARK}`);
  await composer.press("Enter");
  await expect(page.getByText(`Smoke test do Playwright ${MARK}`)).toBeVisible();

  await page.keyboard.press("Control+K");
  const search = page.getByPlaceholder(/Buscar mensagens/);
  await search.fill(MARK);
  const hit = page.getByRole("option").filter({ hasText: "Smoke test do Playwright" });
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(page).toHaveURL(/\?m=/);

  await page.getByRole("button", { name: /Notificações/ }).click();
  await expect(page.getByRole("button", { name: "Marcar todas como lidas" })).toBeVisible();

  // Limpa a mensagem pela API.
  const login = await request.post(`${API}/auth/login`, { data: { email, password } });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${accessToken}`, "x-tenant": TENANT };
  const found = await request.get(`${API}/search?q=${MARK}`, { headers });
  for (const m of ((await found.json()) as { messages: { id: string }[] }).messages) {
    await request.delete(`${API}/messages/${m.id}`, { headers });
  }
});
