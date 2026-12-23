import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/schibsted-grotesk";
import "@fontsource-variable/spline-sans-mono";
import "../src/ui/styles.css";
import { recordedApi, type Recording } from "../src/lib/recorded-api.ts";
import { AppScreen } from "../src/ui/app.tsx";
import { ShellProvider, type Route } from "../src/ui/context.tsx";
import { HomeScreen } from "../src/ui/home.tsx";
import { MapScreen } from "../src/ui/map.tsx";
import { RunScreen } from "../src/ui/run.tsx";

const href = (route: Route) => (route.screen === "home" ? "#home" : `#${route.screen}-${route.id}`);
function read(): Route {
  const match = /^#(app|map|run)-([\w-]+)$/.exec(location.hash);
  return match ? { screen: match[1] as "app" | "map" | "run", id: match[2]! } : { screen: "home" };
}

/** The same screens as the app, with a recording instead of a server. */
function SharedDemo({ recording }: { recording: Recording }) {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => {
      setRoute(read());
      scrollTo(0, 0);
    };
    addEventListener("hashchange", onChange);
    return () => removeEventListener("hashchange", onChange);
  }, []);
  const shell = useMemo(() => ({ api: recordedApi(recording), href, go: (next: Route) => void (location.hash = href(next)) }), [recording]);
  return (
    <ShellProvider value={shell}>
      {route.screen === "home" ? <HomeScreen /> : route.screen === "app" ? <AppScreen id={route.id} /> : route.screen === "map" ? <MapScreen key={route.id} id={route.id} /> : <RunScreen key={route.id} id={route.id} />}
    </ShellProvider>
  );
}

const root = createRoot(document.getElementById("root")!);
fetch("recording.json")
  .then((response) => response.json())
  .then((recording: Recording) => root.render(<SharedDemo recording={recording} />))
  .catch(() => root.render(<p style={{ padding: 40 }}>The demo could not be loaded. Reload the page to try again.</p>));
