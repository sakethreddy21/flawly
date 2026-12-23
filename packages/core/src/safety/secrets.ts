/**
 * Keeps real secret values away from Claude, logs and saved files. Claude
 * writes {{name}}; the real value is put in only when the browser types it.
 */
export class Secrets {
  #values = new Map<string, string>();

  constructor(names: Record<string, string> = {}, env: Record<string, string | undefined> = process.env) {
    for (const [name, variable] of Object.entries(names)) {
      const value = env[variable];
      if (!value) throw new Error(`The secret "${name}" needs the environment variable ${variable}`);
      this.#values.set(name, value);
    }
  }

  get names(): string[] {
    return [...this.#values.keys()];
  }

  reveal(text: string): string {
    return text.replace(/\{\{(\w+)\}\}/g, (whole, name) => this.#values.get(name) ?? whole);
  }

  /** Whether the text holds a placeholder that would be replaced by a real secret. */
  mentionedIn(text: string): boolean {
    return this.reveal(text) !== text;
  }

  redact(text: string): string {
    const longestFirst = [...this.#values].sort((a, b) => b[1].length - a[1].length);
    for (const [name, value] of longestFirst) {
      for (const form of new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)])) {
        text = text.replaceAll(form, `{{${name}}}`);
      }
    }
    return text;
  }
}
