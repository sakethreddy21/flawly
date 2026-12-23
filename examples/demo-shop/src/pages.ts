import { euros, products, type Product } from "./products.ts";
import { totalOf, type Cart } from "./server.ts";
import { backdrop, tin } from "./tins.ts";

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const styles = `
@font-face{font-family:"Young Serif";src:url(/fonts/young-serif.woff2) format("woff2");font-display:block}
@font-face{font-family:Figtree;src:url(/fonts/figtree.woff2) format("woff2");font-weight:300 900;font-display:block}
:root{--ink:#17382b;--soft:#567064;--page:#eef3ec;--card:#fff;--leaf:#1f5a41;--line:#cfdbd0}
*{box-sizing:border-box}body{margin:0;font:16px/1.5 Figtree,sans-serif;color:var(--ink);background:var(--page)}
main a{color:var(--leaf)}h1,h2,.brand,.tin-name{font-family:"Young Serif",serif;font-weight:400}h1{font-size:44px;line-height:1.1;margin:0 0 10px;letter-spacing:-.01em}
.tin-name{font-size:17px}.tin-weight{font:600 9px Figtree,sans-serif;letter-spacing:.04em}
header{display:flex;justify-content:space-between;align-items:center;padding:18px 40px;background:var(--ink);color:#fff}
header a{color:inherit;text-decoration:none}.brand{font-size:24px}header nav a{display:block;border:1.5px solid #ffffff59;border-radius:99px;padding:7px 18px;font-weight:600}
main{max-width:1200px;margin:0 auto;padding:36px 40px}.lead{color:var(--soft);font-size:18px;margin:0}
.top{display:flex;justify-content:space-between;align-items:end;gap:24px;flex-wrap:wrap}
.status{min-height:24px;margin:14px 0;font-weight:600;color:var(--leaf)}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,280px));gap:20px;padding:0;margin:0;list-style:none}
.card{background:var(--card);border-radius:18px;overflow:hidden}.card .info{padding:16px 18px 18px}.card h2{font-size:21px;line-height:1.2;margin:0}.card a{color:inherit;text-decoration:none}
.card p{margin:2px 0 14px;color:var(--soft)}.card button{width:100%}
.shelf{display:grid;place-items:end center;height:270px;padding:0 0 18px}.shelf .tin{height:220px}
.product{display:grid;grid-template-columns:1fr 1fr;gap:56px;align-items:center}.product .shelf{height:520px;border-radius:24px;place-items:center;padding:0}.product .shelf .tin{height:400px}.product p{font-size:18px}.price{font-weight:700}
button,.button{display:inline-block;font:inherit;font-weight:600;background:var(--leaf);color:#fff;border:0;border-radius:99px;padding:11px 22px;cursor:pointer;text-decoration:none}
button.small{margin-left:6px;padding:0;width:32px;height:32px;background:var(--page);color:var(--ink)}
input{font:inherit;padding:11px 14px;border:1.5px solid var(--line);border-radius:12px;width:100%;background:#fff;color:inherit}input:focus{outline:3px solid #8fc3a5;border-color:var(--leaf)}
label{display:block;font-weight:600;font-size:15px}label input{font-weight:400;font-size:16px;margin-top:4px}form.search{position:relative;display:flex;gap:8px;width:360px}
.suggest{position:absolute;z-index:2;top:calc(100% + 6px);left:0;right:0;margin:0;padding:6px;list-style:none;background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:0 14px 30px #17382b26}.suggest:empty{display:none}.suggest a{display:block;padding:9px 12px;border-radius:9px;text-decoration:none;font-weight:600}.suggest a:hover{background:var(--page)}
.panel{background:var(--card);border-radius:18px;padding:26px 28px}.panel h2{font-size:22px;margin:0 0 12px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:14px 4px;border-bottom:1px solid var(--line)}td:last-child,th:last-child{text-align:right}thead th{font-size:14px;color:var(--soft)}
.item{display:flex;align-items:center;gap:16px;font-weight:600}.item .thumb{width:56px;height:64px;border-radius:10px;display:grid;place-items:center}.item .tin{height:52px}
.total{display:flex;justify-content:space-between;font-size:20px;margin:18px 0}.cart{max-width:760px}
.split{display:grid;grid-template-columns:1.5fr 1fr;gap:24px;align-items:start;margin-top:22px}form.checkout{display:grid;grid-template-columns:1fr 1fr;gap:16px}form.checkout .wide{grid-column:1/-1}form.checkout button{grid-column:1/-1;padding:14px;font-size:17px}
@media(max-width:760px){header{padding:14px 18px}main{padding:22px 18px}h1{font-size:34px}.grid{grid-template-columns:1fr 1fr;gap:12px}.shelf{height:170px;padding-bottom:12px}.shelf .tin{height:140px}
.card .info{padding:12px}.card h2{font-size:18px}.card button{padding:10px 4px}form.search{width:100%}.product,.split{grid-template-columns:1fr;gap:20px}.product .shelf{height:300px}.product .shelf .tin{height:240px}.split aside{order:-1}.panel{padding:18px}.split aside .items{display:none}.split aside .total{margin:0}.split{gap:12px;margin-top:14px}form.checkout{gap:11px}.item .thumb{display:none}}`;

const layout = (count: number, title: string, body: string, script = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | Fern &amp; Kettle</title><style>${styles}</style></head><body>
<header><a class="brand" href="/">Fern &amp; Kettle</a><nav><a href="/cart">Cart (<span id="count">${count}</span>)</a></nav></header>
<main>${body}</main>
<script>
const post=(url,data)=>fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
${script}
</script></body></html>`;

const shelf = (p: Product, className = "shelf") => `<div class="${className}" style="background:${backdrop(p)}">${tin(p)}</div>`;

const suggestScript = `
const teas=${JSON.stringify(products.map((p) => [p.id, p.name]))};
const suggest=document.querySelector('.suggest'),field=document.querySelector('.search input');
field.addEventListener('input',()=>{
  const word=field.value.trim().toLowerCase();
  suggest.replaceChildren(...teas.filter(([,name])=>word&&name.toLowerCase().includes(word)).map(([id,name])=>{
    const item=document.createElement('li'),link=document.createElement('a');
    link.href='/tea/'+id;link.textContent=name;item.append(link);return item;
  }));
});`;

const addScript = `
for(const b of document.querySelectorAll('[data-add]'))b.addEventListener('click',async()=>{
  const res=await post('/api/cart',{id:b.dataset.add,quantity:1});
  if(!res.ok)return;
  const count=document.querySelector('#count');count.textContent=Number(count.textContent)+1;
  document.querySelector('#status').textContent=b.dataset.name+' is in your cart.';
});`;

export function listPage(count: number, query: string, coverSearch = false) {
  const found = products.filter((p) => `${p.name} ${p.blurb}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = found.map((p) => `<li class="card">${shelf(p)}<div class="info">
<h2><a href="/tea/${p.id}">${esc(p.name)}</a></h2><p>${euros(p.price)}</p>
<button type="button" data-add="${p.id}" data-name="${esc(p.name)}">Add to cart</button></div></li>`).join("");
  return layout(count, "Loose leaf tea", `<div class="top"><div><h1>${query ? `Results for “${esc(query)}”` : "Loose leaf tea"}</h1><p class="lead">Small batches, blended in our own kitchen.</p></div>
<form class="search" action="/" role="search"><input name="q" aria-label="Search teas" value="${esc(query)}"><button>Search</button><ul class="suggest" aria-label="Suggestions"></ul></form></div>${coverSearch ? "<style>@media(max-width:760px){.suggest{top:0}}</style>" : ""}
<p id="status" class="status" role="status"></p>${found.length ? `<ul class="grid">${cards}</ul>` : "<p>No teas match your search.</p>"}`, addScript + suggestScript);
}

export function productPage(count: number, p: Product) {
  return layout(count, p.name, `<div class="product">${shelf(p)}<div><h1>${esc(p.name)}</h1>
<p>${esc(p.blurb)}</p><p class="price">${euros(p.price)} for 100 g</p>
<button type="button" data-add="${p.id}" data-name="${esc(p.name)}">Add to cart</button>
<p id="status" class="status" role="status"></p><p><a href="/">Back to all teas</a></p></div></div>`, addScript);
}

export function cartPage(count: number, cart: Cart) {
  if (!count) return layout(count, "Your cart", `<h1>Your cart</h1><p>Your cart is empty.</p><p><a href="/">Browse teas</a></p>`);
  const rows = [...cart].map(([id, quantity]) => {
    const p = products.find((item) => item.id === id)!;
    return `<tr><td><div class="item">${shelf(p, "thumb")}${esc(p.name)}</div></td><td>${quantity}
<button class="small" data-id="${id}" data-change="-1" aria-label="One less ${esc(p.name)}">−</button>
<button class="small" data-id="${id}" data-change="1" aria-label="One more ${esc(p.name)}">+</button></td>
<td>${euros(p.price * quantity)}</td></tr>`;
  }).join("");
  return layout(count, "Your cart", `<div class="cart"><h1>Your cart</h1><div class="panel"><table><thead><tr><th>Tea</th><th>Quantity</th><th>Price</th></tr></thead>
<tbody>${rows}</tbody></table><p class="total"><strong>Total</strong> <strong>${euros(totalOf(cart))}</strong></p><a class="button" href="/checkout">Go to checkout</a></div></div>`, `
for(const b of document.querySelectorAll('[data-change]'))b.addEventListener('click',async()=>{
  await post('/api/cart',{id:b.dataset.id,quantity:Number(b.dataset.change)});location.reload();
});`);
}

export function checkoutPage(count: number, cart: Cart) {
  const items = [...cart].map(([id, quantity]) => {
    const p = products.find((item) => item.id === id)!;
    return `<div class="item">${shelf(p, "thumb")}<span>${quantity} × ${esc(p.name)}</span></div>`;
  }).join("");
  return layout(count, "Checkout", `<h1>Checkout</h1><p class="lead">This is a demo shop. No real payment is taken.</p>
<div class="split"><form class="checkout panel"><label class="wide">Full name<input name="name" autocomplete="name" required></label>
<label class="wide">Email<input name="email" type="email" autocomplete="email" required></label>
<label class="wide">Street and number<input name="street" autocomplete="street-address" required></label>
<label>Postcode<input name="postcode" autocomplete="postal-code" required></label>
<label>City<input name="city" autocomplete="address-level2" required></label>
<label class="wide">Card number<input name="card" autocomplete="cc-number" inputmode="numeric" required></label>
<button>Place order</button></form>
<aside class="panel"><div class="items"><h2>Your order</h2>${items}</div><p class="total"><strong>Total</strong> <strong>${euros(totalOf(cart))}</strong></p></aside></div>`, `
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
