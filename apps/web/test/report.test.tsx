import type { Run } from "@flawly/core";
import { build } from "esbuild";
import { chromium } from "playwright";
import { expect, test } from "vitest";

/** Opens the report in a real browser, because closing the step viewer once took the whole page down. */
test("the step viewer opens, moves and closes without breaking the report", { timeout: 40_000 }, async () => {
  const steps = [1, 2, 3].map((position) => ({
    position, action: "click", target: { role: "button", name: `Button ${position}`, nth: 0 }, value: null, reasoning: `Reason ${position}`, expectation: "", pageUrl: "http://shop/",
    outcome: position === 3 ? "failed" : "changed", message: "It is covered", problems: [], screenshotPath: `${position}.jpg`, box: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, source: "ai", createdAt: "",
  }));
  const diagnosis = { title: "The button is covered", explanation: "Nobody can press it.", severity: "high", evidence: ["It is covered"], fixPrompt: "Move it" };
  const run = {
    version: 1, id: "r", origin: "http://shop", mode: "all_flows", model: "m", claudeAccess: "plan", ai: "scripted", estimatedCostUsd: 0, actualCostUsd: 0, createdAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:09Z",
    flows: [{ id: "buy", name: "Buy", startUrl: "http://shop/", successCondition: "bought" }],
    results: [{ flowId: "buy", device: "desktop", status: "blocked", stoppedBy: "app", summary: "Covered" }],
    sessions: [{ id: "s", flowId: "buy", device: "desktop", attempt: 1, status: "blocked", stoppedBy: "app", summary: "Covered", diagnosis, steps, videoPath: null, createdAt: "", finishedAt: "" }],
    issues: [{ ...diagnosis, id: "i", flowId: "buy", devices: ["desktop"], flaky: false }],
  } as unknown as Run;
  const { outputFiles } = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: "tsx",
      contents: `import { createRoot } from "react-dom/client"; import { Report } from "../src/ui/report.tsx"; import { ShellProvider } from "../src/ui/context.tsx";
        const shell = { api: { fileUrl: (_, path) => "data:," + path }, href: () => "#", go() {} };
        createRoot(document.getElementById("root")).render(<ShellProvider value={shell}><Report onWatch={() => {}} view={{ state: "done", appId: "a", appName: "Shop", run: ${JSON.stringify(run)}, previous: null, canWatch: false }} /></ShellProvider>);`,
    },
    bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: outputFiles[0]!.text });
    await page.getByRole("button", { name: /Open all steps/ }).click();
    const viewer = page.getByRole("dialog");
    expect(await viewer.getByText("Step 3 of 3").isVisible()).toBe(true);
    await viewer.getByRole("button", { name: "Back" }).click();
    expect(await viewer.getByText("Step 2 of 3").isVisible()).toBe(true);
    await page.keyboard.press("ArrowLeft");
    expect(await viewer.getByText("Step 1 of 3").isVisible()).toBe(true);
    await viewer.getByRole("button", { name: "Close" }).click();
    expect(await viewer.count()).toBe(0);
    expect(await page.getByRole("heading", { name: "The button is covered" }).isVisible()).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
