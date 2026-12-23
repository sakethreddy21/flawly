"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { headline, label, STATUS_LABEL } from "@flawly/core/summary";
import type { Issue, Result, Run, Session, Step } from "@flawly/core";
import type { RunView } from "../lib/api.ts";
import { DEVICE } from "../lib/live.ts";
import { Link, useShell } from "./context.tsx";
import { Badge, CopyButton, describe, dollars, isTrouble, plural, Ring, ScriptedTag, When, WhoDecides } from "./parts.tsx";

const OUTCOME = { changed: "", no_change: "Nothing visible changed", failed: "Failed", refused: "Refused by safety rules" } as const;

type Open = { session: Session; position: number } | null;

export function Report({ view, onWatch }: { view: Extract<RunView, { state: "done" }>; onWatch: () => void }) {
  const { run, previous, appId, canWatch, example } = view;
  const [open, setOpen] = useState<Open>(null);
  const devices = [...new Set(run.results.map((result) => result.device))];
  const flowName = (id: string) => run.flows.find((flow) => flow.id === id)?.name ?? id;
  const passed = run.results.filter((result) => result.status === "pass").length;
  const seconds = Math.round((Date.parse(run.finishedAt) - Date.parse(run.createdAt)) / 1000);
  const changes = previous && !run.stopped ? compare(previous, run) : null;
  const show = (session: Session, position: number) => setOpen({ session, position });

  return (
    <main className="report">
      <div className="verdict">
        <div>
          {run.ai === "scripted" && <ScriptedTag ai="scripted" />}
          {example && <span className="tag">Real run by Claude</span>}
          <h1>{headline(run)}</h1>
          <p>
            {passed} of {run.results.length} checks passed in {plural(seconds, "second")}, <When at={run.createdAt} />.{" "}
            {run.ai === "scripted" ? "" : example ? `Claude’s work was worth about ${dollars(run.actualCostUsd)} at API prices.` : run.claudeAccess === "plan" ? `Used your Claude plan, worth about ${dollars(run.actualCostUsd)} at API prices.` : `AI cost: ${dollars(run.actualCostUsd)}.`}
          </p>
          {changes && (changes.fixed.length > 0 || changes.broke.length > 0) && (
            <ul className="changes" aria-label="Since the last run">
              {changes.broke.length > 0 && <li className="broke">Newly broken: {changes.broke.map(flowName).join(", ")}</li>}
              {changes.fixed.length > 0 && <li className="fixed">Fixed since the last run: {changes.fixed.map(flowName).join(", ")}</li>}
            </ul>
          )}
          <p className="verdict-actions">
            <Link to={example ? { screen: "home" } : { screen: "app", id: appId }} className="button">
              {example ? "Back to the demo" : "Test again"}
            </Link>
            {canWatch && (
              <button type="button" className="button quiet" onClick={onWatch}>
                Watch the run again
              </button>
            )}
          </p>
        </div>
        <table className="tally">
          <thead>
            <tr>
              <th />
              {devices.map((device) => (
                <th key={device} scope="col">
                  {DEVICE[device]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {run.flows.map((flow) => (
              <tr key={flow.id}>
                <th scope="row">{flow.name}</th>
                {devices.map((device) => {
                  const result = run.results.find((r) => r.flowId === flow.id && r.device === device);
                  return <td key={device}>{result && <Badge result={result} />}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <WhoDecides ai={run.ai ?? "claude"} />
      {example && (
        <p className="honest">
          <b>Real run by Claude.</b> Earlier, Claude found these flows and got through all of them by itself. Then the checkout was broken on purpose, and this run repeated the steps that had worked. Where a step failed, Claude took over, tried the flow again from the start and explained the problem. Only the checkout was broken here: the demo’s second bug, in the phone search, was not part of this run.
        </p>
      )}

      {run.issues.map((issue) => (
        <IssueCard key={issue.id} issue={issue} flow={flowName(issue.flowId)} run={run} onOpen={show} />
      ))}

      <h2 className="sheet-title">Every step, on film</h2>
      {run.flows.map((flow) => (
        <section key={flow.id} className="flow">
          <h3>{flow.name}</h3>
          <p>Works when {flow.successCondition}</p>
          {run.results
            .filter((result) => result.flowId === flow.id)
            .map((result) => (
              <Strip key={result.device} result={result} sessions={run.sessions.filter((s) => s.flowId === flow.id && s.device === result.device)} runId={run.id} onOpen={show} />
            ))}
        </section>
      ))}
      {open && <Player open={open} flow={flowName(open.session.flowId)} runId={run.id} onMove={(position) => setOpen({ ...open, position })} onClose={() => setOpen(null)} />}
    </main>
  );
}

/** Flows that both runs checked on the same device with the same goal, and whose result is now different. */
export function compare(before: Pick<Run, "results" | "flows">, after: Pick<Run, "results" | "flows">): { fixed: string[]; broke: string[] } {
  const broken = (result: Result) => result.status === "blocked" && result.stoppedBy === "app";
  const fixed = new Set<string>();
  const broke = new Set<string>();
  const sameGoal = (id: string) => {
    const [then, now] = [before, after].map((run) => run.flows.find((flow) => flow.id === id));
    return then && now && then.startUrl === now.startUrl && then.successCondition === now.successCondition && (!then.steps || !now.steps || then.steps.join("\n") === now.steps.join("\n"));
  };
  for (const now of after.results) {
    if (!sameGoal(now.flowId)) continue;
    const then = before.results.find((result) => result.flowId === now.flowId && result.device === now.device);
    if (!then) continue;
    if (broken(then) && now.status === "pass") fixed.add(now.flowId);
    if (then.status === "pass" && broken(now)) broke.add(now.flowId);
  }
  // Fixed on one device but still broken on another is not fixed.
  for (const now of after.results) if (broken(now)) fixed.delete(now.flowId);
  return { fixed: [...fixed], broke: [...broke] };
}

function Frame({ step, runId, alt, eager = false }: { step: Step; runId: string; alt: string; eager?: boolean }) {
  const { api } = useShell();
  return (
    <span className="frame">
      <img loading={eager ? "eager" : "lazy"} src={api.fileUrl(runId, step.screenshotPath!)} alt={alt} />
      {isTrouble(step) && step.box && <Ring box={step.box} />}
    </span>
  );
}

function IssueCard({ issue, flow, run, onOpen }: { issue: Issue; flow: string; run: Run; onOpen: (session: Session, position: number) => void }) {
  const session = run.sessions.findLast((s) => s.flowId === issue.flowId && s.device === issue.devices[0] && s.diagnosis);
  const step = session && (session.steps.findLast((s) => isTrouble(s) && s.screenshotPath) ?? session.steps.findLast((s) => s.screenshotPath));
  return (
    <article className={`issue ${issue.severity}${step ? "" : " plain"}`}>
      <div className="text">
        <p className="where">
          <span className="severity">{issue.severity}</span> {flow}, {issue.devices.map((device) => DEVICE[device].toLowerCase()).join(" and ")}
          {issue.flaky && " (flaky)"}
        </p>
        <h2>{issue.title}</h2>
        <p>{issue.explanation}</p>
        {issue.evidence.length > 0 && (
          <>
            <h3>Evidence</h3>
            <ul className="evidence">
              {issue.evidence.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        )}
        <div className="prompt">
          <h3>Fix prompt for your coding tool</h3>
          <pre tabIndex={0}>{issue.fixPrompt}</pre>
          <CopyButton text={issue.fixPrompt}>Copy fix prompt</CopyButton>
        </div>
      </div>
      {session && step && (
        <button type="button" className="shot" onClick={() => onOpen(session, step.position)}>
          <Frame step={step} runId={run.id} alt={`Page after step ${step.position}`} eager />
          <span className="caption">
            <b>
              Step {step.position}: {describe(step)}
            </b>
            <br />
            {OUTCOME[step.outcome] || "The page changed"}. Open all steps.
          </span>
        </button>
      )}
    </article>
  );
}

function Strip({ result, sessions, runId, onOpen }: { result: Result; sessions: Session[]; runId: string; onOpen: (session: Session, position: number) => void }) {
  const last = sessions.at(-1);
  const film = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  // The end shows what matters: the flaw, or the page that proves success.
  useEffect(() => {
    if (film.current) film.current.scrollLeft = film.current.scrollWidth;
  }, []);
  return (
    <div className="strip">
      <div>
        <p className="device">{DEVICE[result.device]}</p>
        <Badge result={result} />
        {result.status !== "pass" && <p className="summary">{result.summary}</p>}
        {sessions.length > 1 && (
          <p className="tries">
            {sessions.map((session) => (
              <button key={session.id} type="button" onClick={() => onOpen(session, 1)}>
                Attempt {session.attempt}: {STATUS_LABEL[session.status].toLowerCase()}
              </button>
            ))}
          </p>
        )}
      </div>
      <div ref={film} className={`film ${result.device}${cut ? " cut" : ""}`} onScroll={(event) => setCut(event.currentTarget.scrollLeft > 4)}>
        {last?.steps
          .filter((step) => step.screenshotPath)
          .map((step) => (
            <button key={step.position} type="button" className={isTrouble(step) ? "trouble" : ""} aria-label={`Step ${step.position}: ${describe(step)}`} onClick={() => onOpen(last, step.position)}>
              <Frame step={step} runId={runId} alt="" />
              <span className="no">{step.position}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

/** One attempt, step by step, with the reasoning and the video. */
function Player({ open: { session, position }, flow, runId, onMove, onClose }: { open: NonNullable<Open>; flow: string; runId: string; onMove: (position: number) => void; onClose: () => void }) {
  const { api } = useShell();
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const [video, setVideo] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, and React would take it for a cleanup.
    current.current?.scrollIntoView({ block: "nearest" });
  }, [position]);

  const { steps } = session;
  const step = steps[position - 1];
  const move = (to: number) => {
    setVideo(false);
    onMove(Math.min(Math.max(to, 1), steps.length));
  };
  const keys = (event: KeyboardEvent) => {
    if ((event.target as Element).matches("video")) return;
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    move(position + by);
  };
  return (
    <dialog ref={dialog} aria-label={flow} onClose={onClose} onKeyDown={keys} onClick={(event) => event.target === dialog.current && dialog.current?.close()}>
      <div className="viewer">
        <div className="screen">
          {video && session.videoPath ? (
            <video controls autoPlay src={api.fileUrl(runId, session.videoPath)} />
          ) : step?.screenshotPath ? (
            <Frame key={position} step={step} runId={runId} alt={`Page after step ${position}`} eager />
          ) : (
            "No picture was taken."
          )}
        </div>
        <div className="controls">
          <button type="button" disabled={position <= 1} onClick={() => move(position - 1)}>
            Back
          </button>
          <button type="button" disabled={position >= steps.length} onClick={() => move(position + 1)}>
            Next
          </button>
          <span className="count">
            {video ? "The whole attempt" : `Step ${position} of ${steps.length}`}
          </span>
          {session.videoPath && (
            <button type="button" onClick={() => setVideo(!video)}>
              {video ? "Show steps" : "Watch video"}
            </button>
          )}
        </div>
      </div>
      <div className="log">
        <header>
          <div>
            <h2>{flow}</h2>
            <p>
              {DEVICE[session.device]}, attempt {session.attempt}: {label(session).toLowerCase()}
            </p>
          </div>
          <button type="button" className="close" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </header>
        <ol>
          {steps.map((item) => (
            <li key={item.position}>
              <button
                type="button"
                ref={item.position === position ? current : null}
                className={isTrouble(item) ? "trouble" : ""}
                aria-current={item.position === position && !video ? "step" : undefined}
                onClick={() => move(item.position)}
              >
                <span className="no">{item.position}</span>
                <span>
                  <span className="action">{describe(item)}</span>
                  <span className="more">
                    {item.value && <code>{item.value}</code>}
                    <span>{item.reasoning}</span>
                    {item.expectation && item.outcome !== "changed" && <span>Expected: {item.expectation}</span>}
                    {OUTCOME[item.outcome] && (
                      <span>
                        {OUTCOME[item.outcome]}
                        {item.outcome !== "no_change" && `: ${item.message}`}
                      </span>
                    )}
                    {item.problems.map((problem) => (
                      <span key={problem} className="problem">
                        {problem}
                      </span>
                    ))}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </dialog>
  );
}
