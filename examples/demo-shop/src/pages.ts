import { euros, products, type Product } from "./products.ts";
import { totalOf, type Cart } from "./server.ts";

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const styles = `
:root{--ink:#24302a;--paper:#f7f5ee;--leaf:#2f5d47;--line:#d9d5c7}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 Georgia,serif;color:var(--ink);background:var(--paper)}
header{display:flex;justify-content:space-between;align-items:center;padding:16px 24px;border-bottom:1px solid var(--line)}
header a{color:inherit;text-decoration:none}.brand{font-size:22px;font-weight:700}
main{max-width:920px;margin:0 auto;padding:24px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:20px;padding:0;list-style:none}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px}.card h2{font-size:18px;margin:10px 0 2px}
.tin{height:120px;border-radius:6px}.big{height:260px;margin-bottom:16px}
button,.button{display:inline-block;font:inherit;background:var(--leaf);color:#fff;border:0;border-radius:6px;padding:10px 16px;cursor:pointer;text-decoration:none}
button.small{padding:4px 12px}input{font:inherit;padding:9px;border:1px solid #a9a693;border-radius:6px;width:100%}
label{display:block;margin:0 0 12px}form.search{display:flex;gap:8px;max-width:420px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px 4px;border-bottom:1px solid var(--line)}
form.checkout{max-width:460px}`;

const layout = (count: number, title: string, body: string, script = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | Fern &amp; Kettle</title><style>${styles}</style></head><body>
<header><a class="brand" href="/">Fern &amp; Kettle</a><nav><a href="/cart">Cart (<span id="count">${count}</span>)</a></nav></header>
<main>${body}</main>
<script>
const post=(url,data)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
${script}
</script></body></html>`;

const addScript = `
for(const b of document.querySelectorAll('[data-add]'))b.addEventListener('click',async()=>{
  const res=await post('/api/cart',{id:b.dataset.add,quantity:1});
  if(!res.ok)return;
  const count=document.querySelector('#count');count.textContent=Number(count.textContent)+1;
  document.querySelector('#status').textContent=b.dataset.name+' is in your cart.';
});`;

export function listPage(count: number, query: string) {
  const found = products.filter((p) => `${p.name} ${p.blurb}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = found.map((p) => `<li class="card"><div class="tin" style="background:${p.color}"></div>
<h2><a href="/tea/${p.id}">${esc(p.name)}</a></h2><p>${euros(p.price)}</p>
<button type="button" data-add="${p.id}" data-name="${esc(p.name)}">Add to cart</button></li>`).join("");
  return layout(count, "Loose leaf tea", `<h1>${query ? `Results for “${esc(query)}”` : "Loose leaf tea"}</h1>
<form class="search" action="/" role="search"><input name="q" aria-label="Search teas" value="${esc(query)}"><button>Search</button></form>
<p id="status" role="status"></p>${found.length ? `<ul class="grid">${cards}</ul>` : "<p>No teas match your search.</p>"}`, addScript);
}

export function productPage(count: number, p: Product) {
  return layout(count, p.name, `<div class="tin big" style="background:${p.color}"></div><h1>${esc(p.name)}</h1>
<p>${esc(p.blurb)}</p><p>${euros(p.price)} for 100 g</p>
<button type="button" data-add="${p.id}" data-name="${esc(p.name)}">Add to cart</button>
<p id="status" role="status"></p><p><a href="/">Back to all teas</a></p>`, addScript);
}

export function cartPage(count: number, cart: Cart) {
  if (!count) return layout(count, "Your cart", `<h1>Your cart</h1><p>Your cart is empty.</p><p><a href="/">Browse teas</a></p>`);
  const rows = [...cart].map(([id, quantity]) => {
    const p = products.find((item) => item.id === id)!;
    return `<tr><td>${esc(p.name)}</td><td>${quantity}
<button class="small" data-id="${id}" data-change="-1" aria-label="One less ${esc(p.name)}">−</button>
<button class="small" data-id="${id}" data-change="1" aria-label="One more ${esc(p.name)}">+</button></td>
<td>${euros(p.price * quantity)}</td></tr>`;
  }).join("");
  return layout(count, "Your cart", `<h1>Your cart</h1><table><thead><tr><th>Tea</th><th>Quantity</th><th>Price</th></tr></thead>
<tbody>${rows}</tbody></table><p><strong>Total ${euros(totalOf(cart))}</strong></p><a class="button" href="/checkout">Go to checkout</a>`, `
for(const b of document.querySelectorAll('[data-change]'))b.addEventListener('click',async()=>{
  await post('/api/cart',{id:b.dataset.id,quantity:Number(b.dataset.change)});location.reload();
});`);
}

export function checkoutPage(count: number, cart: Cart) {
  return layout(count, "Checkout", `<h1>Checkout</h1><p>This is a demo shop. No real payment is taken.</p>
<form class="checkout"><label>Full name<input name="name" autocomplete="name" required></label>
<label>Email<input name="email" type="email" autocomplete="email" required></label>
<label>Street and number<input name="street" autocomplete="street-address" required></label>
<label>Postcode<input name="postcode" autocomplete="postal-code" required></label>
<label>City<input name="city" autocomplete="address-level2" required></label>
<label>Card number<input name="card" autocomplete="cc-number" inputmode="numeric" required></label>
<p><strong>Total ${euros(totalOf(cart))}</strong></p><button>Place order</button></form>`, `
document.querySelector('form.checkout').addEventListener('submit',async(event)=>{
  event.preventDefault();
  const {card,...details}=Object.fromEntries(new FormData(event.target));
  const res=await post('/api/orders',details);
  if(res.ok){const {id}=await res.json();location.href='/orders/'+id;}
});`);
}

export const orderPage = (count: number, id: string, order: { email: string; total: number }) =>
  layout(count, "Order confirmed", `<h1>Thank you, your order is confirmed</h1>
<p>Order number <strong>${esc(id)}</strong>, total ${euros(order.total)}.</p><p>We sent a receipt to ${esc(order.email)}.</p><p><a href="/">Back to all teas</a></p>`);

export const messagePage = (count: number, title: string, text: string) =>
  layout(count, title, `<h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Back to all teas</a></p>`);
