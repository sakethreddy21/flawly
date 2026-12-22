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
    const match = /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]*\])*)/.exec(text);
    const ref = match?.[3] ? /\[ref=(\w+)\]/.exec(match[3])?.[1] : undefined;
    if (!match || !ref) continue;
    nodes.push({ role: match[1]!, name: match[2] ? unquote(match[2]) : "", ref });
  }
  return nodes;
}

function unquote(text: string): string {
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

export const mainHeading = (snapshot: string) =>
  /heading "((?:[^"\\]|\\.)*)" \[level=1\]/.exec(snapshot)?.[1] ?? "";

/** Hides ids and numbers so that /orders/ab12 and /orders/cd34 count as the same page. */
export const pathShape = (url: string) =>
  new URL(url).pathname.split("/").map((part) => (/\d/.test(part) ? "*" : part)).join("/");
export const textShape = (text: string) => text.replace(/\d+/g, "#");
