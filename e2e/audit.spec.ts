// The original audit at /, and how both routes behave as a static production build.
import { expect, test, type Page } from "@playwright/test";

const DEV = "http://127.0.0.1:4318";
const CLAIMS = Array.from({ length: 9 }, (_, i) => `cl_000${i + 1}`);
const NOTE = "Precomputed results, not a live run";

/** Collects console errors, failed responses and calls to the dev-only API. */
function watch(page: Page) {
  const seen = { errors: [] as string[], failed: [] as string[], api: [] as string[] };
  page.on("console", (m) => m.type() === "error" && seen.errors.push(m.text()));
  page.on("pageerror", (e) => seen.errors.push(e.message));
  page.on("response", (r) => r.status() >= 400 && seen.failed.push(`${r.status()} ${r.url()}`));
  page.on("request", (r) => r.url().includes("/api/") && seen.api.push(r.url()));
  return seen;
}
const clean = { errors: [], failed: [], api: [] };

const ribbon = (page: Page) => page.locator(".ribbon");
const workspace = (page: Page) => page.locator(".workspace");

test("opens directly from the static build, without the dev API", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/");
  await expect(ribbon(page)).toContainText("9 claims");
  await expect(page.getByText(NOTE)).toBeVisible();
  await expect(page.getByRole("button", { name: /re-run|running|try again/i })).toHaveCount(0);
  await page.getByText("Run details").click();
  await expect(page.locator(".run-pop")).toContainText("Computed at build");
  await expect(page.locator(".run-pop")).toContainText("matched");
  await expect(page.locator(".run-pop")).not.toContainText("Finished");
  await page.evaluate(() => document.fonts.ready);
  expect(seen).toEqual(clean);
});

test("shows the same verdicts, evidence and explanations as the live audit", async ({ page, context }) => {
  const live = await context.newPage();
  await page.goto("/");
  await live.goto(DEV);
  await expect(live.getByRole("button", { name: "Re-run audit" })).toBeVisible();
  expect(await ribbon(page).innerText()).toBe(await ribbon(live).innerText());
  for (const id of CLAIMS) {
    await page.goto(`/?claim=${id}`);
    await live.goto(`${DEV}/?claim=${id}`);
    await expect(workspace(page)).toContainText(id);
    await expect(workspace(live)).toContainText(id);
    expect(await workspace(page).innerText(), id).toBe(await workspace(live).innerText());
  }
});

test("keeps the selected claim across a direct link and a refresh", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/?claim=cl_0003");
  await expect(workspace(page)).toContainText("cl_0003");
  await page.reload();
  await expect(workspace(page)).toContainText("cl_0003");
  await page.keyboard.press("j");
  await expect(page).not.toHaveURL(/cl_0003/);
  const moved = new URL(page.url()).searchParams.get("claim")!;
  await page.reload();
  await expect(workspace(page)).toContainText(moved);
  expect(seen).toEqual(clean);
});

test("still filters by verdict", async ({ page }) => {
  await page.goto("/");
  await page.locator("button.rib", { hasText: "Contradicted" }).click();
  await expect(workspace(page)).toContainText("Contradicted only");
});

test("says so when the results file cannot be used, and recovers on retry", async ({ page }) => {
  const broken = [
    { status: 404, body: "Not found" },
    { status: 200, contentType: "text/html", body: "<!doctype html><title>x</title>" },
    { status: 200, contentType: "application/json", body: "{}" },
  ];
  for (const response of broken) {
    await page.route("**/audit-snapshot.json", (route) => route.fulfill(response));
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Proof can’t load its audit results" })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/dev server|verification service|9 claims/);
    await page.unroute("**/audit-snapshot.json");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(ribbon(page)).toContainText("9 claims");
  }
});

test("shows the precomputed note on a narrow screen without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.getByText(NOTE)).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

for (const width of [320, 360, 390]) {
  test(`keeps the name and the first verdict count uncovered at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/");
    await expect(ribbon(page)).toContainText("9 claims");
    // The element on top at each one's centre must be that element itself.
    for (const selector of [".brand h1", ".rib-n"]) {
      const onTop = await page.locator(selector).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.width > 0 && el.contains(top);
      });
      expect(onTop, selector).toBe(true);
    }
  });
}

const NO_MODEL = "Hand-written judgement or fallback rule (no model)";
const LIMIT_TITLES = ["Negation.", "Numbers.", "Citations.", "Judgements written by hand.", "Who said or did what."];

for (const width of [320, 360, 390, 1280]) {
  test(`shows the fiction, preparation and limitation notices on load at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.getByText("Everything here is invented: the report, the people, the programs and the sources.")).toBeInViewport();
    await expect(page.getByText("were prepared in advance")).toBeInViewport();
    await expect(page.getByRole("heading", { name: "What this audit cannot do" })).toBeInViewport();
    for (const title of LIMIT_TITLES) await expect(page.locator(".limits").getByText(title)).toBeVisible();
  });

  test(`shows the warning beside the cl_0006 verdict at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/?claim=cl_0006");
    const warning = page.locator(".claim-warning");
    await expect(warning).toContainText("comes only from two names differing");
    await expect(warning).toContainText("a different program");
    await expect(warning).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".verdict-line")).toContainText("Contradicted");
  });
}

test("warns about no other claim, and never credits a model", async ({ page }) => {
  for (const id of CLAIMS) {
    await page.goto(`/?claim=${id}`);
    await expect(workspace(page)).toContainText(id);
    await expect(page.locator(".claim-warning"), id).toHaveCount(id === "cl_0006" ? 1 : 0);
    await expect(workspace(page), id).not.toContainText(/model (entailment |partial-entailment )?judge?ment/i);
    const labelled = ["cl_0001", "cl_0002", "cl_0003", "cl_0005", "cl_0008", "cl_0009"].includes(id);
    expect((await page.locator(".basis", { hasText: NO_MODEL }).count()) > 0, id).toBe(labelled);
  }
});

test("the dev server still runs the audit live", async ({ page }) => {
  await page.goto(DEV);
  await expect(page.getByText(NOTE)).toHaveCount(0);
  const rerun = page.waitForResponse((r) => r.url().endsWith("/api/fixture") && r.ok());
  await page.getByRole("button", { name: "Re-run audit" }).click();
  await rerun;
});

test("serves /explore/ directly, without its trailing slash, and on refresh", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/explore");
  await expect(page).toHaveURL(/\/explore\/$/);
  for (let visit = 0; visit < 2; visit++) {
    await expect(page.getByRole("heading", { name: "Does the evidence actually support the claim?" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.reload();
  }
  expect(seen).toEqual(clean);
});

test("has no fallback that would hide a wrong address", async ({ request }) => {
  expect((await request.get("/nowhere")).status()).toBe(404);
  expect((await request.get("/api/fixture")).status()).toBe(404);
});
