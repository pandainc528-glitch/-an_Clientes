// Delivery System · App del cliente (Fase 1)
// Enrutador por hash, vistas, acciones y escuchas de Firestore.

import { auth, db, onAuthStateChanged, doc, onSnapshot } from "./firebase-init.js";
import * as Auth from "./auth.js";
import * as Products from "./products.js";
import * as Cart from "./cart.js";
import * as Addr from "./addresses.js";
import * as Orders from "./orders.js";
import * as Maps from "./maps.js";
import {
  esc, money, formatDate, imgTag, icon, toast, confirmDialog, infoDialog, openFormModal,
  closeModal, isModalOpen, PLACEHOLDER_IMG
} from "./ui.js";

const enc = encodeURIComponent;

// =====================================================================
// Estado
// =====================================================================
const freshState = () => ({
  user: null,
  profile: null,
  categories: [],
  products: [],
  productsById: new Map(),
  settings: null,
  cart: [],
  addresses: [],
  orders: [],
  extra: new Map(),          // productos del carrito que ya no figuran como disponibles
  extraPending: new Set(),
  loaded: { profile: false, categories: false, products: false, settings: false, cart: false, addresses: false, orders: false }
});
const freshUi = () => ({
  search: "", homeCategory: "", ordersTab: "active",
  qty: 1, qtyFor: null, checkoutAddressId: null, submittingOrder: false, justCreated: null
});

let state = freshState();
const ui = freshUi();
let unsubs = [];
let authReady = false;
let current = null;
let editor = { id: null, lat: NaN, lng: NaN, picker: null };

const viewEl = document.getElementById("view");
const navEl = document.getElementById("bottom-nav");

// =====================================================================
// Escuchas de Firestore
// =====================================================================
function stopListeners() {
  unsubs.forEach((u) => { try { u(); } catch { /* ya cerrada */ } });
  unsubs = [];
}

function startListeners(user) {
  const fail = (what) => (err) => {
    console.error("Firestore:", what, err);
    toast(`No se pudo cargar ${what}. Revisa tu conexión.`, "error");
  };
  const mark = (key) => { state.loaded[key] = true; };

  unsubs.push(onSnapshot(doc(db, "users", user.uid), (snap) => {
    state.profile = snap.exists() ? snap.data() : null;
    mark("profile");
    refresh("profile");
  }, fail("tu perfil")));

  unsubs.push(onSnapshot(doc(db, "settings", "general"), (snap) => {
    state.settings = snap.exists() ? snap.data() : null;
    mark("settings");
    refresh("settings");
  }, fail("la configuración")));

  unsubs.push(Products.listenCategories((list) => {
    state.categories = list;
    mark("categories");
    refresh("categories");
  }, fail("las categorías")));

  unsubs.push(Products.listenProducts((list) => {
    state.products = list;
    state.productsById = new Map(list.map((p) => [p.id, p]));
    mark("products");
    refresh("products");
  }, fail("los productos")));

  unsubs.push(Cart.listenCart(user.uid, (items) => {
    state.cart = items;
    mark("cart");
    refresh("cart");
  }, fail("tu carrito")));

  unsubs.push(Addr.listenAddresses(user.uid, (list) => {
    state.addresses = list;
    mark("addresses");
    refresh("addresses");
  }, fail("tus direcciones")));

  unsubs.push(Orders.listenOrders(user.uid, (list) => {
    state.orders = list;
    mark("orders");
    refresh("orders");
  }, fail("tus pedidos")));
}

// Productos que están en el carrito (o se abren por enlace) pero no figuran como disponibles:
// se leen una vez para poder mostrar su nombre y marcarlos como no disponibles.
function ensureExtraProducts() {
  if (!state.loaded.products || !state.user) return;
  const ids = state.cart.map((i) => i.productId);
  if (current && current.path && current.path.startsWith("/product/")) ids.push(current.params[0]);
  for (const id of ids) {
    if (state.productsById.has(id) || state.extra.has(id) || state.extraPending.has(id)) continue;
    state.extraPending.add(id);
    const owner = state.user.uid;
    Products.fetchProduct(id)
      .then((p) => { if (state.user && state.user.uid === owner) state.extra.set(id, p); })
      .catch((err) => console.error("fetchProduct", id, err))
      .finally(() => { state.extraPending.delete(id); refresh("extra"); });
  }
}

// =====================================================================
// Datos derivados
// =====================================================================
function storeStatus() {
  if (!state.loaded.settings) return { known: false, open: true, message: "" };
  const s = state.settings;
  if (!s) return { known: true, open: false, message: "El establecimiento no está disponible por ahora." };
  return { known: true, open: s.isOpen === true, message: s.closedMessage || "El establecimiento está cerrado por ahora." };
}

function businessName() {
  return (state.settings && state.settings.businessName) || "Delivery System";
}

// Líneas del carrito con su producto resuelto.
// status: "ok" | "unavailable" | "loading"
function cartLines() {
  return state.cart.map((item) => {
    let product = state.productsById.get(item.productId);
    let status = "ok";
    if (!product) {
      if (state.extra.has(item.productId)) {
        product = state.extra.get(item.productId); // objeto (available:false) o null si ya no existe
        status = "unavailable";
      } else {
        product = null;
        status = "loading";
      }
    }
    return { productId: item.productId, quantity: item.quantity, product, status };
  });
}

function cartTotals(lines) {
  return Cart.summarize(lines.map((l) => ({ quantity: l.quantity, product: l.status === "ok" ? l.product : null })));
}

function cartUnits() {
  return state.cart.reduce((sum, i) => sum + i.quantity, 0);
}

const orderCode = (o) => String(o.id).slice(-6).toUpperCase();
const statusBadge = (status) =>
  `<span class="status status--${esc(status)}">${esc(Orders.statusLabel(status))}</span>`;

// =====================================================================
// Plantillas comunes
// =====================================================================
function topbar({ title, sub = "", back = false, fallback = "/home" }) {
  return `<header class="topbar">
    ${back ? `<button type="button" class="icon-btn" data-action="back" data-fallback="${esc(fallback)}" aria-label="Volver">${icon("back")}</button>` : ""}
    <h1>${esc(title)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</h1>
  </header>`;
}

function emptyState(iconName, text, linkHref, linkText) {
  return `<div class="empty">${icon(iconName)}<p>${esc(text)}</p>${linkHref ? `<a class="btn" href="${esc(linkHref)}">${esc(linkText)}</a>` : ""}</div>`;
}

const loading = (text = "Cargando…") => `<div class="loading-text">${esc(text)}</div>`;

function authBrand(subtitle) {
  return `<div class="auth-brand"><div class="logo">${icon("scooter")}</div><h1>Delivery System</h1><p>${esc(subtitle)}</p></div>`;
}

function field(id, label, type, extra = "") {
  return `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" name="${id}" type="${type}" ${extra}></div>`;
}

// =====================================================================
// Vistas
// =====================================================================

// ---------- Inicio de sesión / registro / recuperación ----------
const LoginView = {
  noNav: true,
  render: () => `<div class="auth-wrap">
    ${authBrand("Inicia sesión para ver el catálogo")}
    <form data-form="login" novalidate>
      <div class="form-error" role="alert"></div>
      ${field("email", "Correo electrónico", "email", 'autocomplete="email" inputmode="email" autocapitalize="none"')}
      ${field("password", "Contraseña", "password", 'autocomplete="current-password"')}
      <button type="submit" class="btn">Ingresar</button>
    </form>
    <div class="auth-links">
      <a href="#/recover">¿Olvidaste tu contraseña?</a>
      <span class="muted">¿No tienes cuenta? <a href="#/register"><strong>Regístrate</strong></a></span>
    </div>
  </div>`
};

const RegisterView = {
  noNav: true,
  render: () => `<div class="auth-wrap">
    ${authBrand("Crea tu cuenta")}
    <form data-form="register" novalidate>
      <div class="form-error" role="alert"></div>
      ${field("name", "Nombre completo", "text", 'autocomplete="name" maxlength="80"')}
      ${field("email", "Correo electrónico", "email", 'autocomplete="email" inputmode="email" autocapitalize="none"')}
      ${field("phone", "Teléfono", "tel", 'autocomplete="tel" inputmode="tel" maxlength="20"')}
      ${field("password", "Contraseña", "password", 'autocomplete="new-password"')}
      <p class="hint" style="margin:-8px 0 14px">Mínimo ${Auth.MIN_PASSWORD} caracteres.</p>
      ${field("confirm", "Confirmar contraseña", "password", 'autocomplete="new-password"')}
      <button type="submit" class="btn">Crear cuenta</button>
    </form>
    <div class="auth-links"><span class="muted">¿Ya tienes cuenta? <a href="#/login"><strong>Inicia sesión</strong></a></span></div>
  </div>`
};

const RecoverView = {
  noNav: true,
  render: () => `<div class="auth-wrap">
    ${authBrand("Recuperar contraseña")}
    <p class="muted center" style="margin-bottom:16px">Te enviaremos un enlace para restablecer tu contraseña.</p>
    <form data-form="recover" novalidate>
      <div class="form-error" role="alert"></div>
      ${field("email", "Correo electrónico", "email", 'autocomplete="email" inputmode="email" autocapitalize="none"')}
      <button type="submit" class="btn">Enviar enlace</button>
    </form>
    <div class="auth-links"><a href="#/login">Volver a iniciar sesión</a></div>
  </div>`
};

// ---------- Catálogo (Inicio y detalle de categoría) ----------
function productCard(p) {
  return `<a class="product-card" href="#/product/${enc(p.id)}">
    ${imgTag(p.imageUrl, p.name, "product-img")}
    <div class="info"><span class="name">${esc(p.name)}</span><span class="price">${money(p.priceCents)}</span></div>
  </a>`;
}

function storeBannerHtml() {
  const s = storeStatus();
  return s.known && !s.open ? `<div class="banner" role="status">${esc(s.message)}</div>` : "";
}

function chipsHtml() {
  const cat = ui.homeCategory;
  return `<div class="chips">
    <button type="button" class="chip ${cat ? "" : "active"}" data-action="home-category" data-id="">Todos</button>
    ${state.categories.map((c) =>
      `<button type="button" class="chip ${cat === c.id ? "active" : ""}" data-action="home-category" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join("")}
  </div>`;
}

function gridHtml(categoryId) {
  if (!state.loaded.products) return loading("Cargando productos…");
  const list = Products.filterProducts(state.products, { search: ui.search, categoryId });
  if (!list.length) {
    return emptyState("bag", ui.search ? "No encontramos productos con ese nombre." : "No hay productos disponibles por ahora.");
  }
  return `<div class="grid">${list.map(productCard).join("")}</div>`;
}

const searchBar = () => `<div class="searchbar"><input type="search" id="search" data-input="search"
  placeholder="Buscar productos por nombre" autocomplete="off" aria-label="Buscar productos" value="${esc(ui.search)}"></div>`;

function homeTop() {
  const s = storeStatus();
  return topbar({ title: businessName(), sub: s.known ? (s.open ? "Abierto ahora" : "Cerrado por ahora") : "" });
}

const HomeView = {
  nav: "home",
  deps: ["products", "categories", "settings"],
  render() {
    return `<div id="home-top">${homeTop()}</div>
      ${searchBar()}
      <div id="store-banner">${storeBannerHtml()}</div>
      <div id="chips-wrap">${chipsHtml()}</div>
      <div id="grid-wrap">${gridHtml(ui.homeCategory)}</div>`;
  },
  update() { this.paint(); },
  paint() {
    const banner = document.getElementById("store-banner");
    if (!banner) return;
    document.getElementById("home-top").innerHTML = homeTop();
    banner.innerHTML = storeBannerHtml();
    document.getElementById("chips-wrap").innerHTML = chipsHtml();
    document.getElementById("grid-wrap").innerHTML = gridHtml(ui.homeCategory);
  }
};

const CategoryView = {
  nav: "categories",
  deps: ["products", "categories", "settings"],
  render(params) {
    const cat = state.categories.find((c) => c.id === params[0]);
    return `${topbar({ title: cat ? cat.name : "Categoría", back: true, fallback: "/categories" })}
      ${searchBar()}
      <div id="store-banner">${storeBannerHtml()}</div>
      <div id="grid-wrap">${gridHtml(params[0])}</div>`;
  },
  update(key, ctx) { this.paint(ctx.params); },
  paint(params) {
    const banner = document.getElementById("store-banner");
    if (!banner) return;
    banner.innerHTML = storeBannerHtml();
    document.getElementById("grid-wrap").innerHTML = gridHtml(params[0]);
  }
};

const CategoriesView = {
  nav: "categories",
  deps: ["categories"],
  render() {
    let body;
    if (!state.loaded.categories) body = loading("Cargando categorías…");
    else if (!state.categories.length) body = emptyState("bag", "Aún no hay categorías disponibles.");
    else {
      body = state.categories.map((c) => `<a class="card category-card" href="#/category/${enc(c.id)}">
        ${imgTag(c.imageUrl, c.name, "")}
        <div><div class="t">${esc(c.name)}</div>${c.description ? `<div class="d">${esc(c.description)}</div>` : ""}</div>
      </a>`).join("");
    }
    return `${topbar({ title: "Categorías" })}<div class="page">${body}</div>`;
  }
};

// ---------- Detalle de producto ----------
const ProductView = {
  nav: "home",
  deps: ["products", "extra", "cart", "settings"],
  render(params) {
    const id = params[0];
    const head = (t) => topbar({ title: t, back: true, fallback: "/home" });
    if (!state.loaded.products) return head("Producto") + loading();
    const p = state.productsById.get(id) || state.extra.get(id);
    if (p === undefined) return head("Producto") + loading();
    if (p === null) return head("Producto") + emptyState("bag", "Este producto ya no existe.", "#/home", "Volver al inicio");

    if (ui.qtyFor !== id) { ui.qty = 1; ui.qtyFor = id; }
    const available = p.available === true;
    const inCart = state.cart.find((i) => i.productId === id);
    const s = storeStatus();
    return `${head("Producto")}
      ${imgTag(p.imageUrl, p.name, "product-hero")}
      <div class="product-detail">
        <h2>${esc(p.name)}</h2>
        <span class="price">${money(p.priceCents)}</span>
        <p class="desc">${esc(p.description || "")}</p>
        ${inCart ? `<p class="small muted" style="margin-bottom:12px">Ya tienes ${inCart.quantity} en tu carrito.</p>` : ""}
        ${available ? `
          ${s.known && !s.open ? `<div class="banner" style="margin:0 0 12px">${esc(s.message)} Puedes armar tu carrito, pero no confirmar pedidos hasta que abra.</div>` : ""}
          <div class="row" style="margin-bottom:14px">
            <span>Cantidad</span>
            <div class="stepper">
              <button type="button" data-action="qty-dec" aria-label="Disminuir" ${ui.qty <= 1 ? "disabled" : ""}>−</button>
              <span class="qty" id="qty">${ui.qty}</span>
              <button type="button" data-action="qty-inc" aria-label="Aumentar" ${ui.qty >= Cart.MAX_QTY_PER_PRODUCT ? "disabled" : ""}>+</button>
            </div>
          </div>
          <button type="button" class="btn" data-action="add-to-cart" data-id="${esc(id)}">Agregar al carrito</button>`
          : `<div class="form-error">Este producto no está disponible por ahora.</div>`}
      </div>`;
  }
};

// ---------- Carrito ----------
function cartLineHtml(l) {
  const p = l.product;
  const name = p && p.name ? p.name : "Producto no disponible";
  const unavailable = l.status !== "ok";
  const tag = l.status === "unavailable"
    ? `<span class="tag-unavailable">${p ? "No disponible" : "Ya no existe"} · quítalo para continuar</span>`
    : (l.status === "loading" ? `<span class="small muted">Cargando…</span>` : "");
  const price = !unavailable ? Number(p.priceCents) || 0 : 0;
  return `<div class="card cart-item ${unavailable ? "unavailable" : ""}">
    ${imgTag(p && p.imageUrl, name, "")}
    <div class="body">
      <div class="name">${esc(name)}</div>
      ${!unavailable ? `<div class="small muted">${money(price)} c/u</div>` : tag}
      <div class="controls">
        <div class="stepper">
          <button type="button" data-action="cart-dec" data-id="${esc(l.productId)}" aria-label="Disminuir" ${l.quantity <= 1 ? "disabled" : ""}>−</button>
          <span class="qty">${l.quantity}</span>
          <button type="button" data-action="cart-inc" data-id="${esc(l.productId)}" aria-label="Aumentar" ${l.quantity >= Cart.MAX_QTY_PER_PRODUCT ? "disabled" : ""}>+</button>
        </div>
        ${!unavailable ? `<span class="price">${money(price * l.quantity)}</span>` : ""}
        <button type="button" class="btn btn--danger-text" data-action="cart-remove" data-id="${esc(l.productId)}">Eliminar</button>
      </div>
    </div>
  </div>`;
}

function totalsHtml(t) {
  return `<div class="card">
    <div class="row"><span>Subtotal (${t.units} ${t.units === 1 ? "unidad" : "unidades"})</span><span>${money(t.subtotalCents)}</span></div>
    <div class="row"><span>Comisión de entrega</span><span>${money(t.commissionCents)}</span></div>
    <div class="row row--total"><span>Total</span><span class="price">${money(t.totalCents)}</span></div>
  </div>`;
}

const CartView = {
  nav: "cart",
  deps: ["cart", "products", "extra"],
  render() {
    const head = topbar({ title: "Carrito" });
    if (!state.loaded.cart || !state.loaded.products) return head + `<div class="page">${loading()}</div>`;
    if (!state.cart.length) {
      return head + `<div class="page">${emptyState("cart", "Tu carrito está vacío.", "#/home", "Ver productos")}</div>`;
    }
    const lines = cartLines();
    const blocked = lines.some((l) => l.status !== "ok");
    const t = cartTotals(lines);
    return `${head}<div class="page">
      ${lines.map(cartLineHtml).join("")}
      ${blocked ? `<div class="form-error">Hay artículos no disponibles. Elimínalos para continuar con tu pedido.</div>` : ""}
      ${totalsHtml(t)}
      <p class="small muted center" style="margin-bottom:12px">El total final lo confirma el servidor al crear el pedido.</p>
      <a class="btn" href="#/checkout" ${blocked ? 'aria-disabled="true" style="pointer-events:none;opacity:.5"' : ""}>Continuar</a>
    </div>`;
  }
};

// ---------- Confirmación del pedido ----------
function checkoutAddress() {
  if (!state.addresses.length) return null;
  return state.addresses.find((a) => a.id === ui.checkoutAddressId) ||
    state.addresses.find((a) => a.isDefault) || state.addresses[0];
}

const CheckoutView = {
  nav: "cart",
  deps: ["cart", "products", "extra", "addresses", "settings"],
  render() {
    const head = topbar({ title: "Confirmar pedido", back: true, fallback: "/cart" });
    if (!state.loaded.cart || !state.loaded.products || !state.loaded.addresses) return head + `<div class="page">${loading()}</div>`;
    if (!state.cart.length) {
      return head + `<div class="page">${emptyState("cart", "Tu carrito está vacío.", "#/home", "Ver productos")}</div>`;
    }
    const lines = cartLines();
    if (lines.some((l) => l.status !== "ok")) {
      return head + `<div class="page">${emptyState("cart", "Hay artículos no disponibles en tu carrito. Elimínalos para continuar.", "#/cart", "Ir al carrito")}</div>`;
    }
    const t = cartTotals(lines);
    const addr = checkoutAddress();
    const s = storeStatus();
    ui.checkoutAddressId = addr ? addr.id : null;

    const addrSection = state.addresses.length
      ? state.addresses.map((a) => `<label class="card addr-option">
          <input type="radio" name="addr" value="${esc(a.id)}" data-change="select-address" ${addr && a.id === addr.id ? "checked" : ""}>
          <div><div><span class="label">${esc(a.label)}</span>${a.isDefault ? '<span class="badge-default">Predeterminada</span>' : ""}</div>
          <div class="small">${esc(a.addressText)}</div>
          ${a.reference ? `<div class="small muted">Ref.: ${esc(a.reference)}</div>` : ""}</div>
        </label>`).join("")
      : `<div class="card center"><p class="muted" style="margin-bottom:10px">Aún no tienes direcciones guardadas.</p></div>`;

    const canAdd = state.addresses.length < Addr.MAX_ADDRESSES;
    return `${head}<div class="page">
      ${s.known && !s.open ? `<div class="form-error">${esc(s.message)} No puedes confirmar pedidos mientras esté cerrado.</div>` : ""}
      <h2 class="section-title" style="margin-top:4px">Tu pedido</h2>
      <div class="card">
        ${lines.map((l) => `<div class="order-line"><span>${l.quantity} × ${esc(l.product.name)}</span><span>${money((Number(l.product.priceCents) || 0) * l.quantity)}</span></div>`).join("")}
      </div>
      <h2 class="section-title">Dirección de entrega</h2>
      ${addrSection}
      ${canAdd ? `<a class="btn btn--outline btn--sm" href="#/address/new?return=checkout" style="margin-bottom:12px">+ Agregar dirección</a>` : ""}
      ${addr ? `<div id="checkout-map" class="map map--small" data-lat="${Number(addr.latitude)}" data-lng="${Number(addr.longitude)}"></div>` : ""}
      <h2 class="section-title">Pago</h2>
      <div class="card"><div class="row"><span>Método</span><strong>Efectivo al recibir</strong></div></div>
      <h2 class="section-title">Resumen</h2>
      ${totalsHtml(t)}
      <button type="button" class="btn" id="confirm-btn" data-action="confirm-order" ${!addr || (s.known && !s.open) ? "disabled" : ""}>Confirmar pedido · ${money(t.totalCents)}</button>
      ${!addr ? `<p class="small muted center" style="margin-top:8px">Agrega una dirección para continuar.</p>` : ""}
    </div>`;
  },
  mount() {
    const el = document.getElementById("checkout-map");
    if (el) Maps.showPoint(el, Number(el.dataset.lat), Number(el.dataset.lng));
  }
};

// ---------- Mis pedidos ----------
function orderCard(o) {
  const units = Number(o.totalUnits) || 0;
  return `<a class="card" href="#/order/${enc(o.id)}">
    <div class="row"><strong>Pedido #${esc(orderCode(o))}</strong>${statusBadge(o.status)}</div>
    <div class="row small muted"><span>${esc(formatDate(o.createdAt))}</span><span>${units} ${units === 1 ? "artículo" : "artículos"}</span></div>
    <div class="row"><span class="small muted">${esc((o.deliveryAddress && o.deliveryAddress.label) || "")}</span><span class="price">${money(o.totalCents)}</span></div>
  </a>`;
}

const OrdersView = {
  nav: "orders",
  deps: ["orders"],
  render() {
    const head = topbar({ title: "Mis pedidos" });
    if (!state.loaded.orders) return head + `<div class="page">${loading()}</div>`;
    const active = state.orders.filter(Orders.isActive);
    const past = state.orders.filter((o) => !Orders.isActive(o));
    const list = ui.ordersTab === "active" ? active : past;
    const body = list.length
      ? list.map(orderCard).join("")
      : emptyState("receipt", ui.ordersTab === "active" ? "No tienes pedidos activos." : "Aún no tienes compras anteriores.");
    return `${head}<div class="page">
      <div class="tabs" role="tablist">
        <button type="button" class="${ui.ordersTab === "active" ? "active" : ""}" data-action="orders-tab" data-tab="active">Activos (${active.length})</button>
        <button type="button" class="${ui.ordersTab === "past" ? "active" : ""}" data-action="orders-tab" data-tab="past">Anteriores (${past.length})</button>
      </div>
      ${body}
    </div>`;
  }
};

const OrderView = {
  nav: "orders",
  deps: ["orders"],
  render(params) {
    const head = topbar({ title: "Detalle del pedido", back: true, fallback: "/orders" });
    if (!state.loaded.orders) return head + `<div class="page">${loading()}</div>`;
    const o = state.orders.find((x) => x.id === params[0]);
    if (!o) {
      if (ui.justCreated === params[0]) return head + `<div class="page">${loading("Cargando tu pedido…")}</div>`;
      return head + `<div class="page">${emptyState("receipt", "No encontramos este pedido.", "#/orders", "Ver mis pedidos")}</div>`;
    }
    const a = o.deliveryAddress || {};
    const items = Array.isArray(o.items) ? o.items : [];
    const history = Array.isArray(o.statusHistory) ? o.statusHistory : [];
    const reason = o.status === "not_delivered"
      ? `<div class="form-error" style="margin:10px 0 0">Motivo: ${esc(Orders.FAILURE_REASONS[o.failureReason] || "No especificado")}${o.failureDescription ? ` — ${esc(o.failureDescription)}` : ""}</div>`
      : "";
    return `${head}<div class="page">
      <div class="card">
        <div class="row"><strong>Pedido #${esc(orderCode(o))}</strong>${statusBadge(o.status)}</div>
        <div class="row small muted"><span>Realizado</span><span>${esc(formatDate(o.createdAt))}</span></div>
        <div class="row small muted"><span>Última actualización</span><span>${esc(formatDate(o.statusUpdatedAt))}</span></div>
        ${reason}
      </div>
      <h2 class="section-title">Productos</h2>
      <div class="card">
        ${items.map((i) => `<div class="order-line"><span>${Number(i.quantity)} × ${esc(i.name)}<br><span class="small muted">${money(i.unitPriceCents)} c/u</span></span><span>${money(i.lineTotalCents)}</span></div>`).join("")}
      </div>
      <h2 class="section-title">Importes</h2>
      <div class="card">
        <div class="row"><span>Subtotal</span><span>${money(o.subtotalCents)}</span></div>
        <div class="row"><span>Comisión de entrega</span><span>${money(o.commissionCents)}</span></div>
        <div class="row row--total"><span>Total</span><span class="price">${money(o.totalCents)}</span></div>
        <div class="row small muted" style="margin-top:10px"><span>Pago</span><span>Efectivo al recibir · ${o.paymentStatus === "paid" ? "Pagado" : "Pendiente"}</span></div>
      </div>
      <h2 class="section-title">Dirección de entrega</h2>
      <div class="card">
        <div><strong>${esc(a.label || "")}</strong></div>
        <div class="small">${esc(a.addressText || "")}</div>
        ${a.reference ? `<div class="small muted">Ref.: ${esc(a.reference)}</div>` : ""}
      </div>
      ${Number.isFinite(Number(a.latitude)) && Number.isFinite(Number(a.longitude))
        ? `<div id="order-map" class="map map--small" data-lat="${Number(a.latitude)}" data-lng="${Number(a.longitude)}"></div>` : ""}
      ${history.length ? `<h2 class="section-title">Historial de estados</h2>
        <div class="card"><ul class="timeline">${history.map((h) =>
          `<li><span>${esc(Orders.statusLabel(h.status))}</span><span class="muted">${esc(formatDate(h.changedAt))}</span></li>`).join("")}</ul></div>` : ""}
    </div>`;
  },
  mount() {
    const el = document.getElementById("order-map");
    if (el) Maps.showPoint(el, Number(el.dataset.lat), Number(el.dataset.lng));
  }
};

// ---------- Perfil ----------
const ProfileView = {
  nav: "profile",
  deps: ["profile", "addresses"],
  render() {
    const head = topbar({ title: "Perfil" });
    const p = state.profile;
    const email = (p && p.email) || (state.user && state.user.email) || "";
    const canAdd = state.addresses.length < Addr.MAX_ADDRESSES;
    const addrList = !state.loaded.addresses ? loading()
      : (state.addresses.length ? state.addresses.map((a) => `<div class="card">
          <div><span class="label"><strong>${esc(a.label)}</strong></span>${a.isDefault ? '<span class="badge-default">Predeterminada</span>' : ""}</div>
          <div class="small">${esc(a.addressText)}</div>
          ${a.reference ? `<div class="small muted">Ref.: ${esc(a.reference)}</div>` : ""}
          <div class="addr-actions">
            ${a.isDefault ? "" : `<button type="button" class="btn btn--outline btn--sm" data-action="addr-default" data-id="${esc(a.id)}">Predeterminada</button>`}
            <a class="btn btn--outline btn--sm" href="#/address/${enc(a.id)}">Editar</a>
            <button type="button" class="btn btn--danger-text" data-action="addr-delete" data-id="${esc(a.id)}">Eliminar</button>
          </div>
        </div>`).join("") : `<p class="muted small" style="margin-bottom:10px">Aún no tienes direcciones guardadas.</p>`);
    return `${head}<div class="page">
      <div class="card">
        <div class="row"><h3>Mis datos</h3><button type="button" class="btn btn--outline btn--sm" data-action="edit-profile">Editar</button></div>
        <div class="row"><span class="muted">Nombre</span><span>${esc((p && p.name) || "—")}</span></div>
        <div class="row"><span class="muted">Teléfono</span><span>${esc((p && p.phone) || "—")}</span></div>
        <div class="row"><span class="muted">Correo</span><span>${esc(email)}</span></div>
      </div>
      <div class="card">
        <h3 style="margin-bottom:10px">Contraseña</h3>
        <div class="btn-row">
          <button type="button" class="btn btn--outline btn--sm" data-action="change-password">Cambiar contraseña</button>
          <button type="button" class="btn btn--outline btn--sm" data-action="send-reset-link">Enviar enlace por correo</button>
        </div>
      </div>
      <h2 class="section-title">Mis direcciones (${state.addresses.length}/${Addr.MAX_ADDRESSES})</h2>
      ${addrList}
      ${canAdd ? `<a class="btn btn--outline" href="#/address/new" style="margin-bottom:12px">+ Agregar dirección</a>`
        : `<p class="small muted center" style="margin-bottom:12px">Alcanzaste el máximo de ${Addr.MAX_ADDRESSES} direcciones. Elimina una para agregar otra.</p>`}
      <button type="button" class="btn" data-action="logout" style="margin-top:8px">Cerrar sesión</button>
    </div>`;
  }
};

// ---------- Editor de dirección (crear / editar) ----------
const AddressView = {
  nav: "profile",
  deps: [],
  render(params) {
    const isNew = params[0] === "new";
    const title = isNew ? "Nueva dirección" : "Editar dirección";
    const head = topbar({ title, back: true, fallback: "/profile" });
    if (!isNew && !state.loaded.addresses) return head + `<div class="page">${loading()}</div>`;
    const existing = isNew ? null : state.addresses.find((a) => a.id === params[0]);
    if (!isNew && !existing) return head + `<div class="page">${emptyState("bag", "No encontramos esta dirección.", "#/profile", "Volver al perfil")}</div>`;
    if (isNew && state.addresses.length >= Addr.MAX_ADDRESSES) {
      return head + `<div class="page">${emptyState("bag", `Ya tienes ${Addr.MAX_ADDRESSES} direcciones. Elimina una para agregar otra.`, "#/profile", "Volver al perfil")}</div>`;
    }
    editor = {
      id: existing ? existing.id : null,
      lat: existing ? Number(existing.latitude) : NaN,
      lng: existing ? Number(existing.longitude) : NaN,
      picker: null
    };
    const forcedDefault = isNew ? state.addresses.length === 0 : existing.isDefault === true;
    return `${head}<div class="page">
      <form data-form="address" novalidate>
        <div class="form-error" role="alert"></div>
        ${field("label", "Etiqueta (Casa, Trabajo…)", "text", `maxlength="30" value="${esc(existing ? existing.label : "")}"`)}
        <div class="field"><label for="addressText">Dirección</label>
          <textarea id="addressText" name="addressText" maxlength="200" placeholder="Calle principal, número, sector">${esc(existing ? existing.addressText : "")}</textarea></div>
        <div class="field"><label for="reference">Referencia (opcional)</label>
          <textarea id="reference" name="reference" maxlength="200" placeholder="Casa blanca, junto a la tienda…">${esc(existing ? existing.reference || "" : "")}</textarea></div>
        <div class="field"><label>Ubicación en el mapa</label>
          <div id="picker" class="map"></div>
          <p class="hint" id="pick-hint">${Number.isFinite(editor.lat) ? "Mueve el marcador o toca el mapa para ajustar." : "Toca el mapa para marcar el punto de entrega."}</p>
          <button type="button" class="btn btn--outline btn--sm" data-action="locate-me" style="margin-top:8px">Usar mi ubicación</button>
        </div>
        <label class="check"><input type="checkbox" name="isDefault" ${forcedDefault ? "checked disabled" : ""}> Usar como dirección predeterminada</label>
        <button type="submit" class="btn">Guardar dirección</button>
      </form>
    </div>`;
  },
  mount(params) {
    const el = document.getElementById("picker");
    if (!el) return;
    const s = state.settings;
    const hint = s && Number.isFinite(Number(s.latitude)) && Number.isFinite(Number(s.longitude)) && (Number(s.latitude) || Number(s.longitude))
      ? [Number(s.latitude), Number(s.longitude)] : undefined;
    editor.picker = Maps.pickPoint(el, {
      lat: editor.lat, lng: editor.lng, centerHint: hint,
      onPick(lat, lng) {
        editor.lat = lat; editor.lng = lng;
        const h = document.getElementById("pick-hint");
        if (h) h.textContent = "Ubicación marcada. Puedes mover el marcador para ajustarla.";
      }
    });
  }
};

// =====================================================================
// Acciones (data-action)
// =====================================================================
function navigate(path, opts = {}) {
  const hash = `#${path}`;
  if (opts.replace) location.replace(hash); else location.hash = hash;
}

function goBack(fallback) {
  if (history.length > 1) history.back(); else navigate(fallback, { replace: true });
}

const actions = {
  back(el) { goBack(el.dataset.fallback || "/home"); },

  "home-category"(el) {
    ui.homeCategory = el.dataset.id || "";
    HomeView.paint();
  },

  "qty-inc"() {
    ui.qty = Math.min(Cart.MAX_QTY_PER_PRODUCT, ui.qty + 1);
    syncQtyStepper();
  },
  "qty-dec"() {
    ui.qty = Math.max(1, ui.qty - 1);
    syncQtyStepper();
  },

  async "add-to-cart"(el) {
    const id = el.dataset.id;
    const currentQty = (state.cart.find((i) => i.productId === id) || {}).quantity || 0;
    if (currentQty >= Cart.MAX_QTY_PER_PRODUCT) {
      toast(`Ya tienes el máximo de ${Cart.MAX_QTY_PER_PRODUCT} unidades de este producto.`, "error");
      return;
    }
    el.disabled = true;
    try {
      const finalQty = await Cart.addToCart(state.user.uid, id, ui.qty, currentQty);
      const capped = finalQty < currentQty + ui.qty;
      ui.qty = 1;
      toast(capped ? `Se alcanzó el máximo de ${Cart.MAX_QTY_PER_PRODUCT} unidades.` : "Agregado al carrito", capped ? "info" : "success");
    } catch (err) {
      console.error("addToCart", err);
      toast("No se pudo agregar al carrito. Inténtalo de nuevo.", "error");
    } finally {
      el.disabled = false;
    }
  },

  async "cart-inc"(el) {
    const item = state.cart.find((i) => i.productId === el.dataset.id);
    if (!item) return;
    try { await Cart.setQuantity(state.user.uid, item.productId, item.quantity + 1); }
    catch (err) { console.error(err); toast("No se pudo actualizar el carrito.", "error"); }
  },
  async "cart-dec"(el) {
    const item = state.cart.find((i) => i.productId === el.dataset.id);
    if (!item || item.quantity <= 1) return;
    try { await Cart.setQuantity(state.user.uid, item.productId, item.quantity - 1); }
    catch (err) { console.error(err); toast("No se pudo actualizar el carrito.", "error"); }
  },
  async "cart-remove"(el) {
    try { await Cart.removeFromCart(state.user.uid, el.dataset.id); }
    catch (err) { console.error(err); toast("No se pudo eliminar el artículo.", "error"); }
  },

  "orders-tab"(el) {
    ui.ordersTab = el.dataset.tab === "past" ? "past" : "active";
    renderRoute({ keepScroll: true });
  },

  "edit-profile"() {
    const p = state.profile || {};
    openFormModal({
      title: "Editar mis datos",
      fieldsHtml:
        field("m-name", "Nombre completo", "text", `maxlength="80" value="${esc(p.name || "")}"`) +
        field("m-phone", "Teléfono", "tel", `maxlength="20" inputmode="tel" value="${esc(p.phone || "")}"`),
      async onSubmit(form) {
        const name = form.elements["m-name"].value.trim();
        const phone = form.elements["m-phone"].value.trim();
        if (!Auth.validName(name)) throw new Error("Escribe tu nombre completo.");
        if (!Auth.validPhone(phone)) throw new Error("Escribe un teléfono válido.");
        try { await Auth.updateProfileData(state.user.uid, { name, phone }); }
        catch (err) { console.error(err); throw new Error(Auth.authErrorMessage(err)); }
        toast("Datos actualizados", "success");
      }
    });
  },

  "change-password"() {
    openFormModal({
      title: "Cambiar contraseña",
      fieldsHtml:
        field("m-current", "Contraseña actual", "password", 'autocomplete="current-password"') +
        field("m-new", "Nueva contraseña", "password", 'autocomplete="new-password"') +
        field("m-confirm", "Confirmar nueva contraseña", "password", 'autocomplete="new-password"'),
      async onSubmit(form) {
        const cur = form.elements["m-current"].value;
        const next = form.elements["m-new"].value;
        const conf = form.elements["m-confirm"].value;
        if (!cur) throw new Error("Escribe tu contraseña actual.");
        if (next.length < Auth.MIN_PASSWORD) throw new Error(`La nueva contraseña debe tener al menos ${Auth.MIN_PASSWORD} caracteres.`);
        if (next !== conf) throw new Error("La confirmación no coincide con la nueva contraseña.");
        try { await Auth.changePassword(cur, next); }
        catch (err) {
          const code = (err && err.code) || "";
          if (code === "auth/wrong-password" || code === "auth/invalid-credential") throw new Error("La contraseña actual no es correcta.");
          throw new Error(Auth.authErrorMessage(err));
        }
        toast("Contraseña actualizada", "success");
      }
    });
  },

  async "send-reset-link"() {
    const email = state.user && state.user.email;
    if (!email) return;
    try {
      await Auth.sendReset(email);
      toast(`Enviamos un enlace a ${email}.`, "success");
    } catch (err) {
      toast(Auth.authErrorMessage(err), "error");
    }
  },

  async logout() {
    try { await Auth.logout(); } catch (err) { console.error(err); toast("No se pudo cerrar la sesión.", "error"); }
  },

  async "addr-default"(el) {
    try { await Addr.setDefaultAddress(el.dataset.id); toast("Dirección predeterminada actualizada", "success"); }
    catch (err) { console.error(err); toast(Addr.addressErrorMessage(err), "error"); }
  },

  async "addr-delete"(el) {
    const a = state.addresses.find((x) => x.id === el.dataset.id);
    if (!a) return;
    const ok = await confirmDialog({
      title: "Eliminar dirección",
      messageHtml: `<p>¿Eliminar “${esc(a.label)}”? Tus pedidos anteriores conservarán su dirección.</p>`,
      confirmText: "Eliminar"
    });
    if (!ok) return;
    try { await Addr.deleteAddress(a.id); toast("Dirección eliminada", "success"); }
    catch (err) { console.error(err); toast(Addr.addressErrorMessage(err), "error"); }
  },

  async "locate-me"() {
    try {
      const p = await Maps.locateDevice();
      if (editor.picker) editor.picker.setPoint(p.lat, p.lng, true);
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async "confirm-order"(el) {
    if (ui.submittingOrder) return;
    const lines = cartLines();
    const addr = checkoutAddress();
    const s = storeStatus();
    if (!addr || !lines.length || lines.some((l) => l.status !== "ok")) return;
    if (s.known && !s.open) { toast(s.message, "error"); return; }

    const t = cartTotals(lines);
    const ok = await confirmDialog({
      title: "¿Confirmar tu pedido?",
      messageHtml: `<p>${t.units} ${t.units === 1 ? "unidad" : "unidades"} · Total <strong>${money(t.totalCents)}</strong><br>
        Pago en efectivo al recibir.</p>
        <p><strong>Entrega en:</strong> ${esc(addr.label)} — ${esc(addr.addressText)}</p>
        <p class="small">El servidor verificará precios y disponibilidad. No podrás cancelar el pedido desde la app.</p>`,
      confirmText: "Confirmar pedido"
    });
    if (!ok) return;

    ui.submittingOrder = true;
    const btn = document.getElementById("confirm-btn");
    if (btn) { btn.disabled = true; btn.textContent = "Creando pedido…"; }
    const fingerprint = [state.user.uid, addr.id, ...state.cart.map((i) => `${i.productId}:${i.quantity}`).sort()].join("|");
    try {
      const result = await Orders.createOrder({ addressId: addr.id, fingerprint });
      ui.justCreated = result.orderId;
      ui.submittingOrder = false;
      ui.ordersTab = "active";
      toast("¡Pedido recibido!", "success");
      navigate(`/order/${enc(result.orderId)}`, { replace: true });
    } catch (err) {
      console.error("createOrder", err);
      ui.submittingOrder = false;
      const info = Orders.describeOrderError(err);
      if (info.kind === "unavailable_items") {
        const names = info.items.map((i) => {
          const local = state.productsById.get(i.productId) || state.extra.get(i.productId);
          return (i.name || (local && local.name) || "Producto no disponible");
        });
        const answer = await infoDialog({
          title: "Hay artículos por corregir",
          messageHtml: `<p>${esc(info.message)}</p>${names.length ? `<ul>${names.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}`,
          okText: "Ir al carrito"
        });
        if (answer === "ok") navigate("/cart");
      } else if (info.kind === "unknown_outcome") {
        const answer = await infoDialog({
          title: "No pudimos confirmar tu pedido",
          messageHtml: `<p>${esc(info.message)}</p>`,
          okText: "Ver mis pedidos",
          secondText: "Entendido"
        });
        if (answer === "ok") navigate("/orders");
      } else {
        await infoDialog({ title: info.kind === "store_closed" ? "Establecimiento cerrado" : "No se pudo crear el pedido", messageHtml: `<p>${esc(info.message)}</p>` });
      }
      renderRoute({ keepScroll: true });
    }
  }
};

function syncQtyStepper() {
  const q = document.getElementById("qty");
  if (q) q.textContent = String(ui.qty);
  const dec = document.querySelector('[data-action="qty-dec"]');
  const inc = document.querySelector('[data-action="qty-inc"]');
  if (dec) dec.disabled = ui.qty <= 1;
  if (inc) inc.disabled = ui.qty >= Cart.MAX_QTY_PER_PRODUCT;
}

// =====================================================================
// Formularios (data-form)
// =====================================================================
function formBusy(form, busy) {
  const b = form.querySelector('button[type="submit"]');
  if (!b) return;
  if (busy) { b.dataset.label = b.textContent; b.textContent = "Procesando…"; b.disabled = true; }
  else { if (b.dataset.label) b.textContent = b.dataset.label; b.disabled = false; }
}
function formError(form, message) {
  const box = form.querySelector(".form-error");
  if (box) box.textContent = message || "";
}

const forms = {
  async login(form) {
    const email = form.elements.email.value.trim().toLowerCase();
    const password = form.elements.password.value;
    formError(form, "");
    if (!Auth.validEmail(email)) return formError(form, "Escribe un correo válido.");
    if (!password) return formError(form, "Escribe tu contraseña.");
    formBusy(form, true);
    try { await Auth.login(email, password); }
    catch (err) { console.error("login", err); formError(form, Auth.authErrorMessage(err)); formBusy(form, false); }
  },

  async register(form) {
    const name = form.elements.namedItem("name").value.trim();
    const email = form.elements.email.value.trim().toLowerCase();
    const phone = form.elements.phone.value.trim();
    const password = form.elements.password.value;
    const confirm = form.elements.confirm.value;
    formError(form, "");
    if (!Auth.validName(name)) return formError(form, "Escribe tu nombre completo.");
    if (!Auth.validEmail(email)) return formError(form, "Escribe un correo válido.");
    if (!Auth.validPhone(phone)) return formError(form, "Escribe un teléfono válido (solo números, de 7 a 20 dígitos).");
    if (password.length < Auth.MIN_PASSWORD) return formError(form, `La contraseña debe tener al menos ${Auth.MIN_PASSWORD} caracteres.`);
    if (password !== confirm) return formError(form, "La confirmación no coincide con la contraseña.");
    formBusy(form, true);
    try {
      await Auth.register({ name, email, phone, password });
      toast("¡Cuenta creada!", "success");
    } catch (err) {
      console.error("register", err);
      const msg = Auth.authErrorMessage(err);
      formError(form, msg);
      toast(msg, "error"); // la pantalla puede haber cambiado si la sesión se revirtió
      formBusy(form, false);
    }
  },

  async recover(form) {
    const email = form.elements.email.value.trim().toLowerCase();
    formError(form, "");
    if (!Auth.validEmail(email)) return formError(form, "Escribe un correo válido.");
    formBusy(form, true);
    const done = () => {
      toast("Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.", "success");
      navigate("/login");
    };
    try { await Auth.sendReset(email); done(); }
    catch (err) {
      if (err && err.code === "auth/user-not-found") { done(); return; } // no revelar si el correo existe
      console.error("recover", err);
      formError(form, Auth.authErrorMessage(err));
      formBusy(form, false);
    }
  },

  async address(form) {
    const label = form.elements.label.value.trim();
    const addressText = form.elements.addressText.value.trim();
    const reference = form.elements.reference.value.trim();
    const wantsDefault = form.elements.isDefault.checked || form.elements.isDefault.disabled;
    formError(form, "");
    if (!label) return formError(form, "Escribe una etiqueta (por ejemplo, Casa).");
    if (addressText.length < 5) return formError(form, "Escribe la dirección completa.");
    if (!Number.isFinite(editor.lat) || !Number.isFinite(editor.lng)) return formError(form, "Marca el punto de entrega en el mapa.");
    formBusy(form, true);
    try {
      const res = await Addr.saveAddress({
        addressId: editor.id || undefined,
        label, addressText, reference,
        latitude: editor.lat, longitude: editor.lng,
        isDefault: wantsDefault
      });
      if (current && current.query.get("return") === "checkout" && res && res.addressId) ui.checkoutAddressId = res.addressId;
      toast("Dirección guardada", "success");
      goBack("/profile");
    } catch (err) {
      console.error("saveAddress", err);
      formError(form, Addr.addressErrorMessage(err));
      formBusy(form, false);
    }
  }
};

// =====================================================================
// Enrutador
// =====================================================================
const routes = [
  { re: /^\/login$/, view: LoginView, public: true },
  { re: /^\/register$/, view: RegisterView, public: true },
  { re: /^\/recover$/, view: RecoverView, public: true },
  { re: /^\/home$/, view: HomeView },
  { re: /^\/categories$/, view: CategoriesView },
  { re: /^\/category\/([^/]+)$/, view: CategoryView },
  { re: /^\/product\/([^/]+)$/, view: ProductView },
  { re: /^\/cart$/, view: CartView },
  { re: /^\/checkout$/, view: CheckoutView },
  { re: /^\/orders$/, view: OrdersView },
  { re: /^\/order\/([^/]+)$/, view: OrderView },
  { re: /^\/profile$/, view: ProfileView },
  { re: /^\/address\/([^/]+)$/, view: AddressView }
];

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function parseHash() {
  const raw = location.hash.replace(/^#/, "");
  const [path, qs] = raw.split("?");
  return { path: path || "", query: new URLSearchParams(qs || "") };
}

function renderRoute({ keepScroll = false } = {}) {
  if (!authReady) return;
  const { path, query } = parseHash();
  let match = null;
  let params = [];
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) { match = r; params = m.slice(1).map(safeDecode); break; }
  }
  const authed = !!state.user;
  if (!match) { navigate(authed ? "/home" : "/login", { replace: true }); return; }
  if (!authed && !match.public) { navigate("/login", { replace: true }); return; }
  if (authed && match.public) { navigate("/home", { replace: true }); return; }

  Maps.destroyAll();
  if (!keepScroll) closeModal();
  const y = keepScroll ? window.scrollY : 0;
  current = { view: match.view, params, query, path };
  viewEl.innerHTML = match.view.render(params, query);
  document.body.classList.toggle("no-nav", !authed || !!match.view.noNav);
  if (match.view.mount) match.view.mount(params, query);
  updateNav();
  window.scrollTo(0, y);
  ensureExtraProducts();
}

function updateNav() {
  const authed = !!state.user;
  const showNav = authed && !(current && current.view && current.view.noNav);
  navEl.hidden = !showNav;
  const active = current && current.view && current.view.nav;
  navEl.querySelectorAll("a[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === active));
  const badge = document.getElementById("cart-badge");
  const n = authed ? cartUnits() : 0;
  badge.hidden = n < 1;
  badge.textContent = n > 99 ? "99+" : String(n);
}

// Notifica que cambió un conjunto de datos; solo repinta si la vista actual depende de él.
function refresh(key) {
  updateNav();
  if (key === "cart" || key === "products") ensureExtraProducts();
  if (!current || !current.view) return;
  if (ui.submittingOrder && current.view === CheckoutView) return;
  const v = current.view;
  if (!v.deps || !v.deps.includes(key)) return;
  if (v.update) v.update(key, current); else renderRoute({ keepScroll: true });
}

// =====================================================================
// Eventos globales
// =====================================================================
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el, e); }
});

document.addEventListener("change", (e) => {
  const el = e.target.closest("[data-change]");
  if (!el) return;
  if (el.dataset.change === "select-address") {
    ui.checkoutAddressId = el.value;
    renderRoute({ keepScroll: true });
  }
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (el && el.dataset && el.dataset.input === "search") {
    ui.search = el.value;
    if (current && current.view && current.view.paint) current.view.paint(current.params);
  }
});

document.addEventListener("submit", (e) => {
  const form = e.target.closest("form[data-form]");
  if (!form) return;
  e.preventDefault();
  const fn = forms[form.dataset.form];
  if (fn) fn(form);
});

// Imagen de reemplazo cuando una URL no carga (los eventos "error" no burbujean: se captura).
document.addEventListener("error", (e) => {
  const t = e.target;
  if (t && t.tagName === "IMG" && t.hasAttribute("data-fallback") && !t.dataset.failed) {
    t.dataset.failed = "1";
    t.src = PLACEHOLDER_IMG;
  }
}, true);

window.addEventListener("hashchange", () => renderRoute());

// Botón "atrás" de Android.
document.addEventListener("deviceready", () => {
  document.addEventListener("backbutton", () => {
    if (isModalOpen()) { closeModal(); return; }
    const path = current ? current.path : "";
    const exit = () => { if (navigator.app && navigator.app.exitApp) navigator.app.exitApp(); };
    if (path === "/home" || path === "/login") { exit(); return; }
    if (["/categories", "/cart", "/orders", "/profile"].includes(path)) { navigate("/home"); return; }
    if (history.length > 1) history.back(); else exit();
  }, false);
}, false);

// =====================================================================
// Arranque
// =====================================================================
onAuthStateChanged(auth, (user) => {
  authReady = true;
  if (user) {
    if (!state.user || state.user.uid !== user.uid) {
      stopListeners();
      state = freshState();
      Object.assign(ui, freshUi());
      state.user = user;
      startListeners(user);
    }
  } else if (state.user) {
    stopListeners();
    state = freshState();
    Object.assign(ui, freshUi());
    Orders.clearPendingRequest();
  }
  renderRoute();
});
