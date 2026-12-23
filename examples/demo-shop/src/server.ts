import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { cartPage, checkoutPage, listPage, messagePage, orderPage, productPage } from "./pages.ts";
import { products } from "./products.ts";

const font = (file: string) => readFileSync(fileURLToPath(import.meta.resolve(file)));
const fonts: Record<string, Buffer> = {
  "/fonts/young-serif.woff2": font("@fontsource/young-serif/files/young-serif-latin-400-normal.woff2"),
  "/fonts/figtree.woff2": font("@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2"),
};

export type ShopMode = "working" | "broken";
/** Flaws that can be switched on one by one. No page, header or script reveals them. */
export interface ShopBugs {
  /** The order request fails on the server and the page stays silent. */
  checkout: boolean;
  /** On phones, the search suggestions lie on top of the search button. */
  phoneSearch: boolean;
}
export type Cart = Map<string, number>;

/**
 * A small tea shop with a fake payment. "broken" mode starts it with the
 * checkout bug. setBugs changes what is broken while the shop runs.
 */
export async function startShop(options: { mode: ShopMode; port?: number }) {
  const carts = new Map<string, Cart>();
  const orders = new Map<string, { email: string; total: number }>();
  let bugs: ShopBugs = { checkout: options.mode === "broken", phoneSearch: false };

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      console.error(error);
      if (!res.headersSent) send(res, 500, "text/plain", "Server error");
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://shop.local");
    const cart = cartFor(req, res);
    const count = [...cart.values()].reduce((sum, n) => sum + n, 0);
    const route = `${req.method} ${url.pathname}`;

    if (route === "GET /") return html(res, listPage(count, url.searchParams.get("q") ?? "", bugs.phoneSearch));
    if (route === "GET /cart") return html(res, cartPage(count, cart));
    if (route === "GET /checkout") {
      return count ? html(res, checkoutPage(count, cart)) : redirect(res, "/cart");
    }
    if (route === "GET /favicon.ico") return send(res, 204, "text/plain", "");

    if (route === "POST /api/cart") {
      const { id, quantity } = await readJson(req);
      if (!products.some((p) => p.id === id) || !Number.isInteger(quantity)) {
        return json(res, 400, { error: "Unknown product or quantity" });
      }
      const next = (cart.get(id) ?? 0) + quantity;
      if (next > 0) cart.set(id, Math.min(next, 99));
      else cart.delete(id);
      return json(res, 200, { ok: true });
    }

    if (route === "POST /api/orders") {
      const order = await readJson(req);
      if (bugs.checkout) {
        return json(res, 500, { error: "Could not save order: column \"postcode\" does not exist" });
      }
      if (!count) return json(res, 400, { error: "The cart is empty" });
      const id = randomUUID().slice(0, 8);
      orders.set(id, { email: String(order.email ?? ""), total: totalOf(cart) });
      cart.clear();
      return json(res, 201, { id });
    }

    const fontFile = fonts[url.pathname];
    if (req.method === "GET" && fontFile) return send(res, 200, "font/woff2", fontFile);

    const product = products.find((p) => url.pathname === `/tea/${p.id}`);
    if (req.method === "GET" && product) return html(res, productPage(count, product));

    const orderId = /^\/orders\/([\w-]+)$/.exec(url.pathname)?.[1];
    const order = orderId ? orders.get(orderId) : undefined;
    if (req.method === "GET" && orderId && order) return html(res, orderPage(count, orderId, order));

    html(res, messagePage(count, "Page not found", "That page is not on our shelves."), 404);
  }

  function cartFor(req: IncomingMessage, res: ServerResponse): Cart {
    const known = /(?:^|;\s*)visitor=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    const existing = known ? carts.get(known) : undefined;
    if (existing) return existing;
    const id = randomUUID();
    const cart: Cart = new Map();
    carts.set(id, cart);
    res.setHeader("set-cookie", `visitor=${id}; Path=/; HttpOnly; SameSite=Lax`);
    return cart;
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "localhost", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    orders,
    setBugs: (next: ShopBugs) => {
      bugs = { ...next };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export function totalOf(cart: Cart): number {
  let total = 0;
  for (const [id, quantity] of cart) total += (products.find((p) => p.id === id)?.price ?? 0) * quantity;
  return total;
}

async function readJson(req: IncomingMessage): Promise<any> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 10_000) throw new Error("Request body is too large");
  }
  try {
    return JSON.parse(body) ?? {};
  } catch {
    return {};
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, { "content-type": typeof body === "string" ? `${type}; charset=utf-8` : type }).end(body);
}
const html = (res: ServerResponse, body: string, status = 200) => send(res, status, "text/html", body);
const json = (res: ServerResponse, status: number, body: unknown) =>
  send(res, status, "application/json", JSON.stringify(body));
const redirect = (res: ServerResponse, to: string) => void res.writeHead(303, { location: to }).end();
