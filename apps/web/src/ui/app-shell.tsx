"use client";
import { useRouter } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { httpApi } from "../lib/http-api.ts";
import { ShellProvider, type Route } from "./context.tsx";

const href = (route: Route) => (route.screen === "home" ? "/" : `/${route.screen}s/${encodeURIComponent(route.id)}`);

/** Connects the screens to Next's router and to the server. */
export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const shell = useMemo(() => ({ api: httpApi, href, go: (route: Route) => router.push(href(route)) }), [router]);
  return <ShellProvider value={shell}>{children}</ShellProvider>;
}
