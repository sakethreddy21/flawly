"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { DeviceName } from "@flawly/core";
import type { Ai, AppDetail, AppFlow, Bugs, ClaudeAccess } from "../lib/api.ts";
import { DEVICE } from "../lib/live.ts";
import { Link, messageOf, useLoad, useRefresh, useShell } from "./context.tsx";
import { Badge, dollars, ErrorNote, Page, plural, Trouble, When } from "./parts.tsx";

const DEVICES: DeviceName[] = ["desktop", "mobile"];

export function AppScreen({ id }: { id: string }) {
  const { api, go } = useShell();
  const { data: app, error, reload } = useLoad(() => api.app(id), id);
  useRefresh(!!app?.job, reload);
  const [picked, setAi] = useState<Ai | null>(null);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);

  if (error) return <Page><Trouble message={error} /></Page>;
  if (!app) return <Page><main /></Page>;

  const active = app.allFlows.filter((flow) => !flow.deletedAt);
  const deleted = app.allFlows.filter((flow) => flow.deletedAt);
  const ai = picked ?? (app.sample ? "scripted" : "claude");
  const testable = (flow: AppFlow) => ai === "claude" || flow.prepared;
  const chosen = active.filter((flow) => testable(flow) && !skipped.has(flow.id));

  /** Does something on the server and shows the result, or says why it failed. */
  const change = async (work: () => Promise<void>) => {
    setProblem(null);
    try {
      await work();
      await reload();
    } catch (cause) {
      setProblem(messageOf(cause));
    }
  };
  const toggle = (flowId: string) => setSkipped((old) => (old.has(flowId) ? new Set([...old].filter((other) => other !== flowId)) : new Set([...old, flowId])));

  return (
    <Page crumbs={<span>{app.name}</span>}>
      <main className="app-screen">
        <header className="app-head">
          <div>
            <h1>{app.name}</h1>
            <p className="soft">{app.sample ? "Sample tea shop that comes with the demo" : app.origin}</p>
          </div>
          {app.lastRun && (
            <Link to={{ screen: "run", id: app.lastRun.id }} className="last-verdict">
              <Badge result={{ status: app.lastRun.tone, stoppedBy: null }}>{app.lastRun.headline}</Badge>
              <span>See the last report</span>
            </Link>
          )}
        </header>
        {problem && <ErrorNote>{problem}</ErrorNote>}
        <div className="columns">
          <div>
            <section className="flows">
              <div className="section-head">
                <h2>Flows</h2>
                <p className="soft">What people do in this app. Pick the ones to test.</p>
              </div>
              <ul>
                {active.map((flow) => (
                  <FlowRow
                    key={flow.id}
                    flow={flow}
                    origin={app.origin}
                    testable={testable(flow)}
                    chosen={chosen.includes(flow)}
                    onToggle={() => toggle(flow.id)}
                    onChange={(edit) => change(() => api.updateFlow(app.id, flow.id, edit))}
                  />
                ))}
              </ul>
              {active.length === 0 && <p className="soft">There are no flows to test. Restore one below.</p>}
              {deleted.length > 0 && (
                <details className="deleted">
                  <summary>{plural(deleted.length, "deleted flow")}</summary>
                  <ul>
                    {deleted.map((flow) => (
                      <li key={flow.id}>
                        {flow.name}
                        <button type="button" className="link" onClick={() => void change(() => api.updateFlow(app.id, flow.id, { deleted: false }))}>
                          Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
            {app.runs.length > 0 && <History app={app} />}
          </div>
          <aside>
            <RunPanel
              app={app}
              ai={ai}
              onAi={setAi}
              chosen={chosen}
              onStart={async (devices, replay) => {
                setProblem(null);
                try {
                  const { runId } = await api.startRun({ appId: app.id, flowIds: chosen.map((flow) => flow.id), devices, ai, replay });
                  go({ screen: "run", id: runId });
                } catch (cause) {
                  await reload();
                  setProblem(messageOf(cause));
                }
              }}
            />
            {app.bugs && (
              <SampleShop
                app={app}
                bugs={app.bugs}
                onBugs={(bugs) => change(() => api.setBugs(bugs))}
                onReset={async () => {
                  try {
                    await api.resetDemo();
                    go({ screen: "home" });
                  } catch (cause) {
                    setProblem(messageOf(cause));
                  }
                }}
              />
            )}
          </aside>
        </div>
      </main>
    </Page>
  );
}

type FlowEdit = { name?: string; startUrl?: string; steps?: string[]; successCondition?: string; deleted?: boolean; original?: true };

function FlowRow({ flow, origin, testable, chosen, onToggle, onChange }: { flow: AppFlow; origin: string; testable: boolean; chosen: boolean; onToggle: () => void; onChange: (edit: FlowEdit) => Promise<void> }) {
  const { recorded } = useShell().api;
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="flow-row editing">
        <FlowForm
          flow={flow}
          origin={origin}
          onCancel={() => setEditing(false)}
          onSave={async (edit) => {
            await onChange(edit);
            setEditing(false);
          }}
        />
      </li>
    );
  }
  const tested = DEVICES.filter((device) => flow.latest[device]);
  return (
    <li className="flow-row">
      <input type="checkbox" id={`flow-${flow.id}`} checked={chosen} disabled={!testable} onChange={onToggle} />
      <div className="what">
        <label htmlFor={`flow-${flow.id}`}>{flow.name}</label>
        <ol>
          {flow.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
        <p className="soft">Works when {flow.successCondition}</p>
        {!testable && (
          <p className="edited">
            You changed this flow. The scripted demo AI only knows the original, so {recorded ? "this demo can’t test it" : "testing it needs Claude"}.{" "}
            <button type="button" className="link" onClick={() => void onChange({ original: true })}>
              Put the original back
            </button>
          </p>
        )}
        <p className="row-actions">
          <button type="button" className="link" onClick={() => setEditing(true)} aria-label={`Edit ${flow.name}`}>
            Edit
          </button>
          <button type="button" className="link" onClick={() => void onChange({ deleted: true })} aria-label={`Delete ${flow.name}`}>
            Delete
          </button>
        </p>
      </div>
      <dl className="latest">
        {tested.map((device) => (
          <div key={device}>
            <dt>{DEVICE[device]}</dt>
            <dd>
              <Link to={{ screen: "run", id: flow.latest[device]!.runId }}>
                <Badge result={flow.latest[device]!} />
              </Link>
            </dd>
          </div>
        ))}
        {tested.length === 0 && <p className="soft">Not tested yet</p>}
      </dl>
    </li>
  );
}

function FlowForm({ flow, origin, onSave, onCancel }: { flow: AppFlow; origin: string; onSave: (edit: FlowEdit) => Promise<void>; onCancel: () => void }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (name: string) => String(values.get(name)).trim();
    const steps = text("steps").split("\n").map((step) => step.trim()).filter(Boolean);
    void onSave({ name: text("name"), startUrl: text("start"), steps, successCondition: text("goal") });
  };
  return (
    <form onSubmit={submit}>
      <label>
        Name
        <input name="name" defaultValue={flow.name} required maxLength={200} autoFocus />
      </label>
      <label>
        Starts on
        <input name="start" defaultValue={flow.startUrl.replace(origin, "") || "/"} required maxLength={500} />
      </label>
      <label>
        Steps, one on each line
        <textarea name="steps" defaultValue={flow.steps.join("\n")} rows={Math.max(3, flow.steps.length)} required />
      </label>
      <label>
        Works when
        <input name="goal" defaultValue={flow.successCondition} required maxLength={500} />
      </label>
      <p className="row-actions">
        <button className="button">Save flow</button>
        <button type="button" className="button quiet" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </form>
  );
}

function RunPanel({ app, ai, onAi, chosen, onStart }: { app: AppDetail; ai: Ai; onAi: (ai: Ai) => void; chosen: AppFlow[]; onStart: (devices: DeviceName[], replay: boolean) => Promise<void> }) {
  const { api } = useShell();
  const [devices, setDevices] = useState<DeviceName[]>(DEVICES);
  const [fromScratch, setFromScratch] = useState(false);
  const [claude, setClaude] = useState<ClaudeAccess | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ai !== "claude" || claude) return;
    api.claude().then(setClaude, (error) => setClaude({ available: false, reason: messageOf(error) }));
  }, [ai, claude, api]);

  const checks = chosen.flatMap((flow) => devices.map((device) => ({ flow, saved: flow.saved.includes(device) })));
  const repeated = fromScratch ? 0 : checks.filter((check) => check.saved).length;
  const cost = checks.reduce((sum, { flow, saved }) => sum + (saved && !fromScratch ? 0 : flow.claudeCost), 0);
  const anySaved = checks.some((check) => check.saved);
  const claudeReady = ai === "scripted" || claude?.available;

  return (
    <section className="panel run-panel">
      <h2>Test it</h2>
      <fieldset>
        <legend>Devices</legend>
        <div className="choices">
          {DEVICES.map((device) => (
            <label key={device}>
              <input
                type="checkbox"
                checked={devices.includes(device)}
                onChange={(event) => setDevices(DEVICES.filter((other) => (other === device ? event.target.checked : devices.includes(other))))}
              />
              {DEVICE[device]}
            </label>
          ))}
        </div>
      </fieldset>
      {app.sample && !api.recorded && (
        <fieldset>
          <legend>Who decides what to press</legend>
          <div className="choices stacked">
            <label>
              <input type="radio" name="ai" checked={ai === "scripted"} onChange={() => onAi("scripted")} />
              <span>
                Scripted demo AI
                <small>Prepared for this shop. Free, and the same every time.</small>
              </span>
            </label>
            <label>
              <input type="radio" name="ai" checked={ai === "claude"} onChange={() => onAi("claude")} />
              <span>
                Claude
                <small>{claude ? (claude.available ? `Uses ${claude.label}.` : claude.reason) : "Decides by itself, from what is on the page."}</small>
              </span>
            </label>
          </div>
        </fieldset>
      )}
      {anySaved && (
        <label className="check">
          <input type="checkbox" checked={fromScratch} onChange={(event) => setFromScratch(event.target.checked)} />
          <span>
            Let the AI do every step again
            <small>Otherwise, steps that worked before are repeated without AI.</small>
          </span>
        </label>
      )}
      <dl className="estimate">
        <div>
          <dt>Checks</dt>
          <dd>{checks.length}</dd>
        </div>
        {repeated > 0 && (
          <div>
            <dt>Repeated without AI</dt>
            <dd>{repeated}</dd>
          </div>
        )}
        <div>
          <dt>{ai === "scripted" ? "Cost of this demo run" : claude?.available && claude.how === "plan" ? "Worth, at API prices" : "Estimated cost"}</dt>
          <dd>{ai === "scripted" ? "Free" : `about ${dollars(cost)}`}</dd>
        </div>
      </dl>
      {ai === "scripted" ? (
        <p className="hint">
          {cost > 0 ? `With Claude, we estimate about ${dollars(cost)} at API prices. Failures cost extra, because each is tried twice.` : "With Claude, steps repeated without AI cost nothing. Failures do cost, because the AI looks into them."}
        </p>
      ) : (
        <p className="hint">Failures cost extra, because each is tried twice. The run stops at {dollars(app.costLimit)}.</p>
      )}
      {app.job && (
        <p className="going-on" role="status">
          {app.job.kind === "map" ? "This app is being explored" : "A run is going on"} right now. <Link to={{ screen: app.job.kind, id: app.job.id }}>Watch it</Link>
        </p>
      )}
      <button
        type="button"
        className="button big"
        disabled={busy || !!app.job || !checks.length || !claudeReady}
        onClick={async () => {
          setBusy(true);
          await onStart(devices, !fromScratch);
          setBusy(false);
        }}
      >
        {checks.length ? `Run ${plural(checks.length, "check")}` : "Pick a flow and a device"}
      </button>
    </section>
  );
}

function SampleShop({ app, bugs, onBugs, onReset }: { app: AppDetail; bugs: Bugs; onBugs: (bugs: Bugs) => void; onReset: () => Promise<void> }) {
  const { api } = useShell();
  const [sure, setSure] = useState(false);
  const row = (key: keyof Bugs, name: string, text: string) => (
    <label className="switch">
      <input type="checkbox" role="switch" checked={bugs[key]} onChange={(event) => onBugs({ ...bugs, [key]: event.target.checked })} />
      <span>
        {name}
        <small>{text}</small>
      </span>
    </label>
  );
  return (
    // Closed at first, so that the bugs are not given away before the first run.
    <details className="panel film-panel" open={app.runs.length > 0}>
      <summary>Sample shop controls</summary>
      <p>Switch a bug off, as if a developer had fixed it, and test again.</p>
      {row("checkout", "Checkout bug", "“Place order” fails without a message.")}
      {row("phoneSearch", "Phone search bug", "Suggestions cover the “Search” button.")}
      <p className="row-actions">
        {!api.recorded && (
          <a className="link" href={app.origin} target="_blank" rel="noreferrer">
            Open the shop
          </a>
        )}
        {sure ? (
          <>
            <button type="button" className="link" onClick={() => void onReset()}>
              Yes, delete its flows and runs
            </button>
            <button type="button" className="link" onClick={() => setSure(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="link" onClick={() => setSure(true)}>
            Reset the demo
          </button>
        )}
      </p>
    </details>
  );
}

function History({ app }: { app: AppDetail }) {
  return (
    <section className="history">
      <h2>Runs</h2>
      <ul>
        {app.runs.map((run) => (
          <li key={run.id}>
            <Link to={{ screen: "run", id: run.id }}>
              <Badge result={{ status: run.tone, stoppedBy: null }}>{run.headline}</Badge>
              <span>
                {run.passed} of {run.total} checks passed
              </span>
              <span>{run.ai === "scripted" ? "Scripted demo AI" : "Claude"}</span>
              <When at={run.createdAt} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
