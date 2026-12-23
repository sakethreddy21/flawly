import type { Run } from "@flawly/core";
import { expect, test } from "vitest";
import { recordedApi, type Recording } from "../src/lib/recorded-api.ts";

const recording: Recording = { origin: "http://shop", name: "Shop", picture: "1.jpg", costLimit: 5, mapEvents: [], flows: [], checks: {} };
const run = { id: "real-1", createdAt: "2026-01-01T00:00:00Z", results: [{ flowId: "buy", device: "desktop", status: "blocked", stoppedBy: "app", summary: "" }], flows: [{ id: "buy", name: "Buy" }] } as unknown as Run;

test("a real run by Claude can be opened before the shop is explored, and stays apart from the scripted runs", async () => {
  const api = recordedApi({ ...recording, example: { run, previous: null, picture: "2.jpg" } });
  const { apps, example } = await api.overview();
  expect(example).toMatchObject({ runId: "real-1", picture: "2.jpg" });
  expect(apps[0]).toMatchObject({ mapped: false, lastRun: null });
  expect(await api.run("real-1")).toMatchObject({ state: "done", example: true, canWatch: false, run: { id: "real-1" } });
});

test("a recording without a real run shows none", async () => {
  expect(await recordedApi(recording).overview()).not.toHaveProperty("example");
});
