import { APIRequestContext, Page, expect, test } from "@playwright/test";

async function newSheet(request: APIRequestContext, name: string): Promise<string> {
  const res = await request.post("/api/sheets", { data: { name } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).id;
}

async function open(page: Page, id: string) {
  await page.goto(`/#/sheets/${id}`);
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page.getByText("Saved")).toBeVisible();
}

async function addColumn(page: Page, name: string, type = "text") {
  await page.getByLabel("column name").fill(name);
  await page.getByLabel("column type").selectOption(type);
  await page.getByRole("button", { name: "+ Column" }).click();
  await expect(page.getByRole("columnheader", { name })).toBeVisible();
}

async function typeInto(page: Page, row: number, col: number, text: string) {
  const grid = page.getByRole("grid");
  await grid.focus();
  for (let i = 0; i < 20; i++) await grid.press("ArrowUp");
  for (let i = 0; i < 10; i++) await grid.press("ArrowLeft");
  for (let i = 0; i < row; i++) await grid.press("ArrowDown");
  for (let i = 0; i < col; i++) await grid.press("ArrowRight");
  await grid.press("Enter");
  await page.getByLabel("cell editor").fill(text);
  await page.getByLabel("cell editor").press("Enter");
}

const cell = (page: Page, text: string) => page.getByRole("gridcell", { name: text, exact: true });

test("formulas recalculate when their inputs change", async ({ page, request }) => {
  await open(page, await newSheet(request, "Formulas"));
  await addColumn(page, "Amount", "number");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "+ Row" }).click();
  await typeInto(page, 0, 0, "10");
  await typeInto(page, 1, 0, "32");
  await typeInto(page, 2, 0, "=SUM(A1:A2)*2");
  await expect(cell(page, "84")).toBeVisible();
  await typeInto(page, 0, 0, "18");
  await expect(cell(page, "100")).toBeVisible();
  await typeInto(page, 1, 0, "=A3");
  await expect(page.getByRole("gridcell", { name: "#CIRC!" }).first()).toBeVisible();
});

test("two editors see each other's changes live", async ({ browser, request }) => {
  const id = await newSheet(request, "Shared");
  const alice = await (await browser.newContext()).newPage();
  const bob = await (await browser.newContext()).newPage();
  await open(alice, id);
  await addColumn(alice, "Task");
  await alice.getByRole("button", { name: "+ Row" }).click();
  await alice.getByRole("button", { name: "+ Row" }).click();
  await open(bob, id);
  await expect(bob.getByRole("columnheader", { name: "Task" })).toBeVisible();

  await typeInto(alice, 0, 0, "Write spec");
  await typeInto(bob, 1, 0, "Review PR");
  await expect(bob.getByText("Write spec")).toBeVisible();
  await expect(alice.getByText("Review PR")).toBeVisible();

  // both write the same cell; everyone converges on one value
  await typeInto(alice, 0, 0, "from alice");
  await typeInto(bob, 0, 0, "from bob");
  await expect(alice.getByText("Saved")).toBeVisible();
  await expect(bob.getByText("Saved")).toBeVisible();
  const first = (page: Page) => page.getByRole("gridcell").first().textContent();
  await expect.poll(async () => (await first(alice)) === (await first(bob))).toBe(true);
  expect(["from alice", "from bob"]).toContain(await first(alice));
});

test("edits survive a reload and undo restores the previous value", async ({ page, request }) => {
  const id = await newSheet(request, "Persist");
  await open(page, id);
  await addColumn(page, "Note");
  await page.getByRole("button", { name: "+ Row" }).click();
  await typeInto(page, 0, 0, "first");
  await typeInto(page, 0, 0, "second");
  await page.getByRole("button", { name: "undo" }).click();
  await expect(cell(page, "first")).toBeVisible();
  await expect(page.getByText("Saved")).toBeVisible();
  await page.reload();
  await expect(cell(page, "first")).toBeVisible();
});

test("indented rows stay under their parent when sorting and filtering", async ({ page, request }) => {
  await open(page, await newSheet(request, "Hierarchy"));
  await addColumn(page, "Name");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "+ Row" }).click();
  await typeInto(page, 0, 0, "Phase 1");
  await typeInto(page, 1, 0, "zeta task");
  await typeInto(page, 2, 0, "alpha task");
  // the selection is on "alpha task" after the last edit
  const grid = page.getByRole("grid");
  await grid.press("ArrowUp");
  await grid.press("Tab"); // "zeta task" becomes a child of "Phase 1"
  await grid.press("ArrowDown");
  await grid.press("Tab"); // so does "alpha task"
  await expect(page.getByRole("button", { name: "collapse" })).toBeVisible();

  await page.getByRole("columnheader", { name: "Name" }).click();
  await expect(page.getByRole("gridcell")).toHaveCount(3);
  await expect(page.getByRole("gridcell")).toContainText(["Phase 1", "alpha task", "zeta task"]);

  await page.getByLabel("filter column").selectOption({ label: "Name" });
  await page.getByLabel("filter value").fill("zeta");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(cell(page, "alpha task")).toHaveCount(0);
  await expect(page.getByText("Phase 1")).toBeVisible();
});
