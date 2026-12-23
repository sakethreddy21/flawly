"use client";
import { createContext, use, useCallback, useEffect, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import type { Api } from "../lib/api.ts";

export type Route = { screen: "home" } | { screen: "app" | "map" | "run"; id: string };

export interface Shell {
  api: Api;
  href: (route: Route) => string;
  go: (route: Route) => void;
}

const ShellContext = createContext<Shell | null>(null);
export const ShellProvider = ({ value, children }: { value: Shell; children: ReactNode }) => <ShellContext value={value}>{children}</ShellContext>;

export function useShell(): Shell {
  const shell = use(ShellContext);
  if (!shell) throw new Error("This screen needs a ShellProvider");
  return shell;
}

export function Link({ to, ...rest }: { to: Route } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const { href, go } = useShell();
  return (
    <a
      {...rest}
      href={href(to)}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
        event.preventDefault();
        go(to);
      }}
    />
  );
}

/** Loads data for a screen. `reload` keeps the old data on screen until the new data is there. */
export function useLoad<T>(load: () => Promise<T>, key: string): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null });
  const latest = useRef(load);
  latest.current = load;
  const reload = useCallback(async () => {
    try {
      const data = await latest.current();
      setState({ key, data, error: null });
    } catch (error) {
      setState({ key, data: null, error: messageOf(error) });
    }
  }, [key]);
  useEffect(() => void reload(), [reload]);
  const current = state.key === key ? state : { data: null, error: null };
  return { data: current.data, error: current.error, reload };
}

/** Looks again every moment while something is going on, so that the screen notices when it ends. */
export function useRefresh(active: boolean, reload: () => Promise<void>) {
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void reload(), 1_500);
    return () => clearInterval(timer);
  }, [active, reload]);
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
