"use client";
import { useEffect, useState, type ReactNode } from "react";
import { PRODUCT } from "@flawly/core/product";
import { label, tone } from "@flawly/core/summary";
import type { Box, Result, Step } from "@flawly/core";
import type { Ai } from "../lib/api.ts";
import type { LiveStep } from "../lib/live.ts";
import { Link, useShell } from "./context.tsx";

export const Logo = () => (
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="#ffd21f" />
    <path d="M18.23 7.07A9.2 9.2 0 1 0 24.93 13.77" fill="none" stroke="#14171c" strokeWidth="3.2" strokeLinecap="round" />
    <circle cx="22.5" cy="9.5" r="2.3" fill="#e0301e" />
  </svg>
);

export function Page({ children, crumbs }: { children: ReactNode; crumbs?: ReactNode }) {
  const { api } = useShell();
  return (
    <>
      <header className="bar">
        <div>
          <Link to={{ screen: "home" }} className="brand">
            <Logo />
            {PRODUCT.name}
          </Link>
          <nav aria-label="You are here">{crumbs}</nav>
          {api.recorded && <p className="recorded">Recorded demo</p>}
        </div>
      </header>
      {children}
    </>
  );
}

type Tone = Result["status"];
const ICON: Record<Tone, string> = { pass: "M2.5 8.5 6.5 12.5 13.5 4", blocked: "M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5", flaky: "M1.5 9C4 3 6.5 3 8 8S12 13 14.5 7", error: "M3 8H13" };

export const Mark = ({ tone: kind }: { tone: Tone }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <path d={ICON[kind]} />
  </svg>
);

export const Badge = ({ result, children }: { result: Pick<Result, "status" | "stoppedBy">; children?: ReactNode }) => (
  <span className={`badge ${tone(result)}`}>
    <Mark tone={tone(result)} />
    {children ?? label(result)}
  </span>
);

/** A circle drawn by hand around a control. */
export function Ring({ box }: { box: Box }) {
  const [dx, dy] = [Math.max(0.025, box.width * 0.07), Math.max(0.03, box.height * 0.5)];
  return (
    <svg className="ring" style={{ left: share(box.x - dx), top: share(box.y - dy), width: share(box.width + 2 * dx), height: share(box.height + 2 * dy) }} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path pathLength="1" d="M70 5C40-3 6 8 2 42-2 80 26 99 56 97 88 95 102 70 98 42 94 14 62 0 30 8" />
      <path pathLength="1" d="M66 8C38 0 9 14 5 45 2 78 30 95 58 93" />
    </svg>
  );
}
export const share = (part: number) => `${(part * 100).toFixed(2)}%`;

const VERB = { click: "Click", fill: "Fill in", select: "Choose in", press: "Press a key in", scroll: "Scroll", goto: "Open", back: "Go back", wait: "Wait", look: "Look at the page" } as const;
export const describe = (step: Pick<Step | LiveStep, "action" | "target">) =>
  `${VERB[step.action]}${step.target ? ` “${step.target.name || step.target.role}”` : step.action === "goto" ? " the page" : ""}`;

export const isTrouble = (step: Pick<Step, "problems" | "outcome">) => step.problems.length > 0 || step.outcome === "failed" || step.outcome === "refused";

export const ScriptedTag = ({ ai }: { ai: Ai }) => (ai === "scripted" ? <span className="tag">Scripted demo AI</span> : null);

/** Says in plain words who made the decisions, because a scripted run says nothing about Claude. */
export const WhoDecides = ({ ai }: { ai: Ai }) =>
  ai === "scripted" ? (
    <p className="honest">
      <b>Scripted demo AI.</b> It is not Claude: the decisions and explanations were prepared for this sample shop. The browser, the clicks and the errors are real.
    </p>
  ) : null;

export const ErrorNote = ({ children }: { children: ReactNode }) => (
  <p className="error-note" role="alert">
    {children}
  </p>
);

/** For whole-screen problems, with a way out. */
export const Trouble = ({ message, title = "That didn’t work", back = "Back to all apps" }: { message: string; title?: string; back?: string }) => (
  <main className="trouble-page">
    <h1>{title}</h1>
    <p>{message}</p>
    <Link to={{ screen: "home" }} className="button">
      {back}
    </Link>
  </main>
);

export function CopyButton({ text, children }: { text: string; children: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2_500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () => navigator.clipboard.writeText(text).then(() => setState("copied"), () => setState("failed"));
  return (
    <button type="button" className="button" onClick={copy}>
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy. Select the text instead" : children}
    </button>
  );
}

export function When({ at }: { at: string }) {
  // The server doesn't know the viewer's time zone, so the time is filled in on the page.
  const [text, setText] = useState("");
  useEffect(() => setText(new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })), [at]);
  return <time dateTime={at}>{text}</time>;
}

export const dollars = (amount: number) => `$${amount.toFixed(2)}`;
export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
