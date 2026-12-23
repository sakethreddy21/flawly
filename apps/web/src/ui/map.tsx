"use client";
import { useEffect, useState } from "react";
import type { MapEvent } from "../lib/api.ts";
import { applyMapEvent, type LiveMap } from "../lib/live.ts";
import { Link, messageOf, useShell } from "./context.tsx";
import { Page, plural, ScriptedTag, Trouble, WhoDecides } from "./parts.tsx";

/** Shows a site being explored, page by page, and then the flows that were found. */
export function MapScreen({ id }: { id: string }) {
  const { api } = useShell();
  const [map, setMap] = useState<LiveMap | null>(null);
  const [stopped, setStopped] = useState(false);
  const [end, setEnd] = useState<{ error: string | null } | null>(null);

  useEffect(() => {
    setMap(null);
    setEnd(null);
    try {
      return api.watch(id, {
        event: (event) => setMap((state) => applyMapEvent(state, event as MapEvent)),
        end: (error) => setEnd({ error }),
      });
    } catch (error) {
      setEnd({ error: messageOf(error) });
    }
  }, [api, id]);

  if (stopped && end?.error) return <Page><Trouble title="Stopped" message="No flows were saved." /></Page>;
  if (end?.error) return <Page><Trouble message={end.error} back="Change the address" /></Page>;
  const shown = map?.pages[map.at];
  const origin = map ? new URL(map.origin).host : "";
  return (
    <Page crumbs={map && <span>{map.name}</span>}>
      <section className="stage-band">
        <div className="live-head">
          <div>
            {map && <ScriptedTag ai={map.ai} />}
            <h1>{map?.flows ? `Found ${plural(map.flows.length, "flow")} in ${map.name}` : map ? `Exploring ${map.name}` : "Starting the browser"}</h1>
            <p role="status">
              {map?.flows
                ? `Read ${plural(map.pages.length, "page")}. No form was submitted.`
                : map?.naming
                  ? `Read ${plural(map.pages.length, "page")}. Working out what people do here…`
                  : "Following links and pressing safe buttons. Forms are read, never submitted."}
            </p>
          </div>
          {map?.flows ? (
            <Link to={{ screen: "app", id: map.appId }} className="button">
              Choose what to test
            </Link>
          ) : (
            <button type="button" className="button dark" disabled={stopped} onClick={() => {
              setStopped(true);
              void api.stop(id);
            }}>
              {stopped ? "Stopping…" : "Stop"}
            </button>
          )}
        </div>
        <div className="mapping">
          <div className={`window desktop${map && !map.flows ? " busy" : ""}`}>
            <p className="address-bar">{shown ? origin + shown.path : origin}</p>
            <div className="screen">{shown && <img src={shown.picture} alt={`Page: ${shown.title}`} />}</div>
          </div>
          {map?.flows ? (
            <ol className="found" aria-label="Flows found">
              {map.flows.map((flow) => (
                <li key={flow.id}>
                  <h2>{flow.name}</h2>
                  <p>{flow.steps.join(", then ").replace(/, then (\w)/g, (_, letter: string) => `, then ${letter.toLowerCase()}`)}</p>
                </li>
              ))}
            </ol>
          ) : (
            <ol className="pages" aria-label="Pages read so far">
              {map?.pages.map((page, index) => (
                <li key={page.path} aria-current={index === map.at || undefined}>
                  <img src={page.picture} alt="" />
                  <span>{page.path}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
        {map && <WhoDecides ai={map.ai} />}
      </section>
    </Page>
  );
}
