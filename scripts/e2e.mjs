/**
 * npm run test:e2e
 * Drives the production build in headless Chromium: every scenario must reach its
 * expected end state in the UI. Start the app first: npm run build && npm start
 */
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://localhost:3102";
const failures = [];
const check = (ok, name) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failures.push(name);
};

const SCENARIOS = [
  { label: "Happy path", expected: "approved", graph: ["ok · 1 call"] },
  { label: "One agent fails, then recovers", expected: "approved", graph: ["ok · 2 calls"] },
  { label: "Fails every time, fallback approved", expected: "approved", graph: ["fallback · 4 calls"], shot: true },
  { label: "Even the backup fails, judge says no", expected: "rejected", graph: ["stub · 4 calls"] },
  { label: "Judge asks for a revision", expected: "approved", graph: ["approve · 20/20"] },
  { label: "Revision still weak, judge rejects", expected: "rejected", graph: ["reject · 15/20"] },
];

const browser = await chromium.launch();
const errors = [];
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(base);
await page.getByText("Demo mode: the teamwork").waitFor();
const state = page.getByTestId("run-state");
check((await page.locator("svg[role=img] rect").count()) >= 16, "graph is drawn from the server topology");

for (const scenario of SCENARIOS) {
  await page.getByText(scenario.label, { exact: true }).click();
  await page.getByRole("button", { name: "Run the team" }).click();
  await page.waitForFunction(() => document.querySelector("[data-testid=run-state]")?.getAttribute("data-state") === "running");
  // The graph must change while the run is in flight, not only at the end.
  const sawParallel = await page
    .waitForFunction(() => (document.querySelector("svg[role=img]")?.getAttribute("aria-label") ?? "").match(/research (running|retrying).*risk (running|retrying).*cost (running|retrying)/) !== null, null, { timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  check(sawParallel, `${scenario.label}: three workers shown running at once`);
  if (scenario.shot) {
    await page.waitForFunction(() => document.querySelector("svg[role=img]")?.textContent?.includes("fallback call"), null, { timeout: 15000 }).catch(() => {});
  }
  await page.waitForFunction(() => ["approved", "rejected", "error"].includes(document.querySelector("[data-testid=run-state]")?.getAttribute("data-state") ?? ""), null, { timeout: 30000 });
  check((await state.getAttribute("data-state")) === scenario.expected, `${scenario.label}: ends ${scenario.expected}`);
  const svg = (await page.locator("svg[role=img]").textContent()) ?? "";
  for (const text of scenario.graph) check(svg.includes(text), `${scenario.label}: graph shows "${text}"`);
  check(await page.getByRole("article", { name: "Outcome" }).isVisible(), `${scenario.label}: outcome card shown`);
  if (scenario.shot) {
    await page.evaluate(() => window.scrollTo(0, 150));
    await page.screenshot({ path: "docs/screenshot.png" });
    await page.screenshot({ path: "docs/verify-full.png", fullPage: true });
  }
}

// Choosing a different worker and failure type goes through the same paths.
await page.getByText("One agent fails, then recovers", { exact: true }).click();
await page.getByLabel("Which agent fails").selectOption("cost");
await page.getByLabel("How it fails").selectOption("timeout");
await page.getByRole("button", { name: "Run the team" }).click();
await page.waitForFunction(() => document.querySelector("[data-testid=run-state]")?.getAttribute("data-state") === "approved", null, { timeout: 30000 });
check(await page.getByRole("article", { name: "Cost worker" }).getByText("timeout").first().isVisible(), "timeout on the cost worker is recorded on its card");
await page.close();

const phone = await browser.newPage({ viewport: { width: 380, height: 800 } });
phone.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await phone.goto(base);
await phone.getByText("Demo mode: the teamwork").waitFor();
await phone.getByText("Even the backup fails, judge says no", { exact: true }).click();
await phone.getByRole("button", { name: "Run the team" }).click();
await phone.waitForFunction(() => document.querySelector("[data-testid=run-state]")?.getAttribute("data-state") === "rejected", null, { timeout: 30000 });
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(overflow <= 0, `no page overflow at 380px (overflow ${overflow}px)`);
await phone.screenshot({ path: "docs/verify-phone.png", fullPage: true });
await phone.close();

check(errors.length === 0, `no console errors${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall browser checks passed");
