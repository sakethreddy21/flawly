"use client";
import { useState } from "react";
import type { JobEvent, Timed } from "../lib/api.ts";
import { Link, messageOf, useLoad, useShell } from "./context.tsx";
import { LiveRunView } from "./live.tsx";
import { ErrorNote, Page, Trouble } from "./parts.tsx";
import { Report } from "./report.tsx";

/** One address for a run: live while it is going on, the report once it is done. */
export function RunScreen({ id }: { id: string }) {
  const { api, go } = useShell();
  const { data, error, reload } = useLoad(() => api.run(id), id);
  const [saved, setSaved] = useState<Timed<JobEvent>[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (error) return <Page><Trouble message={problem ?? error} /></Page>;
  if (!data) return <Page><main /></Page>;

  const crumbs = (
    <>
      {data.state === "done" && data.example ? <span>{data.appName}</span> : <Link to={{ screen: "app", id: data.appId }}>{data.appName}</Link>}
      <span>{data.state === "done" ? "Report" : "Live run"}</span>
    </>
  );
  if (data.state === "running" || saved) {
    return (
      <Page crumbs={crumbs}>
        <LiveRunView
          runId={id}
          {...(saved && { saved })}
          onEnd={(failure) => {
            if (saved) return setSaved(null);
            // The recording has no report for a run that was stopped.
            if (failure && api.recorded) return go({ screen: "app", id: data.appId });
            setProblem(failure);
            void reload();
          }}
        />
      </Page>
    );
  }
  const watch = () => api.events(id).then(setSaved, (cause) => setProblem(messageOf(cause)));
  return (
    <Page crumbs={crumbs}>
      {problem && <ErrorNote>{problem}</ErrorNote>}
      <Report view={data} onWatch={() => void watch()} />
    </Page>
  );
}
