import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

// Smoke: login, mandar mensagem no #general, achar pela busca (Ctrl+K) e abrir o sino.
const API = "http://localhost:4100/api";
const TENANT = "studio-1001";
const MARK = `smoke-${Date.now().toString(36)}`;

const email = process.env.SEED_ADMIN_EMAIL!;
const password = process.env.SEED_ADMIN_PASSWORD!;

async function signIn(page: Page) {
  // Espera o React assumir o formulário (antes disso o clique faria um submit comum).
  await page.goto("/login");
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return !!form && Object.keys(form).some((k) => k.startsWith("__react"));
  });
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(password); // não o botão "Mostrar senha"
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(new RegExp(`/${TENANT}$`));
}

async function apiHeaders(request: APIRequestContext) {
  const login = await request.post(`${API}/auth/login`, { data: { email, password } });
  const { accessToken } = (await login.json()) as { accessToken: string };
  return { authorization: `Bearer ${accessToken}`, "x-tenant": TENANT };
}

test("login, mensagem, busca e notificações", async ({ page, request }) => {
  await signIn(page);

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
  const headers = await apiHeaders(request);
  const found = await request.get(`${API}/search?q=${MARK}`, { headers });
  for (const m of ((await found.json()) as { messages: { id: string }[] }).messages) {
    await request.delete(`${API}/messages/${m.id}`, { headers });
  }
});

test("mensagem antiga abre carregada; adicionar pessoas, seções e aviso na DM", async ({ page, request }) => {
  const headers = await apiHeaders(request);
  const name = `smoke-${MARK}`;
  const channel = (await (await request.post(`${API}/channels`, { headers, data: { name, kind: "PRIVATE" } })).json()) as { id: string };
  try {
    // A antiga fica fora da primeira página (50 mensagens).
    const old = (await (
      await request.post(`${API}/channels/${channel.id}/messages`, { headers, data: { content: `Mensagem antiga ${MARK}` } })
    ).json()) as { id: string };
    for (let i = 0; i < 55; i++) {
      await request.post(`${API}/channels/${channel.id}/messages`, { headers, data: { content: `depois ${i}` } });
    }

    await signIn(page);
    await page.goto(`/${TENANT}/c/${name}?m=${old.id}`);
    await expect(page.getByText(`Mensagem antiga ${MARK}`)).toBeVisible();

    await page.getByRole("button", { name: /^Membros/ }).click();
    await page.getByRole("button", { name: "Adicionar pessoas" }).click();
    await expect(page.getByRole("dialog", { name: `Adicionar pessoas a #${name}` })).toBeVisible();
    await page.keyboard.press("Escape");

    await expect(page.getByRole("button", { name: "Nova seção" })).toBeVisible(); // seed: admin

    const dm = (await (await request.post(`${API}/dms`, { headers, data: { userIds: [await anotherUser(request, headers)] } })).json()) as {
      id: string;
    };
    await page.goto(`/${TENANT}/dm/${dm.id}`);
    await page.getByRole("button", { name: "Avisos desta conversa" }).click();
    await page.getByRole("menuitem", { name: "Notificações" }).hover();
    await expect(page.getByRole("menuitemradio", { name: "Nada (silenciada)" })).toBeVisible();
  } finally {
    await request.post(`${API}/channels/${channel.id}/archive`, { headers });
  }
});

async function anotherUser(request: APIRequestContext, headers: Record<string, string>) {
  const me = (await (await request.get(`${API}/auth/me`, { headers })).json()) as { user: { id: string } };
  const members = (await (await request.get(`${API}/team/members`, { headers })).json()) as { user: { id: string } }[];
  return members.find((m) => m.user.id !== me.user.id)!.user.id;
}
