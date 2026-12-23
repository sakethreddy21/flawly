import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The fonts are built into the page, so a report works offline and can be sent as one folder. */
const font = (family: string, file: string) => {
  const data = readFileSync(fileURLToPath(import.meta.resolve(file))).toString("base64");
  return `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${data}) format("woff2");font-weight:300 900;font-display:block}`;
};

/**
 * The page is a photographer's contact sheet: every check is a strip of film,
 * and the frame with the flaw is circled in red grease pencil.
 */
export const styles = () => `
${font("Schibsted Grotesk", "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2")}
${font("Spline Sans Mono", "@fontsource-variable/spline-sans-mono/files/spline-sans-mono-latin-wght-normal.woff2")}
:root{color-scheme:light dark;--bg:#e8ebee;--panel:#fff;--ink:#14171c;--soft:#58616c;--line:#d3d8dd;--code:#f0f2f4;--film:#14171c;--film-ink:#eef0f2;--film-soft:#98a1ac;--film-line:#2b3038;--mark:#ffd21f;--good:#0f7a55;--warn:#8a5a00;--bad:#d42a18;--tool:#50569b;--pencil:#f03a24;--mono:"Spline Sans Mono",ui-monospace,monospace}
@media(prefers-color-scheme:dark){:root{--bg:#1c2026;--panel:#262b32;--ink:#eef0f2;--soft:#a3acb6;--line:#3a414a;--code:#1c2026;--film:#0e1013;--good:#5ccb9b;--warn:#e6b455;--bad:#ff8172;--tool:#a9b0f5}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Schibsted Grotesk",system-ui,sans-serif}
h1,h2,h3,h4,p,ul,ol{margin:0;padding:0}ul,ol{list-style:none}button{font:inherit;color:inherit;cursor:pointer}
:focus-visible{outline:3px solid var(--mark);outline-offset:2px;box-shadow:0 0 0 2px var(--film)}
.bar{background:var(--film);color:var(--film-ink)}.bar>div,main{max-width:1320px;margin:0 auto;padding:0 40px}
.bar>div{display:flex;align-items:center;gap:28px;min-height:64px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;font-size:21px;font-weight:800;letter-spacing:-.02em}.brand svg{width:26px;height:26px}
.meta{margin-left:auto;display:flex;flex-wrap:wrap;gap:4px 24px;color:var(--film-soft);font-size:14px}.meta b{color:var(--film-ink);font-weight:600}
main{padding-bottom:96px}
.verdict{display:flex;justify-content:space-between;align-items:end;gap:32px 56px;flex-wrap:wrap;padding:52px 0 36px}
h1{font-size:clamp(38px,5.4vw,68px);line-height:1;font-weight:800;letter-spacing:-.035em;text-wrap:balance;max-width:14em}
.verdict p{color:var(--soft);font-size:18px;margin-top:14px}
.tally{border-collapse:collapse;font-size:15px}.tally th{font-weight:600;text-align:left;padding:5px 24px 5px 0}.tally thead th{color:var(--soft);font-weight:500}.tally td{padding:5px 20px 5px 0;vertical-align:middle}
.badge{display:inline-flex;align-items:center;gap:7px;font-weight:700;font-size:14px;white-space:nowrap;color:var(--good)}.badge svg{width:16px;height:16px;flex:none}
.badge.flaky{color:var(--warn)}.badge.blocked{color:var(--bad)}.badge.error{color:var(--tool)}
a.badge{text-decoration:none}a.badge:hover{text-decoration:underline}
.issue{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.12fr);background:var(--panel);border-radius:20px;overflow:hidden;margin-bottom:24px}
.issue.plain{grid-template-columns:1fr}.issue .text{padding:34px 36px 36px}
.where{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;color:var(--soft);font-size:15px}.severity{background:var(--bad);color:var(--panel);font-weight:700;border-radius:6px;padding:2px 10px;text-transform:capitalize}.medium .severity,.low .severity{background:var(--warn)}
.issue h2{font-size:31px;line-height:1.12;letter-spacing:-.022em;font-weight:750;margin:16px 0 12px;text-wrap:balance}.issue h3{font-size:15px;font-weight:700;margin:24px 0 8px}
.evidence li,.problem{font:13.5px/1.55 var(--mono);overflow-wrap:anywhere}.evidence li{background:var(--code);border-radius:8px;padding:10px 14px;margin-bottom:6px}
.prompt pre{margin:0;font:13.5px/1.6 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--code);border-radius:8px;padding:14px;max-height:290px;overflow:auto}
.copy{margin-top:12px;border:0;background:var(--mark);color:#14171c;font-weight:700;border-radius:10px;padding:12px 22px}.copy:hover{background:#ffdd55}
.shot{background:var(--film);color:var(--film-ink);display:grid;align-content:center;justify-items:center;gap:16px;padding:34px;border:0;text-align:left;font:inherit;min-width:0}
.shot .frame{max-height:560px}.shot .caption{color:var(--film-soft);font-size:15px}.shot .caption b{color:var(--film-ink)}
.frame{position:relative;display:block;width:fit-content;max-width:100%}.frame img{display:block;max-width:100%;max-height:inherit;border-radius:6px}
.ring{position:absolute;overflow:visible;color:var(--pencil);pointer-events:none}.ring path{fill:none;stroke:currentColor;stroke-width:5;stroke-linecap:round;vector-effect:non-scaling-stroke}.ring path+path{stroke-width:2.5;opacity:.7}
.sheet-title{font-size:26px;letter-spacing:-.02em;font-weight:750;margin:56px 0 18px}
.flow{margin-bottom:34px;scroll-margin-top:20px}.flow h3{font-size:20px;font-weight:700;letter-spacing:-.01em}.flow>p{color:var(--soft);margin:2px 0 12px}
.strip{display:grid;grid-template-columns:172px minmax(0,1fr);background:var(--film);color:var(--film-ink);margin-bottom:3px;scroll-margin-top:20px}.strip:first-of-type{border-radius:14px 14px 0 0}.strip:last-of-type{border-radius:0 0 14px 14px}.strip:only-of-type{border-radius:14px}
.strip>div{padding:18px 8px 16px 20px}.strip .device{font-weight:700;font-size:16px}.strip .badge{color:#5ccb9b}.strip .badge.blocked{color:#ff7a68}.strip .badge.flaky{color:#e6b455}.strip .badge.error{color:#a9b0f5}
.strip .summary{font-size:13px;color:var(--film-soft);line-height:1.4;margin-top:6px}
.tries{display:flex;flex-direction:column;gap:2px;align-items:start;margin-top:8px}.tries button{background:none;border:0;padding:2px 0;color:var(--film-ink);font-size:13px;text-decoration:underline;text-underline-offset:3px}
.film{display:flex;flex-wrap:wrap;gap:10px;padding:18px 20px 14px 12px}
.film button{flex:none;border:0;background:none;padding:0;color:var(--film-soft);font:12px/1 var(--mono);text-align:left}.film .frame img{height:100px;width:auto;border-radius:3px;transition:filter .15s}.film button:hover img{filter:brightness(1.12)}.film span.no{display:block;padding:8px 0 4px}.film .trouble{color:#ff7a68}
.film .ring path{stroke-width:3.5}.film .ring path+path{stroke-width:1.5}
dialog{border:0;padding:0;background:var(--film);color:var(--film-ink);border-radius:20px;width:min(1320px,94vw);max-width:none;height:min(820px,90vh);max-height:none}dialog::backdrop{background:#0b0d10cc}
dialog[open]{display:grid;grid-template-columns:minmax(0,1fr) 380px;grid-template-rows:minmax(0,1fr)}
.viewer{display:grid;grid-template-rows:minmax(0,1fr) auto;min-width:0}.screen{display:grid;place-items:center;padding:28px;min-height:0}.screen .frame{max-height:min(680px,72vh)}.screen video{max-width:100%;max-height:min(680px,72vh);border-radius:6px}
.controls{display:flex;gap:10px;align-items:center;padding:0 28px 24px}.controls button,.close{border:0;border-radius:10px;background:var(--film-line);color:var(--film-ink);font-weight:600;padding:10px 18px}.controls button:hover,.close:hover{background:#3b424c}.controls .count{color:var(--film-soft);margin:0 auto 0 8px;font-variant-numeric:tabular-nums}
.log{border-left:1px solid var(--film-line);display:flex;flex-direction:column;min-height:0}.log header{display:flex;justify-content:space-between;gap:12px;align-items:start;padding:24px 20px 16px 24px}.log h2{font-size:19px;line-height:1.25}.log header p{color:var(--film-soft);font-size:14px}
.log ol{overflow-y:auto;padding:0 14px 20px}.log li button{display:grid;grid-template-columns:26px minmax(0,1fr);width:100%;text-align:left;border:0;background:none;border-radius:10px;padding:10px;font-size:15px;line-height:1.4}
.log li .no{font:13px/1.6 var(--mono);color:var(--film-soft)}.log li .action{font-weight:600;overflow-wrap:anywhere}.log li .more{display:none;color:var(--film-soft);font-size:14px;margin-top:4px}.log li [aria-current]{background:var(--film-line)}.log li [aria-current] .more{display:grid;gap:8px}
.log li button:hover{background:#20242a}.log code{font:13px var(--mono);color:var(--mark)}.log .trouble .action,.log .trouble .no{color:#ff7a68}.log .problem{color:#ffb3a8;font-size:12.5px}
@media(max-width:900px){.bar>div,main{padding:0 18px}.meta{margin:0 0 14px}.issue{grid-template-columns:1fr}.issue .text{padding:24px 20px}.issue h2{font-size:26px}.shot{padding:22px;order:-1}.strip{grid-template-columns:1fr}.strip>div{padding-bottom:0}.film{padding-left:20px;flex-wrap:nowrap;overflow-x:auto;scrollbar-color:#444b55 transparent}
dialog[open]{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr)}dialog{height:94vh}.screen{padding:14px}.screen .frame,.screen video{max-height:44vh}.controls{padding:0 14px 12px;flex-wrap:wrap}.log{border:0;border-top:1px solid var(--film-line)}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
`;
