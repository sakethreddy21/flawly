"use client";
import { useEffect, useState, type FormEvent } from "react";
import { PRODUCT } from "@flawly/core/product";
import type { AppSummary, ClaudeAccess, Overview } from "../lib/api.ts";
import { Link, messageOf, useLoad, useRefresh, useShell } from "./context.tsx";
import { Badge, ErrorNote, Page, plural, Trouble, When } from "./parts.tsx";

export function HomeScreen() {
  const { api, go } = useShell();
  const { data, error, reload } = useLoad(api.overview, "home");
  useRefresh(!!data?.job, reload);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (error) return <Page><Trouble message={error} /></Page>;

  const map = async (url: string, ai: "scripted" | "claude", permission: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      const { jobId } = await api.startMap({ url, ai, permission });
      go({ screen: "map", id: jobId });
    } catch (cause) {
      setProblem(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <Page>
      <section className="hero">
        <div>
          <div>
          <h1>{PRODUCT.tagline}</h1>
          <p className="lead">Give {PRODUCT.name} the address of a web app. AI users find what people do there, try it on a computer and a phone, and show you what breaks.</p>
          <AddressForm sampleOrigin={data?.sample.origin ?? ""} busy={busy || !data} onMap={map} />
          {problem && <ErrorNote>{problem}</ErrorNote>}
          {data?.job && (
            <p className="going-on">
              {data.job.name} is being {data.job.kind === "map" ? "mapped" : "tested"} right now. <Link to={{ screen: data.job.kind, id: data.job.id }}>Watch it</Link>
            </p>
          )}
          </div>
          <HeroPicture />
        </div>
      </section>
      <main>
        <h2>{data?.example ? "The sample shop" : "Your apps"}</h2>
        <ul className="apps">
          {data?.apps.map((app) => <AppCard key={app.id} app={app} busy={busy} onMap={() => void map(app.origin, "scripted", true)} />)}
          {data?.example && <ExampleCard example={data.example} />}
        </ul>
      </main>
    </Page>
  );
}

/** A page as the AI user sees it, with the flaw marked. */
const HeroPicture = () => (
  <svg className="hero-picture" viewBox="0 0 470 380" aria-hidden="true">
    <rect width="400" height="300" rx="18" fill="#14171c" />
    <rect x="14" y="40" width="372" height="246" rx="6" fill="#fff" />
    {[24, 42, 60].map((x) => (
      <circle key={x} cx={x} cy="21" r="5" fill="#565f6a" />
    ))}
    <rect x="34" y="62" width="150" height="16" rx="4" fill="#14171c" />
    {[96, 132, 168].map((y) => (
      <rect key={y} x="35" y={y} width="198" height="24" rx="6" fill="#fff" stroke="#c3c9d0" strokeWidth="2" />
    ))}
    <rect x="35" y="212" width="198" height="34" rx="8" fill="#14171c" />
    <rect x="94" y="225" width="80" height="8" rx="4" fill="#fff" />
    <rect x="258" y="62" width="106" height="184" rx="8" fill="#e8ebee" />
    <rect x="318" y="118" width="146" height="256" rx="24" fill="#14171c" stroke="#ffd21f" strokeWidth="6" />
    <rect x="330" y="142" width="122" height="208" rx="8" fill="#fff" />
    <rect x="342" y="156" width="70" height="11" rx="4" fill="#14171c" />
    {[178, 204, 230].map((y) => (
      <rect key={y} x="343" y={y} width="96" height="17" rx="5" fill="#fff" stroke="#c3c9d0" strokeWidth="2" />
    ))}
    <path d="m346 281 8 8 14-17" fill="none" stroke="#0f7a55" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="378" y="276" width="58" height="10" rx="5" fill="#0f7a55" />
    <path className="mark" pathLength="1" d="M190 196C90 186 14 202 18 232 22 262 110 266 160 262 226 258 262 246 252 222 242 198 150 190 84 200" />
    <path className="mark" pathLength="1" d="M176 201C92 192 24 206 26 230 30 254 100 258 158 256" />
  </svg>
);

function AppCard({ app, busy, onMap }: { app: AppSummary; busy: boolean; onMap: () => void }) {
  const { lastRun } = app;
  return (
    <li className="app-card">
      <div className="picture">{app.picture ? <img src={app.picture} alt="" /> : <p>Not explored yet</p>}</div>
      <div className="text">
        <h3>{app.mapped ? <Link to={{ screen: "app", id: app.id }}>{app.name}</Link> : app.name}</h3>
        <p className="soft">
          {app.sample ? "Sample tea shop with two hidden bugs. A scripted demo AI tests it" : app.origin}
          {app.mapped && `, ${plural(app.flows, "flow")}`}
        </p>
        {lastRun ? (
          <p className="last">
            <Badge result={{ status: lastRun.tone, stoppedBy: null }}>{lastRun.headline}</Badge>
            <span className="soft">
              <When at={lastRun.createdAt} />
            </span>
          </p>
        ) : (
          app.mapped && <p className="soft">Not tested yet</p>
        )}
        {app.mapped ? (
          <Link to={{ screen: "app", id: app.id }} className="button quiet">
            Open
          </Link>
        ) : (
          <button type="button" className="button" disabled={busy} onClick={onMap}>
            Find its flows
          </button>
        )}
      </div>
    </li>
  );
}

/** A saved report by the real Claude, because the demo beside it is scripted. */
const ExampleCard = ({ example }: { example: NonNullable<Overview["example"]> }) => (
  <li className="app-card">
    <div className="picture">
      <img src={example.picture} alt="" />
    </div>
    <div className="text">
      <h3>
        <Link to={{ screen: "run", id: example.runId }}>What Claude found</Link>
      </h3>
      <p className="soft">A report from a real run. Claude tested the same shop after its checkout was broken on purpose</p>
      <p className="last">
        <Badge result={{ status: "blocked", stoppedBy: null }}>{example.headline}</Badge>
        <span className="soft">
          <When at={example.createdAt} />
        </span>
      </p>
      <Link to={{ screen: "run", id: example.runId }} className="button quiet">
        Read the report
      </Link>
    </div>
  </li>
);

/** Kept while the app is open, so that a typing mistake can be corrected after it failed. */
let lastAddress = "";

function AddressForm({ sampleOrigin, busy, onMap }: { sampleOrigin: string; busy: boolean; onMap: (url: string, ai: "scripted" | "claude", permission: boolean) => void }) {
  const { api } = useShell();
  const [url, setUrl] = useState(lastAddress);
  const [permission, setPermission] = useState(false);
  const [claude, setClaude] = useState<ClaudeAccess | "checking" | null>(null);
  const own = url.trim() !== "" && url.trim().replace(/^http:\/\/|\/$/g, "").replace("127.0.0.1", "localhost") !== sampleOrigin.replace("http://", "");

  // Only your own app needs Claude, so the sign-in is checked when you start typing an address.
  useEffect(() => {
    if (!own || claude) return;
    setClaude("checking");
    api.claude().then(setClaude, (error) => setClaude({ available: false, reason: messageOf(error) }));
  }, [own, claude, api]);

  const ready = !own || (permission && typeof claude === "object" && claude?.available);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    lastAddress = own ? url.trim() : "";
    onMap(url.trim() || sampleOrigin, own ? "claude" : "scripted", own ? permission : true);
  };
  return (
    <form className="address" onSubmit={submit}>
      <label htmlFor="url">Web address of the app</label>
      <div className="row">
        <input id="url" type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} value={url} placeholder={sampleOrigin} onChange={(event) => setUrl(event.target.value)} />
        <button className="button" disabled={busy || !ready}>
          Find the flows
        </button>
      </div>
      {!own && <p className="hint">Leave it empty to use the sample shop.</p>}
      {own && (
        <>
          <label className="check">
            <input type="checkbox" checked={permission} onChange={(event) => setPermission(event.target.checked)} /> I own this app or have permission to test it
          </label>
          <p className="hint" role="status">
            {claude === "checking" || !claude
              ? "Checking your Claude sign-in…"
              : claude.available
                ? `Claude will look for the flows, using ${claude.label}.`
                : claude.reason}
          </p>
        </>
      )}
    </form>
  );
}
