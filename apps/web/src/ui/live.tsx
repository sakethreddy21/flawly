"use client";
import { useEffect, useRef, useState } from "react";
import type { RunEvent } from "@flawly/core";
import type { JobEvent, Timed } from "../lib/api.ts";
import { applyRunEvent, bestCheck, checkKey, DEVICE, play, type LiveCheck, type LiveRun, type LiveStep } from "../lib/live.ts";
import { messageOf, useShell } from "./context.tsx";
import { Badge, describe, Ring, ScriptedTag, share, WhoDecides } from "./parts.tsx";

const STATE = { waiting: "Waiting", running: "Running", again: "Second try", judging: "Judging", failed_once: "Failed once", done: "" } as const;

/** Follows a run: one check large with its reasoning, and all of them small below. */
export function LiveRunView({ runId, saved, onEnd }: { runId: string; saved?: Timed<JobEvent>[]; onEnd: (error: string | null) => void }) {
  const { api } = useShell();
  const [run, setRun] = useState<LiveRun | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [auto, setAuto] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const end = useRef(onEnd);
  end.current = onEnd;

  useEffect(() => {
    setRun(null);
    const event = (next: Timed<JobEvent>) => setRun((state) => applyRunEvent(state, next as RunEvent));
    if (saved) return play(saved, { event, end: () => end.current(null) });
    try {
      return api.watch(runId, { event, end: (error) => end.current(error) });
    } catch (error) {
      end.current(messageOf(error));
    }
  }, [api, runId, saved]);

  const checks = run?.checks ?? [];
  const best = bestCheck(checks, auto);
  // A finished check stays on screen for a moment, so its result can be read.
  useEffect(() => {
    if (best === auto) return;
    const timer = setTimeout(() => setAuto(best), auto ? 1_600 : 0);
    return () => clearTimeout(timer);
  }, [best, auto]);

  const shown = checks.find((check) => checkKey(check) === (picked ?? auto)) ?? checks[0];
  const nameOf = (check: LiveCheck) => run?.flows.find((flow) => flow.id === check.flowId)?.name ?? check.flowId;
  const done = checks.filter((check) => check.phase === "done").length;
  const retried = checks.filter((check) => check.phase !== "done" && (check.phase === "failed_once" || check.attempt > 1)).length;
  const broken = checks.filter((check) => check.result?.status === "blocked").length;

  return (
    <section className="stage-band">
      <div className="live-head">
        <div>
          {run && <ScriptedTag ai={run.ai} />}
          <h1>{saved ? "Watching the run again" : run ? "Testing now" : "Starting the browser"}</h1>
          <p role="status">
            {done} of {checks.length} checks finished{broken > 0 && `, ${broken} broken`}
            {retried > 0 && `, ${retried} failed once and will be checked again`}
          </p>
        </div>
        {saved ? (
          <button type="button" className="button dark" onClick={() => onEnd(null)}>
            Back to the report
          </button>
        ) : (
          <button
            type="button"
            className="button dark"
            disabled={stopping}
            onClick={() => {
              setStopping(true);
              void api.stop(runId);
            }}
          >
            {stopping ? "Stopping…" : "Stop the run"}
          </button>
        )}
      </div>
      <progress className="run-progress" max={checks.length || 1} value={done} aria-label="Checks finished" />
      {shown && (
        <div className="live-stage">
          <Screen runId={runId} check={shown} />
          <Thoughts check={shown} name={nameOf(shown)} />
        </div>
      )}
      <ul className="wall" aria-label="All checks">
        {checks.map((check) => (
          <li key={checkKey(check)}>
            <button type="button" className={check.phase} aria-pressed={check === shown} onClick={() => setPicked(checkKey(check))}>
              <span className={`thumb ${check.device}`}>{check.picture && <img src={api.fileUrl(runId, check.picture)} alt="" />}</span>
              <span className="name">{nameOf(check)}</span>
              <span className="state">
                {DEVICE[check.device]} {check.result ? <Badge result={check.result} /> : <span className={check.phase === "failed_once" ? "again" : ""}>{STATE[check.phase === "running" && check.attempt > 1 ? "again" : check.phase]}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {run && <WhoDecides ai={run.ai} />}
    </section>
  );
}

/** The visitor's window, with a pointer that moves to the control before it is used. */
function Screen({ runId, check }: { runId: string; check: LiveCheck }) {
  const { api } = useShell();
  const { box, picture, device } = check;
  const step = check.steps.at(-1);
  const trouble = step?.done && box;
  // The pointer stays where it was when the next page has no target yet.
  const last = useRef({ x: 0.5, y: 0.6 });
  if (box) last.current = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return (
    <div className={`window ${device}`}>
      <p className="address-bar">{check.pageUrl.replace(/^https?:\/\//, "")}</p>
      <div className="screen">
        {picture && <img src={api.fileUrl(runId, picture)} alt={`The page as the visitor sees it on a ${DEVICE[device].toLowerCase()}`} />}
        {trouble && <Ring box={box} />}
        {picture && check.phase === "running" && !check.held && (
          <svg className="pointer" viewBox="0 0 24 24" aria-hidden="true" style={{ left: share(last.current.x), top: share(last.current.y) }}>
            <path d="M4 2 20 12.5 12.6 13.8 16.4 21.4 13 23 9.3 15.4 4 20.5Z" fill="#ffd21f" stroke="#14171c" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    </div>
  );
}

function Thoughts({ check, name }: { check: LiveCheck; name: string }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [check.steps.length, check.phase, check.steps.at(-1)?.done]);
  return (
    <div className="thoughts">
      <header>
        <h2>{name}</h2>
        <p>
          {DEVICE[check.device]}
          {check.held ? ". Failed. Trying once more, to be sure" : check.attempt > 1 && ". Second try, because the first one failed"}
        </p>
      </header>
      <ol ref={list}>
        {check.steps.map((step, index) => (
          <Thought key={`${check.attempt}-${index}`} step={step} />
        ))}
        {check.phase === "running" && !check.held && check.steps.at(-1)?.done && <li className="thinking">Looking at the page…</li>}
        {check.phase === "judging" && <li className="thinking">Checking if the goal was reached…</li>}
        {check.phase === "failed_once" && (
          <li className="outcome failed">
            <p className="action">Failed once</p>
            <p>It is checked again after the others, to be sure that the flaw is real.</p>
          </li>
        )}
        {check.result && (
          <li className="outcome">
            <Badge result={check.result} />
            <p>{check.result.summary}</p>
          </li>
        )}
      </ol>
    </div>
  );
}

function Thought({ step }: { step: LiveStep }) {
  const { done } = step;
  const failed = done && (done.outcome === "failed" || done.outcome === "refused" || done.problems.length > 0);
  return (
    <li className={failed ? "failed" : done ? "" : "now"}>
      <p className="action">{describe(step)}</p>
      <p>{step.source === "replay" && step.action !== "goto" ? "Repeating a saved step, without AI." : step.reasoning}</p>
      {failed && (done.problems.length ? done.problems : [done.message]).map((text) => <p key={text} className="problem">{text}</p>)}
      {done?.outcome === "no_change" && step.action !== "look" && <p className="problem">Nothing visible changed on the page</p>}
    </li>
  );
}
