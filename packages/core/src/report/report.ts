import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT } from "../config/product.ts";
import type { Box, Issue, Result, Run, Session, Step } from "../schema/records.ts";
import { script } from "./script.ts";
import { styles } from "./styles.ts";

/** Writes one HTML page next to the run's screenshots and videos. Returns its path. */
export function writeReport(run: Run, runDir: string): string {
  const path = join(runDir, "report.html");
  writeFileSync(path, renderReport(run));
  return path;
}

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const file = (path: string) => esc(path.split(/[\\/]/).map(encodeURIComponent).join("/"));
const LABEL: Record<Result["status"], string> = { pass: "Works", flaky: "Flaky", blocked: "Broken", error: "Not checked" };
const DEVICE = { desktop: "Desktop", mobile: "Mobile" } as const;

export function renderReport(run: Run): string {
  const devices = [...new Set(run.results.map((result) => result.device))];
  const flowName = (id: string) => run.flows.find((flow) => flow.id === id)?.name ?? id;
  const passed = run.results.filter((result) => result.status === "pass").length;
  const seconds = Math.round((Date.parse(run.finishedAt) - Date.parse(run.createdAt)) / 1000);
  const checks = `${passed} of ${run.results.length} checks passed`;
  const cost = `$${run.actualCostUsd.toFixed(2)}`;

  const tally = run.flows.map((flow) => {
    const cells = devices.map((device) => {
      const result = run.results.find((r) => r.flowId === flow.id && r.device === device);
      return `<td>${result ? `<a class="badge ${tone(result)}" href="#${esc(anchor(flow.id, device))}">${ICON[tone(result)]}${label(result)}</a>` : ""}</td>`;
    });
    return `<tr><th scope="row">${esc(flow.name)}</th>${cells.join("")}</tr>`;
  });

  const strips = run.flows.map((flow) => `<section class="flow"><h3>${esc(flow.name)}</h3><p>Works when: ${esc(flow.successCondition)}</p>
${run.results.filter((result) => result.flowId === flow.id).map((result) => renderStrip(result, sessionsOf(run, result))).join("")}</section>`);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(checks)} | ${PRODUCT.name}</title><style>${styles()}</style></head><body>
<header class="bar"><div><p class="brand">${LOGO}${PRODUCT.name}</p>
<p class="meta"><b>${esc(run.origin)}</b> <time datetime="${run.createdAt}">${esc(run.createdAt.slice(0, 16).replace("T", " "))} UTC</time> <span>${seconds} seconds</span> <span>${run.claudeAccess === "plan" ? `Used your Claude plan (worth about ${cost} at API prices)` : `AI cost ${cost} (estimated $${run.estimatedCostUsd.toFixed(2)})`}</span></p></div></header>
<main><div class="verdict"><div><h1>${esc(headline(run))}</h1><p>${esc(checks)}.</p></div>
<table class="tally"><thead><tr><th></th>${devices.map((d) => `<th scope="col">${DEVICE[d]}</th>`).join("")}</tr></thead><tbody>${tally.join("")}</tbody></table></div>
${run.issues.map((issue) => renderIssue(issue, flowName(issue.flowId), run)).join("")}
<h2 class="sheet-title">Every step, on film</h2>${strips.join("")}
</main>${run.sessions.map((session) => renderPlayer(session, flowName(session.flowId))).join("")}
<script>${script}</script></body></html>
`;
}

/** One sentence that says how the app is doing. */
export function headline(run: Pick<Run, "flows" | "results">): string {
  const flowsWith = (test: (result: Result) => boolean) => new Set(run.results.filter(test).map((r) => r.flowId)).size;
  const total = run.flows.length;
  const broken = flowsWith((r) => r.status === "blocked" && r.stoppedBy === "app");
  if (broken) return total === 1 ? "This flow is broken" : `${broken} of ${total} flows ${broken === 1 ? "is" : "are"} broken`;
  const unchecked = flowsWith((r) => r.status === "error" || r.status === "blocked");
  if (unchecked) return `${unchecked} of ${total} flows could not be checked`;
  const flaky = flowsWith((r) => r.status === "flaky");
  if (flaky) return `${flaky} of ${total} flows ${flaky === 1 ? "is" : "are"} flaky`;
  return total === 1 ? "This flow works" : `All ${total} flows work`;
}

/** Our own safety rules can stop a check too. That says nothing about the app, so it is not shown as broken. */
const tone = (result: Pick<Result, "status" | "stoppedBy">): Result["status"] => (result.stoppedBy === "safety" ? "error" : result.status);
const label = (result: Pick<Result, "status" | "stoppedBy">) => (result.stoppedBy === "safety" ? "Stopped by safety rules" : LABEL[result.status]);
const anchor = (flowId: string, device: string) => `check-${flowId}-${device}`;
const playerId = (session: Session) => `player-${session.id}`;
const sessionsOf = (run: Run, result: Pick<Result, "flowId" | "device">) => run.sessions.filter((s) => s.flowId === result.flowId && s.device === result.device);
const isTrouble = (step: Step) => step.problems.length > 0 || step.outcome === "failed" || step.outcome === "refused";

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#ffd21f"/><path d="M18.23 7.07A9.2 9.2 0 1 0 24.93 13.77" fill="none" stroke="#14171c" stroke-width="3.2" stroke-linecap="round"/><circle cx="22.5" cy="9.5" r="2.3" fill="#e0301e"/></svg>`;
const icon = (path: string) => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const ICON: Record<Result["status"], string> = { pass: icon("M2.5 8.5 6.5 12.5 13.5 4"), blocked: icon("M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"), flaky: icon("M1.5 9C4 3 6.5 3 8 8S12 13 14.5 7"), error: icon("M3 8H13") };

/** A circle drawn by hand around the control where the flow stopped. */
function ring(box: Box | null | undefined): string {
  if (!box) return "";
  const [dx, dy] = [Math.max(0.025, box.width * 0.07), Math.max(0.03, box.height * 0.5)];
  const place = `left:${pct(box.x - dx)};top:${pct(box.y - dy)};width:${pct(box.width + 2 * dx)};height:${pct(box.height + 2 * dy)}`;
  return `<svg class="ring" style="${place}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M70 5C40-3 6 8 2 42-2 80 26 99 56 97 88 95 102 70 98 42 94 14 62 0 30 8"/><path pathLength="1" d="M66 8C38 0 9 14 5 45 2 78 30 95 58 93"/></svg>`;
}
const pct = (share: number) => `${(share * 100).toFixed(2)}%`;

const frame = (step: Step, alt: string, lazy = true) =>
  `<span class="frame"><img${lazy ? ' loading="lazy"' : ""} src="${file(step.screenshotPath!)}" alt="${esc(alt)}">${isTrouble(step) ? ring(step.box) : ""}</span>`;

function renderIssue(issue: Issue, flow: string, run: Run): string {
  const session = run.sessions.findLast((s) => s.flowId === issue.flowId && s.device === issue.devices[0] && s.diagnosis);
  const step = session && (session.steps.findLast((s) => isTrouble(s) && s.screenshotPath) ?? session.steps.findLast((s) => s.screenshotPath));
  return `<article class="issue ${issue.severity}${step ? "" : " plain"}"><div class="text"><p class="where"><span class="severity">${issue.severity}</span> ${esc(flow)} on ${issue.devices.map((d) => DEVICE[d].toLowerCase()).join(" and ")}${issue.flaky ? " (flaky)" : ""}</p>
<h2>${esc(issue.title)}</h2><p>${esc(issue.explanation)}</p>
${issue.evidence.length ? `<h3>Evidence</h3><ul class="evidence">${issue.evidence.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}
<div class="prompt"><h3>Fix prompt for your coding tool</h3><pre tabindex="0">${esc(issue.fixPrompt)}</pre><button type="button" class="copy" data-copy>Copy fix prompt</button></div></div>
${step ? `<button type="button" class="shot" data-player="${esc(playerId(session!))}" data-step="${step.position}">${frame(step, `Page after step ${step.position}`, false)}<span class="caption"><b>Step ${step.position}: ${describe(step)}</b><br>${OUTCOME[step.outcome] || "The page changed"}. Open the full run.</span></button>` : ""}</article>`;
}

function renderStrip(result: Result, sessions: Session[]): string {
  const last = sessions.at(-1);
  return `<div class="strip" id="${esc(anchor(result.flowId, result.device))}"><div><p class="device">${DEVICE[result.device]}</p><p class="badge ${tone(result)}">${ICON[tone(result)]}${label(result)}</p>
${result.status === "pass" ? "" : `<p class="summary">${esc(result.summary)}</p>`}
<p class="tries">${sessions.length > 1 ? sessions.map((session) => `<button type="button" data-player="${esc(playerId(session))}" data-step="1">Attempt ${session.attempt}: ${LABEL[session.status].toLowerCase()}</button>`).join("") : ""}</p></div>
<div class="film">${(last?.steps ?? []).filter((step) => step.screenshotPath).map((step) => `<button type="button" data-player="${esc(playerId(last!))}" data-step="${step.position}"${isTrouble(step) ? ' class="trouble"' : ""} aria-label="Step ${step.position}: ${describe(step)}">${frame(step, "")}<span class="no">${step.position}</span></button>`).join("")}</div></div>`;
}

/** The step viewer. Everything is in the page already; the script only shows and hides it. */
function renderPlayer(session: Session, flow: string): string {
  const shots = session.steps.map((step) => `<div data-shot="${step.position}" hidden>${step.screenshotPath ? frame(step, `Page after step ${step.position}`) : "No picture was taken."}</div>`);
  return `<dialog id="${esc(playerId(session))}" aria-label="${esc(flow)}"><div class="viewer"><div class="screen">${shots.join("")}${session.videoPath ? `<video hidden controls preload="none" src="${file(session.videoPath)}"></video>` : ""}</div>
<div class="controls"><button type="button" data-move="-1">Back</button><button type="button" data-move="1">Next</button><span class="count"></span>${session.videoPath ? `<button type="button" data-video>Watch video</button>` : ""}</div></div>
<div class="log"><header><div><h2>${esc(flow)}</h2><p>${DEVICE[session.device]}, attempt ${session.attempt}: ${label(session).toLowerCase()}</p></div><button type="button" class="close" data-close>Close</button></header><ol>${session.steps.map(renderStep).join("")}</ol></div></dialog>`;
}

const VERB = { click: "Click", fill: "Fill in", select: "Choose in", press: "Press a key in", scroll: "Scroll", goto: "Open", back: "Go back", wait: "Wait", look: "Look at the page" } as const;
const OUTCOME = { changed: "", no_change: "Nothing visible changed", failed: "Failed", refused: "Refused by safety rules" } as const;

const describe = (step: Step) => `${VERB[step.action]}${step.target ? ` “${esc(step.target.name || step.target.role)}”` : step.action === "goto" ? " the page" : ""}`;

function renderStep(step: Step): string {
  const outcome = OUTCOME[step.outcome];
  return `<li><button type="button" data-go="${step.position}"${isTrouble(step) ? ' class="trouble"' : ""}><span class="no">${step.position}</span><span><span class="action">${describe(step)}</span>
<span class="more">${step.value ? `<code>${esc(step.value)}</code>` : ""}<span>${esc(step.reasoning)}</span>
${step.expectation && step.outcome !== "changed" ? `<span>Expected: ${esc(step.expectation)}</span>` : ""}
${outcome ? `<span>${outcome}${step.outcome === "no_change" ? "" : `: ${esc(step.message)}`}</span>` : ""}
${step.problems.map((problem) => `<span class="problem">${esc(problem)}</span>`).join("")}</span></span></button></li>`;
}
