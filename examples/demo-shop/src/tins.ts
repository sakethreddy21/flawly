import type { Product } from "./products.ts";

/** Each tea has its own drawn tin: a lid, a body and a repeating picture. */
const looks: Record<string, { back: string; tin: string; lid: string; art: string }> = {
  "smoky-pine": {
    back: "#c9d8c0", tin: "#27523d", lid: "#173a2a",
    art: [[30, 128, 1], [70, 118, 1.35], [112, 128, 1], [50, 158, 0.8], [92, 156, 0.9]]
      .map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})" fill="#8fb98a"><path d="M0-22 9-6H-9Z"/><path d="M0-12 12 6H-12Z"/><path d="M-2 6h4v7h-4z" fill="#e8dcb8"/></g>`).join(""),
  },
  "first-frost": {
    back: "#cfe3ee", tin: "#2f6d92", lid: "#1c4a68",
    art: [[36, 112, 1], [104, 116, 1], [70, 144, 1.3], [32, 160, 0.7], [110, 160, 0.7]]
      .map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})" stroke="#e9f6fd" stroke-width="2.2" stroke-linecap="round">${[0, 60, 120].map((a) => `<path transform="rotate(${a})" d="M0-13V13M-4-10 0-6 4-10M-4 10 0 6 4 10" fill="none"/>`).join("")}</g>`).join(""),
  },
  "orchard-rooibos": {
    back: "#f3cdb4", tin: "#b8472a", lid: "#822c17",
    art: [[36, 116, 1], [104, 116, 1], [70, 140, 1.25], [34, 158, 0.8], [108, 158, 0.8]]
      .map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0-7C-6-13-14-8-13 1-12 9-5 14 0 11 5 14 12 9 13 1 14-8 6-13 0-7Z" fill="#ffc38a"/><path d="M0-8C0-13 2-16 5-18" stroke="#5d1f10" stroke-width="2" fill="none"/><path d="M3-13c4-5 9-4 11-3-2 4-7 6-11 3Z" fill="#dfe08a"/></g>`).join(""),
  },
  "quiet-jasmine": {
    back: "#efe3a6", tin: "#d3a526", lid: "#94700f",
    art: [[36, 114, 1], [104, 114, 1], [70, 138, 1.25], [34, 160, 0.8], [108, 160, 0.8]]
      .map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})">${[0, 72, 144, 216, 288].map((a) => `<ellipse transform="rotate(${a})" cy="-8" rx="5" ry="8" fill="#fffdf0"/>`).join("")}<circle r="3.4" fill="#7c8a35"/></g>`).join(""),
  },
};

export const backdrop = (p: Product) => looks[p.id]?.back ?? p.color;

export function tin(p: Product): string {
  const look = looks[p.id] ?? { tin: p.color, lid: "#333", art: "" };
  const [first = "", second = ""] = p.name.split(" ");
  return `<svg class="tin" viewBox="0 0 140 200" aria-hidden="true">
<ellipse cx="70" cy="192" rx="62" ry="6" fill="#000" opacity=".13"/>
<rect x="10" y="30" width="120" height="162" rx="9" fill="${look.tin}"/>${look.art}
<rect x="10" y="30" width="16" height="162" rx="8" fill="#fff" opacity=".12"/><rect x="112" y="30" width="18" height="162" rx="8" fill="#000" opacity=".13"/>
<rect x="5" y="8" width="130" height="28" rx="7" fill="${look.lid}"/><rect x="5" y="8" width="130" height="7" rx="3.5" fill="#fff" opacity=".16"/>
<rect x="10" y="50" width="120" height="44" fill="#fffdf6"/><text x="70" y="69" text-anchor="middle" class="tin-name" fill="${look.lid}">${first}</text><text x="70" y="86" text-anchor="middle" class="tin-name" fill="${look.lid}">${second}</text>
<text x="70" y="183" text-anchor="middle" class="tin-weight" fill="#fffdf6">100 g</text></svg>`;
}
