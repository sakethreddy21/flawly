import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT } from "../config/product.ts";
import type { Issue, Result, Run, Session, Step } from "../schema/records.ts";
import { styles } from "./styles.ts";

/** Writes one HTML page next to the run's screenshots and videos. Returns its path. */
export function writeReport(run: Run, runDir: string): string {
  const path = join(runDir, "report.html");
  writeFileSync(path, renderReport(run));
  return path;
}

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const file = (path: string) => esc(path.split(/[\\/]/).map(encodeURIComponent).join("/"));
const LABEL: Record<Result["status"], string> = { pass: "Passed", flaky: "Flaky", blocked: "Blocked", error: "Error" };
const DEVICE = { desktop: "Desktop", mobile: "Mobile" } as const;

export function renderReport(run: Run): string {
  const devices = [...new Set(run.results.map((result) => result.device))];
  const flowName = (id: string) => run.flows.find((flow) => flow.id === id)?.name ?? id;
  const passed = run.results.filter((result) => result.status === "pass").length;
  const seconds = Math.round((Date.parse(run.finishedAt) - Date.parse(run.createdAt)) / 1000);

  const rows = run.flows.map((flow) => {
    const cells = devices.map((device) => {
      const result = run.results.find((r) => r.flowId === flow.id && r.device === device);
      return `<td>${result ? `<a href="#${esc(anchor(flow.id, device))}">${badge(result.status)}</a>` : ""}</td>`;
    });
    return `<tr><th scope="row">${esc(flow.name)}<small>${esc(flow.successCondition)}</small></th>${cells.join("")}</tr>`;
  });

  const details = run.results.map((result) => {
    const sessions = run.sessions.filter((s) => s.flowId === result.flowId && s.device === result.device);
    return `<section class="check" id="${esc(anchor(result.flowId, result.device))}">
<h3>${esc(flowName(result.flowId))} <span class="device">${DEVICE[result.device]}</span> ${badge(result.status)}</h3>
<p>${esc(result.summary)}</p>
${sessions.map((session, i) => renderSession(session, sessions.length, i === sessions.length - 1 && result.status !== "pass")).join("")}</section>`;
  });

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(`${passed} of ${run.results.length} checks passed`)} | ${PRODUCT.name}</title><style>${styles}</style></head><body>
<header><p class="brand">${PRODUCT.name}</p>
<h1>${passed} of ${run.results.length} checks passed</h1>
<p class="meta">${esc(run.origin)} · <time datetime="${run.createdAt}">${esc(run.createdAt.slice(0, 16).replace("T", " "))} UTC</time> · ${seconds} s · ${run.claudeAccess === "plan" ? `used your Claude plan (worth about $${run.actualCostUsd.toFixed(2)} at API prices)` : `AI cost $${run.actualCostUsd.toFixed(2)} (estimated $${run.estimatedCostUsd.toFixed(2)})`}</p></header>
<main>
${run.issues.length ? `<h2>Issues</h2>${run.issues.map((issue) => renderIssue(issue, flowName(issue.flowId))).join("")}` : ""}
<h2>Results</h2><div class="scroll"><table><thead><tr><th>Flow</th>${devices.map((d) => `<th>${DEVICE[d]}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>
<h2>What happened</h2>${details.join("")}
</main><script>
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  const text = button.nextElementSibling.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
  catch { getSelection().selectAllChildren(button.nextElementSibling); button.textContent = "Selected, now press copy"; }
});
document.querySelector("time").textContent = new Date(document.querySelector("time").dateTime).toLocaleString();
const openTarget = () => { const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1))); el?.querySelector("details:last-of-type")?.setAttribute("open", ""); };
addEventListener("hashchange", openTarget); openTarget();
</script></body></html>
`;
}

const anchor = (flowId: string, device: string) => `check-${flowId}-${device}`;
const badge = (status: Result["status"]) => `<span class="badge ${status}">${LABEL[status]}</span>`;

function renderIssue(issue: Issue, flow: string): string {
  return `<article class="issue ${issue.severity}"><p class="where">${issue.severity} · ${esc(flow)} · ${issue.devices.map((d) => DEVICE[d]).join(" and ")}${issue.flaky ? " · flaky" : ""}</p>
<h3>${esc(issue.title)}</h3><p>${esc(issue.explanation)}</p>
${issue.evidence.length ? `<h4>Evidence</h4><ul class="evidence">${issue.evidence.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}
<h4>Fix prompt</h4><div class="prompt"><button type="button" data-copy>Copy</button><pre>${esc(issue.fixPrompt)}</pre></div></article>`;
}

function renderSession(session: Session, total: number, open: boolean): string {
  const name = total > 1 ? `Attempt ${session.attempt}: ${LABEL[session.status]}` : "Steps and video";
  return `<details${open ? " open" : ""}><summary>${name} <span>${session.steps.length} steps</span></summary>
<div class="session ${session.device}">${session.videoPath ? `<video controls preload="metadata" src="${file(session.videoPath)}"></video>` : "<p>No video was recorded.</p>"}
<ol>${session.steps.map(renderStep).join("")}</ol></div></details>`;
}

const VERB = { click: "Click", fill: "Fill in", select: "Choose in", press: "Press a key in", scroll: "Scroll", goto: "Open", back: "Go back", wait: "Wait", look: "Look at the page" } as const;
const OUTCOME = { changed: "", no_change: "No visible change", failed: "Failed", refused: "Refused by safety rules" } as const;

function renderStep(step: Step): string {
  const target = step.target ? ` ${step.target.name ? `“${esc(step.target.name)}”` : esc(step.target.role)}` : "";
  const value = step.value ? ` <code>${esc(step.value)}</code>` : "";
  const outcome = OUTCOME[step.outcome];
  return `<li${step.problems.length || step.outcome === "failed" || step.outcome === "refused" ? ' class="trouble"' : ""}>
<div><p class="action">${VERB[step.action]}${target}${value}</p><p>${esc(step.reasoning)}</p>
${step.expectation && step.outcome !== "changed" ? `<p>Expected: ${esc(step.expectation)}</p>` : ""}
${outcome ? `<p class="outcome">${outcome}${step.outcome === "no_change" ? "" : `: ${esc(step.message)}`}</p>` : ""}
${step.problems.map((problem) => `<p class="problem">${esc(problem)}</p>`).join("")}</div>
${step.screenshotPath ? `<a href="${file(step.screenshotPath)}"><img loading="lazy" src="${file(step.screenshotPath)}" alt="Page after step ${step.position}"></a>` : ""}</li>`;
}
