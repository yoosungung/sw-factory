import { expect, type Locator, type Page } from "@playwright/test";

export function uniqueEmail(prefix = "e2e") {
  return `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/** Chromium headless on some macOS builds hangs on Playwright fill/click; use DOM events. */
export async function fillField(locator: Locator, value: string) {
  await locator.waitFor({ state: "attached" });
  await locator.evaluate((el, v) => {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    desc?.set?.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

export async function clickEl(locator: Locator) {
  await locator.waitFor({ state: "attached" });
  await locator.evaluate((el) => (el as HTMLElement).click());
}

export async function submitForm(form: Locator) {
  await form.waitFor({ state: "attached" });
  await form.evaluate((el) => (el as HTMLFormElement).requestSubmit());
}

export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "admin@localhost";
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "adminadmin";

/** Ensure @example.com can register (Space email-domains). Uses admin session then logs out. */
export async function ensureExampleDomainAllowed(page: Page) {
  const login = await page.request.post("/api/auth/login", {
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(login.ok()).toBeTruthy();

  const clientsRes = await page.request.get("/api/clients");
  expect(clientsRes.ok()).toBeTruthy();
  const clients = ((await clientsRes.json()) as { clients: Array<{ id: string; role: string }> })
    .clients;
  let clientId = clients.find((c) => c.role === "owner")?.id;
  if (!clientId) {
    const created = await page.request.post("/api/clients", {
      data: { name: `E2E Domain ${Date.now()}` },
    });
    expect(created.ok()).toBeTruthy();
    clientId = ((await created.json()) as { client: { id: string } }).client.id;
  }

  const domainsRes = await page.request.get(`/api/clients/${clientId}/email-domains`);
  expect(domainsRes.ok()).toBeTruthy();
  const domains = ((await domainsRes.json()) as { domains: string[] }).domains;
  if (!domains.includes("example.com")) {
    const put = await page.request.put(`/api/clients/${clientId}/email-domains`, {
      data: { domains: [...domains, "example.com"] },
    });
    expect(put.ok()).toBeTruthy();
  }

  await page.request.post("/api/auth/logout");
}

export async function register(
  page: Page,
  opts: { name?: string; email?: string; password?: string } = {},
) {
  const name = opts.name ?? "E2E User";
  const email = opts.email ?? uniqueEmail();
  const password = opts.password ?? "password123";

  await ensureExampleDomainAllowed(page);

  const reg = await page.request.post("/api/auth/register", {
    data: { email, password, name },
  });
  expect(reg.ok()).toBeTruthy();
  const body = (await reg.json()) as {
    pending_verification?: boolean;
    verification_token?: string;
    user: { id: string };
  };
  expect(body.pending_verification).toBe(true);
  expect(body.verification_token, "set EXPOSE_VERIFY_TOKEN=1 in .dev.vars for e2e").toBeTruthy();

  const verified = await page.request.post("/api/auth/verify", {
    data: { token: body.verification_token },
  });
  expect(verified.ok()).toBeTruthy();

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Your work" })).toBeVisible();
  return { name, email, password };
}

export async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await expect(page.locator("h1")).toContainText(/Log in/i);
  await fillField(page.getByLabel("Email"), email);
  await fillField(page.getByLabel("Password"), password);
  await submitForm(page.locator("form.auth-card"));
  await expect(page.getByRole("heading", { name: "Your work" })).toBeVisible();
}

export async function loginAsAdmin(page: Page) {
  await page.request.get("/api/health");
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
}

export async function logout(page: Page) {
  await clickEl(page.locator(".avatar-inline"));
  await clickEl(page.getByRole("button", { name: "Log out" }));
  await expect(page).toHaveURL(/\/login/);
}

export async function createSpace(page: Page, name: string) {
  await page.goto("/projects");
  await clickEl(page.getByRole("button", { name: "Create space" }).first());
  const dialog = page.locator(".create-dialog").filter({ hasText: "Create space" });
  await fillField(dialog.getByLabel(/Name/), name);
  await submitForm(dialog);
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

export async function openTickets(page: Page) {
  await clickEl(page.locator(".sidebar").getByRole("link", { name: "Tickets" }));
  await expect(page.getByRole("heading", { name: "Board" })).toBeVisible();
}

export async function createSoftwareProject(
  page: Page,
  name: string,
  opts: { tickets?: boolean; description?: string } = {},
) {
  await clickEl(page.getByRole("button", { name: "Create project" }));
  const dialog = page.locator(".create-dialog").filter({ hasText: "Create project" });
  await fillField(dialog.getByLabel(/^Name/), name);
  if (opts.description !== undefined) {
    await fillField(dialog.getByLabel(/^Description/), opts.description);
  }
  await submitForm(dialog);
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  if (opts.tickets !== false) await openTickets(page);
}

export async function selectOption(locator: Locator, value: string) {
  await locator.waitFor({ state: "attached" });
  await locator.evaluate((el, v) => {
    const select = el as HTMLSelectElement;
    select.value = v;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

export async function createIssue(
  page: Page,
  title: string,
  opts: { description?: string; type?: "task" | "milestone" } = {},
) {
  await clickEl(page.locator(".top-nav .btn-create"));
  const dialog = page.locator("form.create-dialog");
  if (opts.type === "milestone") {
    await selectOption(dialog.getByLabel(/Work type/), "milestone");
  }
  await fillField(dialog.getByPlaceholder("What needs to be done?"), title);
  if (opts.description !== undefined) {
    await fillField(dialog.getByLabel(/^Description/), opts.description);
  }
  await submitForm(dialog);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(title).first()).toBeVisible();
}
