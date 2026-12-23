import { createHash } from "node:crypto";
import type { Target } from "../schema/records.ts";

export interface SnapshotNode {
  role: string;
  name: string;
  ref: string;
}

/** Reads the controls out of Playwright's text outline of a page. */
export function parseSnapshot(snapshot: string): SnapshotNode[] {
  const nodes: SnapshotNode[] = [];
  for (const line of snapshot.split("\n")) {
    let text = line.trim().replace(/^- /, "");
    // Lines with special characters are wrapped in YAML single quotes.
    if (text.startsWith("'")) text = text.slice(1).replaceAll("''", "'");
    const match = /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]*\])*)(?:: (.+))?/.exec(text);
    const ref = match?.[3] ? /\[ref=(\w+)\]/.exec(match[3])?.[1] : undefined;
    if (!match || !ref) continue;
    nodes.push({ role: match[1]!, name: match[2] ? unquote(match[2]) : PLAIN.has(match[1]!) ? unquote(match[4] ?? "") : "", ref });
  }
  return nodes;
}

/** Elements without a label of their own. Their text is what tells them apart. */
const PLAIN = new Set(["generic", "paragraph", "listitem", "cell", "strong", "emphasis"]);

function unquote(text: string): string {
  if (!text.startsWith('"')) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(1, -1);
  }
}

export function describeRef(snapshot: string, ref: string): Target | null {
  const nodes = parseSnapshot(snapshot);
  const node = nodes.find((n) => n.ref === ref);
  if (!node) return null;
  const twins = nodes.filter((n) => n.role === node.role && n.name === node.name);
  return { role: node.role, name: node.name, nth: twins.indexOf(node) };
}

export function findTarget(snapshot: string, target: Target): string | null {
  const twins = parseSnapshot(snapshot).filter((n) => n.role === target.role && n.name === target.name);
  return twins[target.nth]?.ref ?? null;
}

/** The outline without references, which change even when the page does not. */
export const withoutRefs = (snapshot: string) => snapshot.replace(/ \[(ref=\w+|active|cursor=pointer)\]/g, "");

/** Splits an outline that was read with positions into the plain outline and the controls on screen. */
export function readBoxes(snapshot: string, height: number): { outline: string; onScreen: Set<number> } {
  const onScreen = new Set<number>();
  const lines = snapshot.split("\n").map((line, i) => {
    const box = / \[box=([^\]]*)\]/.exec(line);
    if (!box) {
      // Details such as a link's address belong to the line above.
      if (onScreen.has(i - 1)) onScreen.add(i);
      return line;
    }
    const [, y, , h] = box[1]!.split(",").map(Number) as [number, number, number, number];
    // Wrappers around the whole page say nothing about what is on screen.
    if (h > 0 && y < height && y + h > 0 && h < 2 * height) onScreen.add(i);
    return line.replace(box[0], "");
  });
  return { outline: lines.join("\n"), onScreen };
}

/** Cuts a long outline. What is on screen stays, then as much as fits from the top. */
export function shorten(outline: string, onScreen: Set<number>, limit: number): string {
  if (outline.length <= limit) return outline;
  const lines = outline.split("\n");
  const kept = new Set<number>();
  let size = 0;
  const keep = (i: number) => {
    if (kept.has(i) || size + lines[i]!.length + 1 > limit) return;
    kept.add(i);
    size += lines[i]!.length + 1;
  };
  for (const i of onScreen) keep(i);
  lines.forEach((_, i) => keep(i));
  const out: string[] = [];
  lines.forEach((line, i) => {
    if (kept.has(i)) out.push(line);
    else if (kept.has(i - 1) || i === 0) out.push("(part of the page is left out here; scroll to see more of it)");
  });
  return out.join("\n");
}

/**
 * A short print of what a page shows. Order numbers, dates and times differ on
 * every visit and are left out. When in doubt a number stays in: a print that
 * differs costs one look by the judge, a print that hides a wrong price costs a bug.
 */
export function pagePrint(outline: string): string {
  const steady = withoutRefs(outline)
    .split("\n")
    .filter((line) => !line.trim().startsWith("- /url:"))
    .join("\n")
    // The outline puts quotes around some values and not around others.
    .replace(/["'\\]/g, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/gi, "*")
    .replace(/\b\d{4}-\d\d-\d\d\b|\b\d{1,2}[./]\d{1,2}[./]\d{4}\b/g, "*")
    .replace(/\b\d{1,2}:\d\d(:\d\d)?( ?[ap]m)?\b/gi, "*")
    .replace(new RegExp(`\\b\\d{1,2}\\.? (${MONTHS})\\b\\.?( \\d{4})?|\\b(${MONTHS})\\b\\.? \\d{1,2},? \\d{4}`, "gi"), "*")
    .replace(/(\b(?:order|number|no\.?|nr\.?|id|ref|reference|invoice|ticket|confirmation|bestellung|bestellnummer|rechnung|nummer|#)[\s:#.]*(?:- (?:strong|text|generic|code|cell|emphasis|paragraph): )?)(?=[a-z-]*\d)[a-z0-9-]{4,}\b(?![.,]\d| ?[€$£¥])/gi, "$1*")
    // Mixed codes such as 3555c46a, and the number we put into test addresses. Not amounts such as 150EUR.
    .replace(/\b(?=[0-9a-f]*\d[a-f]+\d|[a-f]+\d+[a-f])[0-9a-f]{6,}\b|\bt\d{8}\b/gi, "*");
  return createHash("sha256").update(steady).digest("hex").slice(0, 16);
}
const MONTHS =
  "jan|january|januar|feb|february|februar|mar|march|märz|apr|april|may|mai|jun|june|juni|jul|july|juli|aug|august|sep|sept|september|oct|okt|october|oktober|nov|november|dec|dez|december|dezember";

/** The lines that appeared and disappeared between two outlines, for the judge. */
export function outlineChanges(before: string, after: string, most = 40): string[] {
  const clean = (text: string) => withoutRefs(text).split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("- /url:") && !/^- \w+( \[[^\]]*\])*:?$/.test(line));
  const [old, now] = [clean(before), clean(after)];
  const without = (lines: string[], others: string[]) => {
    const left = new Map<string, number>();
    for (const line of others) left.set(line, (left.get(line) ?? 0) + 1);
    return lines.filter((line) => {
      const count = left.get(line) ?? 0;
      if (count) left.set(line, count - 1);
      return !count;
    });
  };
  const list = (sign: string, lines: string[]) => [
    ...lines.slice(0, most).map((line) => `${sign} ${line.replace(/^- /, "").slice(0, 160)}`),
    ...(lines.length > most ? [`${sign} (${lines.length - most} more lines)`] : []),
  ];
  return [...list("gone:", without(old, now)), ...list("new:", without(now, old))];
}

export const mainHeading = (snapshot: string) =>
  /heading "((?:[^"\\]|\\.)*)" \[level=1\]/.exec(snapshot)?.[1] ?? "";

/** Hides ids and numbers so that /orders/ab12 and /orders/cd34 count as the same page. */
export const pathShape = (url: string) =>
  new URL(url).pathname.split("/").map((part) => (/\d/.test(part) ? "*" : part)).join("/");
export const textShape = (text: string) => text.replace(/\d+/g, "#");
