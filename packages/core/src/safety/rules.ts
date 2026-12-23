/** Facts about a control, read from the page by code rather than reported by the AI. */
export interface ControlFacts {
  role: string;
  name: string;
  /** True when using the control would submit a form that is not a GET search. */
  submits: boolean;
  /** Label of the submit button of the surrounding form, if any. */
  submitLabel: string;
  /** The surrounding form asks for card or bank details. */
  paymentForm: boolean;
}

// Actions that spend money, destroy data, or reach other people. English and German.
const RISKY = [
  /^(re-?)?order$|\b(re-?)?order (now|again|this|it)\b/i,
  /\b(place|confirm|submit|complete|finish|finali[sz]e) (my |your |the |a )?(order|purchase|payment|booking|checkout|bid|bet)\b/i,
  /\b(pay|buy|purchase|donate|checkout now|book now|reserve now|transfer|withdraw|refund)\b/i,
  /^upgrade$|\bupgrade (to|now|my|your|plan|account)\b/i,
  /\b(start|activate|renew) (my |your |the |a |free )*(subscription|trial|plan|membership)\b/i,
  /\b(delete|erase|destroy|wipe|deactivate|terminate|revoke)\b/i,
  /\b(reset|clear|empty|drop) (my |your |the |all )*(everything|database|data|account|history|workspace|password)\b/i,
  /\b(close|cancel) (my |your |the )?(account|order|subscription|plan|membership|booking)\b/i,
  /\b(send|publish|invite|subscribe|unsubscribe)\b/i,
  /^post$|\bpost (a |my |your |the )?(comment|reply|review|message|ad|listing|job)\b/i,
  /((?<!ein)kaufen|bestellen|bezahlen|zahlungspflichtig|löschen|kündigen|stornieren|absenden|senden|überweisen|abonnieren|veröffentlichen|(?<!filter )zurücksetzen)/i,
  /(bestellung|kauf|abo|abonnement|vertrag|buchung|mitgliedschaft) (jetzt )?(aufgeben|abschicken|abschließen|abschliessen|bestätigen)|\bbuchen\b/i,
];
const REMOVE = /\b(remove|entfernen)\b/i;
const FROM_CART = /\bfrom (my |your |the )?(cart|bag|basket)\b|aus dem warenkorb|^\s*(remove item|artikel entfernen)\s*$/i;
/** Pages about a risky thing are not the thing itself. */
const ABOUT = /\b(refund|return|payment|purchase|cancellation|upgrade) (policy|policies|info|information|guide|history|methods|options|terms)\b/gi;
const ADD_TO_CART = /\badd to (cart|bag|basket)\b|in den warenkorb/gi;

export function isRiskyName(name: string): boolean {
  // "Add to cart" is harmless, but not what may stand beside it, as in "Add to cart and pay now".
  const rest = name.replace(ADD_TO_CART, " ").replace(ABOUT, " ");
  if (RISKY.some((pattern) => pattern.test(rest))) return true;
  return REMOVE.test(rest) && !FROM_CART.test(rest);
}

/** Returns why a control may not be used without test mode, or null when it may. */
export function whyRisky(control: ControlFacts): string | null {
  if (isRiskyName(control.name)) return `"${control.name}" may spend money, delete data or contact people`;
  if (!control.submits) return null;
  if (control.paymentForm) return "this would submit a form with payment details";
  if (isRiskyName(control.submitLabel)) return `this would submit the form behind "${control.submitLabel}"`;
  if (!control.submitLabel.trim()) return "this would submit a form through a button without a name";
  return null;
}

/** Mapping is stricter: it never submits a form, except to fill a cart. */
export function mayPressWhileMapping(control: ControlFacts): boolean {
  if (whyRisky(control) !== null) return false;
  if (control.name.search(ADD_TO_CART) >= 0) return true;
  return control.role === "button" && !control.submits && !!control.name.trim();
}

/** Links that change something when opened, such as signing out. */
export const isRiskyLink = (name: string, url: string) =>
  isRiskyName(name) || /(log|sign)[-_ ]?(out|off)|abmelden|delete|unsubscribe/i.test(`${name} ${new URL(url).pathname}`);

/** The same site in a wider sense, such as api.example.com for www.example.com. */
export function sameSite(url: string, origin: string): boolean {
  try {
    return siteOf(new URL(url).hostname) === siteOf(new URL(origin).hostname);
  } catch {
    return false;
  }
}
function siteOf(host: string): string {
  const parts = host.split(".");
  if (/^[\d.]+$|:/.test(host) || parts.length < 3) return host;
  // Addresses such as shop.example.co.uk belong to example.co.uk.
  return parts.slice(parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3 ? -3 : -2).join(".");
}

export function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
