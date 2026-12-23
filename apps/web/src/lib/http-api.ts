import type { Api } from "./api.ts";

async function ask<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, { method, cache: "no-store", ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new Error("The app is not answering. Check that it is still running in your terminal.");
  }
  const data = await response.json().catch(() => ({ error: `The app answered with ${response.status}.` }));
  if (!response.ok) throw new Error(data.error);
  return data;
}

const id = encodeURIComponent;

export const httpApi: Api = {
  recorded: false,
  overview: () => ask("overview"),
  app: (appId) => ask(`apps/${id(appId)}`),
  startMap: (input) => ask("maps", "POST", input),
  startRun: (input) => ask("runs", "POST", input),
  stop: (jobId) => ask(`jobs/${id(jobId)}/stop`, "POST", {}),
  run: (runId) => ask(`runs/${id(runId)}`),
  events: (runId) => ask(`runs/${id(runId)}/events`),
  updateFlow: (appId, flowId, change) => ask(`apps/${id(appId)}/flows/${id(flowId)}`, "PATCH", change),
  setBugs: (bugs) => ask("demo", "POST", { bugs }),
  resetDemo: () => ask("demo", "POST", { reset: true }),
  claude: () => ask("claude"),
  fileUrl: (runId, path) => `/api/runs/${id(runId)}/files/${path.split(/[\\/]/).map(id).join("/")}`,

  watch(jobId, on) {
    const source = new EventSource(`/api/jobs/${id(jobId)}/live`);
    let seen = 0;
    let fresh = 0;
    // After a lost connection the browser connects again and gets every event from the start.
    source.onopen = () => (fresh = 0);
    source.onmessage = (message) => {
      if (++fresh <= seen) return;
      seen = fresh;
      on.event(JSON.parse(message.data));
    };
    source.addEventListener("end", (message) => {
      source.close();
      on.end(JSON.parse((message as MessageEvent).data).error);
    });
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) on.end("The connection to the app was lost, or this job is over.");
    };
    return () => source.close();
  },
};
