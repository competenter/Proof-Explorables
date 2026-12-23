import { expect, test, type Page } from "@playwright/test";
import { allSelections, expected, expectedWeakNote, key } from "../tests/helpers/explore-expected.js";

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/explore/");
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

const box = (page: Page, id: string) => page.locator(`[data-card="${id}"] input`);
const outcome = (page: Page) => page.getByTestId("outcome");
const run = (page: Page) => page.getByRole("button", { name: "Test the evidence" }).click();
const disclosure = /PROOF’s engine cannot handle this combination itself/;
const extraStep = /This page added an extra step/;
const mossCaveat = /The limit still applies/;
const byNumber = "That verdict comes from the number check, not from a hand-written judgement.";
const byHand = "That verdict rests on judgements written by hand. The engine did not work them out from meaning.";

test("an empty table gives no verdict", async ({ page }) => {
  await expect(page.getByTestId("empty")).toContainText("No evidence selected");
  await expect(outcome(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Test the evidence" })).toHaveCount(0);
  await expect(page.locator(".ex-reading")).toHaveCount(0);
});

test("all 192 selections through the interface", async ({ page }) => {
  test.setTimeout(180_000);
  const clear = page.getByRole("button", { name: "Clear the table" });
  for (const ids of allSelections()) {
    const want = expected(ids);
    await clear.click();
    for (const id of ids) await box(page, id).check();
    if (ids.length === 0) {
      await expect(page.getByTestId("empty"), key(ids)).toBeVisible();
      await expect(outcome(page)).toHaveCount(0);
      continue;
    }
    await run(page);
    const result = outcome(page);
    await expect(result, key(ids)).toHaveAttribute("data-conclusion", want.conclusion);
    await expect(result, key(ids)).toHaveAttribute("data-engine", want.engine);
    await expect(result, key(ids)).toHaveAttribute("data-combined", String(want.disclosure));
    await expect(result.getByText(disclosure), key(ids)).toHaveCount(want.composed && want.engine === "unavailable" ? 1 : 0);
    await expect(result.getByText(extraStep), key(ids)).toHaveCount(want.composed ? 1 : 0);
    await expect(result.getByText(mossCaveat), key(ids)).toHaveCount(want.disclosure ? 1 : 0);
    await expect(result.getByText(byNumber), key(ids)).toHaveCount(want.engine === "CONTRADICTED" ? 1 : 0);
    await expect(result.getByText(byHand), key(ids)).toHaveCount(["CONTRADICTED", "unavailable"].includes(want.engine) ? 0 : 1);
    await expect(result.getByText("Faulty result:"), key(ids)).toHaveCount(want.fault ? 1 : 0);
    const note = expectedWeakNote(ids);
    const weak = result.locator(".ex-weak");
    await expect(weak, key(ids)).toHaveCount(note ? 1 : 0);
    if (note) await expect(weak, key(ids)).toHaveText(note);
    await expect(result.getByText("the sources disagree"), key(ids)).toHaveCount(want.disagreement ? 1 : 0);
  }
});

test("blames the co-op logbook, not the shop review, for the contradiction", async ({ page }) => {
  await box(page, "W").check();
  await box(page, "N").check();
  await run(page);
  const note = outcome(page).locator(".ex-weak");
  await expect(note).toContainText("It comes from “Co-op logbook”.");
  await expect(note).not.toContainText("“Contradicted” here is only as good as that review");
});

// The shop review covers both parts by itself, and the shop sign makes the engine return a verdict.
for (const { ids, engine, cannot, composed } of [
  { ids: ["X", "I"], engine: "unavailable", cannot: true, composed: true },
  { ids: ["X", "I", "F"], engine: "CONTRADICTED", cannot: false, composed: true },
  { ids: ["X", "I", "W"], engine: "SUPPORTED", cannot: false, composed: false },
  { ids: ["X", "I", "W", "F"], engine: "CONTRADICTED", cannot: false, composed: false },
]) {
  test(`says the engine cannot combine only when that is so: ${ids.join("+")}`, async ({ page }) => {
    for (const id of ids) await box(page, id).check();
    await run(page);
    const result = outcome(page);
    await expect(result).toHaveAttribute("data-conclusion", "SUPPORTED");
    await expect(result).toHaveAttribute("data-engine", engine);
    await expect(result.getByText(disclosure)).toHaveCount(cannot ? 1 : 0);
    await expect(result.getByText(extraStep)).toHaveCount(composed ? 1 : 0);
    await expect(result.getByText(mossCaveat)).toContainText("too short to count as evidence");
    if (engine === "SUPPORTED") await expect(result).toContainText("PROOF’s engine on its own says: supported");
  });
}

test("a result is cleared as soon as the evidence changes", async ({ page }) => {
  await box(page, "S").check();
  await run(page);
  await expect(outcome(page)).toBeVisible();
  await box(page, "K").check();
  await expect(outcome(page)).toHaveCount(0);
});

test("predictions are compared with the page's conclusion, not the engine's", async ({ page }) => {
  await box(page, "K").check();
  await box(page, "F").check();
  await page.getByRole("radio", { name: "Not enough evidence" }).check();
  await run(page);
  await expect(outcome(page)).toContainText("Your prediction matches.");
  await expect(outcome(page)).toContainText("PROOF’s engine on its own says: contradicted");
  await outcome(page).getByText("Why is it wrong?").click();
  await expect(outcome(page)).toContainText("paint price");
});

test("guided experiments show the start, then the change", async ({ page }) => {
  await page.getByRole("button", { name: "Fill the gap" }).click();
  await expect(outcome(page)).toHaveAttribute("data-conclusion", "PARTIAL");
  await page.getByRole("button", { name: "add the inspection record" }).click();
  await run(page);
  await expect(outcome(page)).toHaveAttribute("data-conclusion", "SUPPORTED");
  await expect(outcome(page).getByText(disclosure)).toBeVisible();
  await expect(outcome(page)).toContainText("too short to count as evidence");
});

test("calls part-only support partially supported, never proven", async ({ page }) => {
  await box(page, "X").check();
  await expect(page.getByRole("radio", { name: "Partially supported" })).toBeVisible();
  await run(page);
  await expect(outcome(page).locator(".ex-verdict")).toHaveText("Partially supported");
  await expect(page.locator("main")).not.toContainText(/proven/i);
});

test("works with the keyboard", async ({ page }) => {
  await box(page, "N").focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Test the evidence" }).focus();
  await page.keyboard.press("Enter");
  await expect(outcome(page)).toHaveAttribute("data-conclusion", "CONTRADICTED");
});

test("states all five engine limitations", async ({ page }) => {
  for (const title of ["It can miss a plain negation", "Its number check is crude", "It ignores citations", "Most judgements here were written by hand", "It does not track who said what"]) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
});

test("fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const id of ["X", "I", "W", "F"]) await box(page, id).check();
  await run(page);
  await expect(outcome(page)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
