import { expect, test } from "@playwright/test";
import {
  clickEl,
  createSoftwareProject,
  createSpace,
  fillField,
  loginAsAdmin,
  submitForm,
} from "./helpers";

test("space agent runtime + Space People lane/agent + project git", async ({ page }) => {
  await loginAsAdmin(page);
  const space = `AgentRt ${Date.now()}`;
  await createSpace(page, space);

  await clickEl(page.locator(".sidebar").getByRole("link", { name: "Space settings" }));
  await expect(page.getByRole("heading", { name: "Details" })).toBeVisible();
  await fillField(
    page.locator('label:has-text("Org wiki URL") input'),
    "https://github.com/example/wiki.git",
  );
  await submitForm(page.locator("form.settings-form"));
  await expect(page.getByText("Saved")).toBeVisible();

  await clickEl(page.getByRole("link", { name: "Agent runtime" }));
  await expect(page.getByRole("heading", { name: "Agent runtime" })).toBeVisible();

  await fillField(page.locator('label:has-text("pool_size") input'), "3");
  await clickEl(page.getByRole("button", { name: "Add" }));
  await expect(page.locator(".schedule-detail")).toBeVisible();
  await fillField(page.locator(".schedule-detail").locator('label:has-text("id") input'), "e2e-check");
  await fillField(
    page.locator(".schedule-detail").locator('label:has-text("cron") input'),
    "5 * * * *",
  );
  const pmAgent = page.locator(".schedule-detail .schedule-check-option").filter({
    hasText: "pm",
  });
  if ((await pmAgent.count()) > 0) {
    await pmAgent.locator('input[type="checkbox"]').check();
  }
  await fillField(
    page.locator(".schedule-detail").locator('label:has-text("prompt") textarea'),
    "e2e schedule prompt",
  );
  await submitForm(page.locator("form.settings-form"));
  await expect(page.getByText("Saved")).toBeVisible();

  const clients = await page.request.get("/api/clients");
  expect(clients.ok()).toBeTruthy();
  const list = ((await clients.json()) as { clients: Array<{ id: string; name: string }> })
    .clients;
  const clientId = list.find((c) => c.name === space)?.id;
  expect(clientId).toBeTruthy();

  const settings = await page.request.get(`/api/clients/${clientId}/agent-settings`);
  expect(settings.ok()).toBeTruthy();
  const body = (await settings.json()) as {
    runtime: {
      pool_size?: number;
      org_wiki?: { git_repo_url?: string; repo_id?: string };
    };
    schedules: Array<{ id: string; cron: string; agents?: string[] }>;
  };
  expect(body.runtime.pool_size).toBe(3);
  expect(body.runtime.org_wiki?.git_repo_url).toBe("https://github.com/example/wiki.git");
  expect(body.runtime.org_wiki?.repo_id).toBe("org-wiki");
  expect(body.schedules.some((s) => s.id === "e2e-check" && s.cron === "5 * * * *")).toBeTruthy();

  await page.goto(`/clients/${clientId}/settings/people`);
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByText("Lane", { exact: true })).toBeVisible();
  await expect(page.getByText("Agent", { exact: true })).toBeVisible();

  await page.goto(`/clients/${clientId}`);
  await createSoftwareProject(page, "RtProj", { tickets: false });

  const projUrl = page.url();
  const projectId = /\/projects\/([^/?#]+)/.exec(projUrl)?.[1];
  expect(projectId).toBeTruthy();

  await page.goto(`/projects/${projectId}/settings/details`);
  await expect(page.getByText("Git repo URL")).toBeVisible();
  await fillField(
    page.locator('label:has-text("Git repo URL") input'),
    "https://github.com/example/rt.git",
  );
  await fillField(page.locator('label:has-text("Repo id") input'), "rt");
  await submitForm(page.locator("form.settings-form"));
  await expect(page.getByText("Saved")).toBeVisible();

  const proj = await page.request.get(`/api/projects/${projectId}`);
  expect(proj.ok()).toBeTruthy();
  const project = ((await proj.json()) as { project: { git_repo_url: string; repo_id: string } })
    .project;
  expect(project.git_repo_url).toBe("https://github.com/example/rt.git");
  expect(project.repo_id).toBe("rt");

  await page.goto(`/projects/${projectId}/settings/people`);
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
  await expect(page.getByText(/Lane and Agent type are set in Space/i)).toBeVisible();
});
