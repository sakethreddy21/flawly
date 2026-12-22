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
  /\b(place|confirm|submit|complete) (my |your |the )?(order|purchase|payment|booking)\b/i,
  /\b(pay|buy|purchase|donate|checkout now|book now|reserve now|transfer|withdraw|refund)\b/i,
  /\b(delete|erase|destroy|wipe|deactivate|terminate|revoke)\b/i,
  /\b(close|cancel) (my |your |the )?(account|order|subscription|plan|membership|booking)\b/i,
  /\b(send|publish|invite|subscribe|unsubscribe)\b/i,
  /(kaufen|bestellen|bezahlen|zahlungspflichtig|löschen|kündigen|stornieren|absenden|senden|überweisen)/i,
];
const REMOVE = /\b(remove|entfernen)\b/i;
const FROM_CART = /\b(cart|bag|basket|item|warenkorb|artikel)\b/i;
const ADD_TO_CART = /\badd to (cart|bag|basket)\b|in den warenkorb/i;

export function isRiskyName(name: string): boolean {
  if (ADD_TO_CART.test(name)) return false;
  if (REMOVE.test(name)) return !FROM_CART.test(name);
  return RISKY.some((pattern) => pattern.test(name));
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
  if (ADD_TO_CART.test(control.name)) return true;
  return control.role === "button" && !control.submits && !!control.name.trim() && whyRisky(control) === null;
}

/** Links that change something when opened, such as signing out. */
export const isRiskyLink = (name: string, url: string) =>
  isRiskyName(name) || /(log|sign)[-_ ]?(out|off)|abmelden|delete|unsubscribe/i.test(`${name} ${new URL(url).pathname}`);

export function sameOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
