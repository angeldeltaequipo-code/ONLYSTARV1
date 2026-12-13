/**
 * OnlyStar Pro · Mercado (etapa 1)
 * Worker independiente que atiende solo /mercado/*.
 * No toca el Worker ni las tablas existentes del sitio: usa tablas mk_*.
 *
 * Páginas:
 *   GET  /mercado                      catálogo (filtro ?cat= y búsqueda ?q=)
 *   GET  /mercado/s/:slug              página del servicio + formulario de pedido
 *   GET  /mercado/v/:handle            perfil del vendedor
 *   GET  /mercado/vender               formulario para publicar un servicio
 *   POST /mercado/vender               guarda vendedor + servicio (queda "pending")
 *   POST /mercado/pedido               crea el pedido y, si NOWPayments está configurado, la factura cripto
 *   GET  /mercado/pedido/:code         estado del pedido
 *   POST /mercado/ipn                  aviso de pago de NOWPayments (firma HMAC-SHA512)
 * Admin (Authorization: Bearer ADMIN_TOKEN):
 *   GET  /mercado/api/admin/pendientes
 *   POST /mercado/api/admin/servicios/:id/aprobar | /rechazar
 *   GET  /mercado/api/admin/pedidos
 *   POST /mercado/api/admin/pedidos/:code/estado   {status}
 */

export const CATEGORIES = {
  diseno:    { name: 'Diseño gráfico',        icon: '🎨', desc: 'Logos, branding, creativos para anuncios y banners' },
  clipping:  { name: 'Clipping',              icon: '✂️', desc: 'Clips verticales y campañas en TikTok, Reels y Shorts' },
  video:     { name: 'Edición de video',      icon: '🎬', desc: 'Anuncios UGC, videos de producto y edición' },
  ecommerce: { name: 'Servicios e-commerce',  icon: '🛒', desc: 'Tiendas Shopify, páginas de producto, migraciones' },
};

const ORDER_STATUS = {
  pendiente_pago:  'Pendiente de pago',
  pagado_retenido: 'Pagado · dinero retenido hasta la entrega',
  entregado:       'Entregado · esperando tu aprobación',
  liberado:        'Completado · pago liberado al vendedor',
  cancelado:       'Cancelado',
  reembolsado:     'Reembolsado',
};

/* ───────── utilidades ───────── */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const str = (v, max = 255) => String(v ?? '').trim().slice(0, max);
const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const money = n => 'US$' + (Math.round(Number(n) * 100) / 100).toFixed(2).replace(/\.00$/, '');
const slugify = s => str(s, 80).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'servicio';
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const parsePackages = j => { try { const a = JSON.parse(j || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
const pct = (env, k, d) => { const n = Number(env[k]); return Number.isFinite(n) && n >= 0 && n <= 50 ? n : d; };
const round2 = n => Math.round(n * 100) / 100;

const html = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html;charset=utf-8', 'x-frame-options': 'DENY', ...extra } });
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=utf-8' } });
const redirect = (to, status = 303) => new Response(null, { status, headers: { location: to } });

const isAdmin = (req, env) => {
  const tok = (req.headers.get('Authorization') || '').replace('Bearer ', '');
  return !!(env.ADMIN_TOKEN && tok === env.ADMIN_TOKEN);
};

export function paymentsEnabled(env) { return !!env.NOWPAYMENTS_API_KEY; }

/* Calcula el total que paga el comprador y lo que recibe el vendedor. */
export function computeTotals(price, env) {
  const buyerFee = round2(price * pct(env, 'BUYER_FEE_PCT', 5) / 100);
  const sellerNet = round2(price * (1 - pct(env, 'MARKET_FEE_PCT', 10) / 100));
  return { price: round2(price), buyerFee, total: round2(price + buyerFee), sellerNet };
}

/* ───────── layout ───────── */
function layout(title, content, { desc = '' } = {}) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Mercado OnlyStar Pro</title>
<meta name="description" content="${esc(desc || 'Compra y vende servicios digitales para e-commerce: diseño, clipping, edición de video y tiendas Shopify. Pagos en cripto.')}">
<style>
:root{--bg:#08080f;--card:#0f0f1a;--line:#23233a;--text:#f5f3ff;--muted:#a6a3c2;--accent:#e0214b;--gold:#f0b849;--ok:#34d399;--font:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font);line-height:1.5}
a{color:inherit;text-decoration:none}a:hover{opacity:.9}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
header{border-bottom:1px solid var(--line);position:sticky;top:0;background:rgba(8,8,15,.92);backdrop-filter:blur(8px);z-index:5}
header .wrap{display:flex;align-items:center;gap:18px;height:62px}
.brand{font-weight:800;letter-spacing:.3px}.brand span{color:var(--accent)}
nav{margin-left:auto;display:flex;gap:14px;align-items:center;font-size:14px;color:var(--muted)}
.btn{display:inline-block;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:11px 18px;font-weight:700;cursor:pointer;font-size:15px}
.btn.ghost{background:transparent;border:1px solid var(--line);color:var(--text)}
.hero{padding:44px 0 18px}.hero h1{font-size:clamp(28px,4vw,44px);margin:0 0 8px;line-height:1.1}
.hero p{color:var(--muted);margin:0 0 18px;max-width:640px}
.search{display:flex;gap:8px;max-width:560px}.search input{flex:1}
input,select,textarea{width:100%;background:#0c0c1e;border:1px solid var(--line);color:var(--text);border-radius:10px;padding:11px 12px;font:inherit}
textarea{min-height:110px}label{display:block;font-size:14px;color:var(--muted);margin:12px 0 6px}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}
.chip{border:1px solid var(--line);border-radius:999px;padding:7px 14px;font-size:14px;color:var(--muted)}
.chip.on{border-color:var(--accent);color:#fff;background:rgba(224,33,75,.14)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:16px;margin:10px 0 40px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
.cover{aspect-ratio:16/9;background:linear-gradient(135deg,#1b1030,#2a0f1d);display:flex;align-items:center;justify-content:center;font-size:42px}
.cover img{width:100%;height:100%;object-fit:cover}
.card .body{padding:14px;display:flex;flex-direction:column;gap:6px;flex:1}
.card h3{margin:0;font-size:16px;line-height:1.3}.muted{color:var(--muted);font-size:14px}
.price{margin-top:auto;font-weight:800;color:var(--gold)}
.seller{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}
.avatar{width:26px;height:26px;border-radius:50%;background:#2b2b45;display:inline-flex;align-items:center;justify-content:center;font-size:12px;color:#fff;font-weight:700;flex:none}
.badge{font-size:11px;border:1px solid var(--ok);color:var(--ok);border-radius:6px;padding:1px 6px}
.two{display:grid;grid-template-columns:1.6fr 1fr;gap:24px;margin:28px 0 48px}
@media(max-width:860px){.two{grid-template-columns:1fr}}
.panel{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}
.pkgs{display:grid;gap:10px}.pkg{border:1px solid var(--line);border-radius:12px;padding:12px;cursor:pointer;display:block}
.pkg input{width:auto;margin-right:8px}.pkg:has(input:checked){border-color:var(--accent);background:rgba(224,33,75,.08)}
.note{font-size:13px;color:var(--muted);border-left:3px solid var(--gold);padding:8px 12px;background:rgba(240,184,73,.06);border-radius:6px;margin-top:12px}
.trust{display:grid;gap:8px;font-size:14px;color:var(--muted);margin-top:14px}
footer{border-top:1px solid var(--line);padding:24px 0;color:var(--muted);font-size:13px}
.hp{position:absolute;left:-9999px}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:8px 0 28px}
.steps div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;font-size:14px;color:var(--muted)}
.steps b{color:var(--text);display:block;margin-bottom:4px}
</style></head><body>
<header><div class="wrap"><a class="brand" href="/mercado">OnlyStar<span>Pro</span> · Mercado</a>
<nav><a href="/mercado">Servicios</a><a href="/mercado/vender" class="btn ghost">Vender un servicio</a></nav></div></header>
${content}
<footer><div class="wrap">Mercado de OnlyStar Pro · Servicios digitales para e-commerce · Pagos en cripto (USDT y más) con pago retenido hasta la entrega.
<br>No se permite vender cuentas de redes sociales, desbloqueos, seguidores, likes o vistas falsas, ni datos personales.</div></footer>
</body></html>`;
}

function initials(name) { return esc(String(name || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()); }
function minPrice(pkgs) { const p = pkgs.map(x => Number(x.price)).filter(n => n > 0); return p.length ? Math.min(...p) : 0; }

function listingCard(l) {
  const cat = CATEGORIES[l.category] || { icon: '✨' };
  const pkgs = parsePackages(l.packages_json);
  return `<a class="card" href="/mercado/s/${esc(l.slug)}">
  <div class="cover">${l.cover_url ? `<img src="${esc(l.cover_url)}" alt="" loading="lazy">` : cat.icon}</div>
  <div class="body"><div class="seller"><span class="avatar">${initials(l.seller_name)}</span>${esc(l.seller_name)} ${l.verified ? '<span class="badge">Verificado</span>' : ''}</div>
  <h3>${esc(l.title)}</h3><div class="muted">${esc(l.summary)}</div>
  <div class="price">Desde ${money(minPrice(pkgs))}</div></div></a>`;
}

/* ───────── páginas ───────── */
async function pageCatalog(env, url) {
  const cat = CATEGORIES[url.searchParams.get('cat')] ? url.searchParams.get('cat') : '';
  const q = str(url.searchParams.get('q'), 80);
  let sql = `SELECT l.*, s.name AS seller_name, s.verified FROM mk_listings l JOIN mk_sellers s ON s.id=l.seller_id
             WHERE l.status='active' AND s.status='active'`;
  const params = [];
  if (cat) { sql += ' AND l.category=?'; params.push(cat); }
  if (q) { sql += ' AND (l.title LIKE ? OR l.summary LIKE ? OR l.tags LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  sql += ' ORDER BY l.orders_count DESC, l.created_at DESC LIMIT 60';
  const { results } = await env.DB.prepare(sql).bind(...params).all();

  const chips = [`<a class="chip ${!cat ? 'on' : ''}" href="/mercado${q ? '?q=' + encodeURIComponent(q) : ''}">Todo</a>`]
    .concat(Object.entries(CATEGORIES).map(([k, c]) =>
      `<a class="chip ${cat === k ? 'on' : ''}" href="/mercado?cat=${k}${q ? '&q=' + encodeURIComponent(q) : ''}">${c.icon} ${esc(c.name)}</a>`)).join('');

  const body = `<div class="wrap">
  <section class="hero"><h1>Servicios digitales para tu tienda y tu marca</h1>
  <p>Diseñadores, clippers, editores y expertos en Shopify. Pagas en cripto y el dinero queda retenido hasta que apruebas la entrega.</p>
  <form class="search" action="/mercado"><input name="q" value="${esc(q)}" placeholder="Busca: logo, clips, anuncio UGC, Shopify…">${cat ? `<input type="hidden" name="cat" value="${cat}">` : ''}<button class="btn">Buscar</button></form></section>
  <div class="steps"><div><b>1. Elige un servicio</b>Compara paquetes y plazos.</div><div><b>2. Paga en cripto</b>USDT y otras monedas con NOWPayments.</div><div><b>3. Recibe y aprueba</b>El vendedor cobra cuando apruebas.</div></div>
  <div class="chips">${chips}</div>
  ${cat ? `<p class="muted">${esc(CATEGORIES[cat].desc)}</p>` : ''}
  <div class="grid">${results.length ? results.map(listingCard).join('') : '<p class="muted">Todavía no hay servicios aquí. <a href="/mercado/vender" style="color:var(--accent)">Publica el primero</a>.</p>'}</div></div>`;
  return html(layout(cat ? CATEGORIES[cat].name : 'Servicios digitales', body, { desc: cat ? CATEGORIES[cat].desc : '' }));
}

async function pageListing(env, slug, url) {
  const l = await env.DB.prepare(`SELECT l.*, s.name AS seller_name, s.handle, s.headline, s.verified, s.country
    FROM mk_listings l JOIN mk_sellers s ON s.id=l.seller_id WHERE l.slug=? AND l.status='active' AND s.status='active'`).bind(slug).first();
  if (!l) return notFound();
  const cat = CATEGORIES[l.category] || { name: '', icon: '✨' };
  const pkgs = parsePackages(l.packages_json);
  const err = url.searchParams.get('error');
  const pay = paymentsEnabled(env);
  const pkgHtml = pkgs.map((p, i) => {
    const t = computeTotals(Number(p.price), env);
    return `<label class="pkg"><input type="radio" name="package" value="${i}" ${i === 0 ? 'checked' : ''}>
    <b>${esc(p.name)}</b> · <span style="color:var(--gold);font-weight:800">${money(p.price)}</span> · ${esc(p.days)} días
    <div class="muted">${esc(p.includes)}</div><div class="muted" style="font-size:12px">Total con cargo de servicio: ${money(t.total)}</div></label>`;
  }).join('');
  const body = `<div class="wrap"><div class="two">
  <div><p class="muted"><a href="/mercado?cat=${esc(l.category)}">${cat.icon} ${esc(cat.name)}</a></p>
  <h1 style="margin:4px 0 10px;line-height:1.15">${esc(l.title)}</h1>
  <a class="seller" href="/mercado/v/${esc(l.handle)}"><span class="avatar">${initials(l.seller_name)}</span>${esc(l.seller_name)} ${l.verified ? '<span class="badge">Verificado</span>' : ''}</a>
  <div class="cover" style="border-radius:14px;margin:16px 0">${l.cover_url ? `<img src="${esc(l.cover_url)}" alt="">` : cat.icon}</div>
  <div class="panel"><h3 style="margin-top:0">Qué incluye</h3><p style="white-space:pre-line">${esc(l.description || l.summary)}</p></div></div>
  <div><form class="panel" method="post" action="/mercado/pedido">
  <h3 style="margin-top:0">Elige un paquete</h3>
  ${err ? `<p style="color:#f87171">${esc(err)}</p>` : ''}
  <input type="hidden" name="listing" value="${esc(l.id)}">
  <div class="pkgs">${pkgHtml}</div>
  <label>Tu nombre</label><input name="name" required maxlength="80">
  <label>Tu correo</label><input name="email" type="email" required maxlength="120">
  <label>Cuéntale al vendedor qué necesitas</label><textarea name="brief" maxlength="2000" placeholder="Link de tu tienda, estilo, referencias, plazos…"></textarea>
  <input class="hp" name="website" tabindex="-1" autocomplete="off">
  <button class="btn" style="width:100%;margin-top:14px">${pay ? 'Continuar al pago en cripto' : 'Enviar pedido'}</button>
  ${pay ? '' : '<div class="note">Los pagos en cripto del mercado aún no están activados. Tu pedido queda guardado y te escribimos para coordinar el pago.</div>'}
  <div class="trust"><span>🔒 El dinero queda retenido hasta que apruebas la entrega.</span><span>💬 Todo el trato queda registrado en OnlyStar Pro.</span><span>🪙 Pagos en USDT y otras criptomonedas.</span></div>
  </form></div></div></div>`;
  return html(layout(l.title, body, { desc: l.summary }));
}

async function pageSeller(env, handle) {
  const s = await env.DB.prepare(`SELECT * FROM mk_sellers WHERE handle=? AND status='active'`).bind(handle).first();
  if (!s) return notFound();
  const { results } = await env.DB.prepare(`SELECT l.*, ? AS seller_name, ? AS verified FROM mk_listings l
    WHERE l.seller_id=? AND l.status='active' ORDER BY l.created_at DESC`).bind(s.name, s.verified, s.id).all();
  const body = `<div class="wrap"><section class="hero" style="display:flex;gap:18px;align-items:center">
  <span class="avatar" style="width:72px;height:72px;font-size:24px">${initials(s.name)}</span>
  <div><h1 style="font-size:30px;margin:0">${esc(s.name)} ${s.verified ? '<span class="badge">Verificado</span>' : ''}</h1>
  <p style="margin:4px 0 0">${esc(s.headline)}</p>${s.country ? `<p class="muted" style="margin:0">${esc(s.country)}</p>` : ''}</div></section>
  ${s.bio ? `<div class="panel" style="margin-bottom:20px"><p style="margin:0;white-space:pre-line">${esc(s.bio)}</p></div>` : ''}
  <h2>Servicios</h2><div class="grid">${results.map(listingCard).join('') || '<p class="muted">Sin servicios activos.</p>'}</div></div>`;
  return html(layout(s.name, body, { desc: s.headline }));
}

function pageSell(msg = '') {
  const opts = Object.entries(CATEGORIES).map(([k, c]) => `<option value="${k}">${esc(c.name)}</option>`).join('');
  const pk = n => `<div class="panel" style="padding:12px;margin-top:10px"><b>Paquete ${n}</b>
    <label>Nombre</label><input name="p${n}_name" value="${['Básico', 'Estándar', 'Premium'][n - 1]}" maxlength="30">
    <label>Precio (US$)</label><input name="p${n}_price" type="number" min="5" max="10000" step="1" ${n === 1 ? 'required' : ''}>
    <label>Días de entrega</label><input name="p${n}_days" type="number" min="1" max="60" ${n === 1 ? 'required' : ''}>
    <label>Qué incluye</label><input name="p${n}_includes" maxlength="160"></div>`;
  const body = `<div class="wrap" style="max-width:760px"><section class="hero"><h1>Vende tus servicios</h1>
  <p>Publica gratis. Cobras cuando el comprador aprueba la entrega. Comisión de vendedor: 10 %.</p></section>
  ${msg ? `<p style="color:#f87171">${esc(msg)}</p>` : ''}
  <form class="panel" method="post" action="/mercado/vender" style="margin-bottom:40px">
  <h3 style="margin-top:0">Tu perfil</h3>
  <label>Nombre o estudio</label><input name="seller_name" required maxlength="60">
  <label>Correo de contacto</label><input name="seller_email" type="email" required maxlength="120">
  <label>Qué haces, en una línea</label><input name="headline" maxlength="100">
  <label>País</label><input name="country" maxlength="40">
  <label>Wallet USDT para recibir pagos (opcional, puedes darla después)</label><input name="wallet" maxlength="120">
  <h3>Tu servicio</h3>
  <label>Categoría</label><select name="category" required>${opts}</select>
  <label>Título</label><input name="title" required maxlength="90" placeholder="Ej.: 10 creativos para Meta y TikTok Ads">
  <label>Resumen corto</label><input name="summary" maxlength="140">
  <label>Descripción</label><textarea name="description" maxlength="3000"></textarea>
  <label>Etiquetas (separadas por coma)</label><input name="tags" maxlength="120">
  ${pk(1)}${pk(2)}${pk(3)}
  <input class="hp" name="website" tabindex="-1" autocomplete="off">
  <div class="note">No se aceptan: venta o arriendo de cuentas de redes sociales o de anuncios, desbloqueos o saltos de verificación, seguidores, likes, vistas o reseñas falsas, datos personales, contenido adulto ni productos falsificados. Cada servicio se revisa antes de publicarse.</div>
  <button class="btn" style="margin-top:14px">Enviar a revisión</button></form></div>`;
  return html(layout('Vender un servicio', body));
}

function pageMessage(title, text, extra = '') {
  return html(layout(title, `<div class="wrap" style="max-width:640px"><section class="hero"><h1>${esc(title)}</h1><p>${esc(text)}</p>${extra}
  <p><a class="btn ghost" href="/mercado">Volver al mercado</a></p></section></div>`));
}
const notFound = () => html(layout('No encontrado', `<div class="wrap"><section class="hero"><h1>No encontramos esta página</h1><p><a class="btn" href="/mercado">Ir al mercado</a></p></section></div>`), 404);

async function pageOrder(env, code) {
  const o = await env.DB.prepare(`SELECT o.*, l.title, l.slug FROM mk_orders o JOIN mk_listings l ON l.id=o.listing_id WHERE o.code=?`).bind(code).first();
  if (!o) return notFound();
  const body = `<div class="wrap" style="max-width:640px"><section class="hero"><h1>Pedido ${esc(o.code)}</h1>
  <div class="panel"><p style="margin-top:0"><b>${esc(o.title)}</b> · paquete ${esc(o.package_name)}</p>
  <p>Estado: <b>${esc(ORDER_STATUS[o.status] || o.status)}</b></p>
  <p class="muted">Precio ${money(o.price_usd)} + cargo de servicio ${money(o.buyer_fee_usd)} = <b>${money(o.total_usd)}</b></p>
  ${o.status === 'pendiente_pago' && !paymentsEnabled(env) ? '<div class="note">Los pagos en cripto del mercado aún no están activados. Te escribiremos al correo que dejaste para coordinar el pago.</div>' : ''}
  </div><p class="muted">Guarda este enlace para revisar tu pedido.</p></section></div>`;
  return html(layout('Pedido ' + o.code, body), 200, { 'x-robots-tag': 'noindex' });
}

/* ───────── acciones ───────── */
async function createSellerAndListing(req, env) {
  const f = await req.formData();
  if (str(f.get('website'))) return pageMessage('Gracias', 'Recibimos tu servicio.');           // honeypot
  const name = str(f.get('seller_name'), 60), email = str(f.get('seller_email'), 120).toLowerCase();
  const category = str(f.get('category'), 20), title = str(f.get('title'), 90);
  if (!name || !validEmail(email) || !CATEGORIES[category] || title.length < 8) return pageSell('Revisa tu nombre, correo, categoría y un título de al menos 8 letras.');
  const pkgs = [1, 2, 3].map(n => ({
    name: str(f.get(`p${n}_name`), 30) || ['Básico', 'Estándar', 'Premium'][n - 1],
    price: Math.round(Number(f.get(`p${n}_price`)) || 0),
    days: Math.round(Number(f.get(`p${n}_days`)) || 0),
    includes: str(f.get(`p${n}_includes`), 160),
  })).filter(p => p.price >= 5 && p.price <= 10000 && p.days >= 1 && p.days <= 60);
  if (!pkgs.length) return pageSell('Agrega al menos un paquete con precio (US$5 a US$10.000) y días de entrega.');

  let seller = await env.DB.prepare('SELECT id FROM mk_sellers WHERE contact_email=?').bind(email).first();
  if (!seller) {
    let handle = slugify(name);
    if (await env.DB.prepare('SELECT 1 FROM mk_sellers WHERE handle=?').bind(handle).first()) handle += '-' + uid().slice(0, 4);
    seller = { id: uid() };
    await env.DB.prepare(`INSERT INTO mk_sellers (id,handle,name,headline,country,contact_email,payout_wallet,status) VALUES (?,?,?,?,?,?,?, 'pending')`)
      .bind(seller.id, handle, name, str(f.get('headline'), 100), str(f.get('country'), 40), email, str(f.get('wallet'), 120)).run();
  }
  let slug = slugify(title);
  if (await env.DB.prepare('SELECT 1 FROM mk_listings WHERE slug=?').bind(slug).first()) slug += '-' + uid().slice(0, 4);
  await env.DB.prepare(`INSERT INTO mk_listings (id,slug,seller_id,category,title,summary,description,packages_json,tags,status) VALUES (?,?,?,?,?,?,?,?,?,'pending')`)
    .bind(uid(), slug, seller.id, category, title, str(f.get('summary'), 140), str(f.get('description'), 3000), JSON.stringify(pkgs), str(f.get('tags'), 120)).run();
  return pageMessage('Servicio enviado a revisión', 'Lo revisamos antes de publicarlo. Te avisaremos al correo que dejaste.');
}

async function createOrder(req, env, url) {
  const f = await req.formData();
  if (str(f.get('website'))) return redirect('/mercado');
  const listingId = str(f.get('listing'), 40);
  const l = await env.DB.prepare(`SELECT l.*, s.status AS seller_status FROM mk_listings l JOIN mk_sellers s ON s.id=l.seller_id WHERE l.id=? AND l.status='active'`).bind(listingId).first();
  if (!l || l.seller_status !== 'active') return notFound();
  const back = msg => redirect(`/mercado/s/${l.slug}?error=${encodeURIComponent(msg)}`);
  const pkg = parsePackages(l.packages_json)[Number(f.get('package')) || 0];
  const name = str(f.get('name'), 80), email = str(f.get('email'), 120).toLowerCase();
  if (!pkg) return back('Elige un paquete.');
  if (!name || !validEmail(email)) return back('Escribe tu nombre y un correo válido.');

  const t = computeTotals(Number(pkg.price), env);
  const id = uid(), code = 'OSP-' + uid().slice(0, 8).toUpperCase();
  await env.DB.prepare(`INSERT INTO mk_orders (id,code,listing_id,seller_id,package_name,price_usd,buyer_fee_usd,total_usd,seller_net_usd,buyer_name,buyer_email,brief)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, code, l.id, l.seller_id, str(pkg.name, 30), t.price, t.buyerFee, t.total, t.sellerNet, name, email, str(f.get('brief'), 2000)).run();
  const brief = str(f.get('brief'), 2000);
  if (brief) await env.DB.prepare(`INSERT INTO mk_messages (id,order_id,listing_id,sender,body) VALUES (?,?,?,'buyer',?)`).bind(uid(), id, l.id, brief).run();

  if (!paymentsEnabled(env)) return redirect(`/mercado/pedido/${code}`);

  const site = (env.SITE_URL || url.origin).replace(/\/$/, '');
  const inv = await createNowPaymentsInvoice(env, {
    price_amount: t.total, price_currency: 'usd', order_id: code,
    order_description: `${l.title} · ${pkg.name}`.slice(0, 120),
    ipn_callback_url: `${site}/mercado/ipn`,
    success_url: `${site}/mercado/pedido/${code}`,
    cancel_url: `${site}/mercado/s/${l.slug}`,
  });
  if (!inv.ok) return back('No pudimos abrir el pago en cripto. Intenta de nuevo en unos minutos.');
  await env.DB.prepare(`UPDATE mk_orders SET pay_provider='nowpayments', pay_invoice_id=?, updated_at=datetime('now') WHERE id=?`).bind(String(inv.data.id || ''), id).run();
  return redirect(inv.data.invoice_url);
}

/* ───────── NOWPayments ───────── */
const NP_API = 'https://api.nowpayments.io/v1';

export async function createNowPaymentsInvoice(env, body, fetcher = fetch) {
  try {
    const r = await fetcher(`${NP_API}/invoice`, {
      method: 'POST',
      headers: { 'x-api-key': env.NOWPAYMENTS_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.invoice_url || !String(data.invoice_url).startsWith('https://')) return { ok: false, data };
    return { ok: true, data };
  } catch (e) { return { ok: false, data: { error: String(e) } }; }
}

/* NOWPayments firma el JSON del aviso con las claves ordenadas, con HMAC-SHA512 y el IPN secret. */
export function sortKeysDeep(v) {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v && typeof v === 'object') return Object.keys(v).sort().reduce((o, k) => (o[k] = sortKeysDeep(v[k]), o), {});
  return v;
}
export async function verifyNowPaymentsSig(rawBody, sig, secret) {
  if (!secret || !sig) return false;
  let parsed; try { parsed = JSON.parse(rawBody); } catch { return false; }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(JSON.stringify(sortKeysDeep(parsed))));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== sig.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ sig.toLowerCase().charCodeAt(i);
  return diff === 0;
}

async function handleIpn(req, env) {
  const raw = await req.text();
  const ok = await verifyNowPaymentsSig(raw, req.headers.get('x-nowpayments-sig'), env.NOWPAYMENTS_IPN_SECRET);
  if (!ok) return json({ error: 'firma inválida' }, 401);
  const p = JSON.parse(raw);
  const code = str(p.order_id, 40);
  const o = await env.DB.prepare('SELECT * FROM mk_orders WHERE code=?').bind(code).first();
  if (!o) return json({ ok: true, ignored: true });
  const status = str(p.payment_status, 30);
  let next = o.status;
  // Solo se marca pagado si llegó el pago completo en USD. Partial/expired/failed no cambian el pedido.
  if (status === 'finished' && o.status === 'pendiente_pago') {
    const paid = Number(p.price_amount); const cur = String(p.price_currency || '').toLowerCase();
    if (cur === 'usd' && paid + 0.01 >= Number(o.total_usd)) next = 'pagado_retenido';
  }
  if (status === 'refunded') next = 'reembolsado';
  await env.DB.prepare(`UPDATE mk_orders SET status=?, pay_status=?, updated_at=datetime('now') WHERE id=?`).bind(next, status, o.id).run();
  if (next === 'pagado_retenido' && o.status !== next)
    await env.DB.prepare('UPDATE mk_listings SET orders_count=orders_count+1 WHERE id=?').bind(o.listing_id).run();
  return json({ ok: true });
}

/* ───────── admin ───────── */
async function handleAdmin(req, env, path) {
  if (!isAdmin(req, env)) return json({ error: 'Unauthorized' }, 401);
  const m = req.method;
  if (path === '/mercado/api/admin/pendientes' && m === 'GET') {
    const { results } = await env.DB.prepare(`SELECT l.id,l.slug,l.title,l.category,l.packages_json,l.created_at,s.name AS seller,s.contact_email,s.status AS seller_status
      FROM mk_listings l JOIN mk_sellers s ON s.id=l.seller_id WHERE l.status='pending' ORDER BY l.created_at`).all();
    return json({ pendientes: results });
  }
  const ap = path.match(/^\/mercado\/api\/admin\/servicios\/([a-z0-9]+)\/(aprobar|rechazar)$/);
  if (ap && m === 'POST') {
    const l = await env.DB.prepare('SELECT seller_id FROM mk_listings WHERE id=?').bind(ap[1]).first();
    if (!l) return json({ error: 'No existe' }, 404);
    if (ap[2] === 'aprobar') {
      await env.DB.prepare(`UPDATE mk_listings SET status='active', updated_at=datetime('now') WHERE id=?`).bind(ap[1]).run();
      await env.DB.prepare(`UPDATE mk_sellers SET status='active' WHERE id=? AND status='pending'`).bind(l.seller_id).run();
    } else await env.DB.prepare(`UPDATE mk_listings SET status='rejected', updated_at=datetime('now') WHERE id=?`).bind(ap[1]).run();
    return json({ ok: true });
  }
  if (path === '/mercado/api/admin/pedidos' && m === 'GET') {
    const { results } = await env.DB.prepare(`SELECT o.*, l.title FROM mk_orders o JOIN mk_listings l ON l.id=o.listing_id ORDER BY o.created_at DESC LIMIT 200`).all();
    return json({ pedidos: results });
  }
  const st = path.match(/^\/mercado\/api\/admin\/pedidos\/(OSP-[A-Z0-9]+)\/estado$/);
  if (st && m === 'POST') {
    const { status } = await req.json().catch(() => ({}));
    if (!ORDER_STATUS[status]) return json({ error: 'Estado inválido' }, 400);
    await env.DB.prepare(`UPDATE mk_orders SET status=?, updated_at=datetime('now') WHERE code=?`).bind(status, st[1]).run();
    return json({ ok: true });
  }
  return json({ error: 'No encontrado' }, 404);
}

/* ───────── router ───────── */
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const m = req.method;
    try {
      if (path === '/' ) return redirect('/mercado', 302);
      if (path === '/mercado' && m === 'GET') return pageCatalog(env, url);
      if (path === '/mercado/vender' && m === 'GET') return pageSell();
      if (path === '/mercado/vender' && m === 'POST') return createSellerAndListing(req, env);
      if (path === '/mercado/pedido' && m === 'POST') return createOrder(req, env, url);
      if (path === '/mercado/ipn' && m === 'POST') return handleIpn(req, env);
      if (path.startsWith('/mercado/api/admin/')) return handleAdmin(req, env, path);
      let r;
      if ((r = path.match(/^\/mercado\/s\/([a-z0-9-]+)$/)) && m === 'GET') return pageListing(env, r[1], url);
      if ((r = path.match(/^\/mercado\/v\/([a-z0-9-]+)$/)) && m === 'GET') return pageSeller(env, r[1]);
      if ((r = path.match(/^\/mercado\/pedido\/(OSP-[A-Z0-9]+)$/)) && m === 'GET') return pageOrder(env, r[1]);
      return notFound();
    } catch (e) {
      console.error('mercado error', e);
      return html(layout('Error', `<div class="wrap"><section class="hero"><h1>Algo salió mal</h1><p class="muted">Intenta de nuevo en un momento.</p></section></div>`), 500);
    }
  },
};
