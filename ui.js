// Utilidades de interfaz: escape HTML, formato, avisos y diálogos.

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// Importes en centavos -> "$1,25" (USD, coma decimal).
export function money(cents) {
  const n = Math.round(Number(cents) || 0);
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

const dateFmt = new Intl.DateTimeFormat("es-EC", {
  day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
});

export function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts.seconds === "number") return ts.seconds * 1000;
  return 0;
}

export function formatDate(ts) {
  const ms = toMillis(ts);
  return ms ? dateFmt.format(new Date(ms)) : "—";
}

// Solo se aceptan imágenes con URL HTTPS; cualquier otra cosa usa la imagen de reemplazo.
export function safeImageUrl(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}

const PLACEHOLDER_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 120'><rect width='120' height='120' fill='#EEEEEE'/>" +
  "<g fill='none' stroke='#BDBDBD' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>" +
  "<rect x='30' y='34' width='60' height='52' rx='6'/><circle cx='47' cy='52' r='6'/><path d='M34 82l20-20 14 14 10-10 12 12'/></g></svg>";
export const PLACEHOLDER_IMG = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(PLACEHOLDER_SVG);

// Imagen con respaldo: si la URL es inválida o no carga, app.js la sustituye por la de reemplazo.
export function imgTag(url, alt, cls) {
  const src = safeImageUrl(url) || PLACEHOLDER_IMG;
  return `<img class="${esc(cls)}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer" data-fallback>`;
}

export function icon(name) {
  const paths = {
    back: "<path d='M15 5l-7 7 7 7'/>",
    bag: "<path d='M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0'/>",
    receipt: "<path d='M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'/>",
    cart: "<path d='M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2'/><circle cx='9' cy='20' r='1'/><circle cx='17' cy='20' r='1'/>",
    scooter: "<circle cx='6' cy='17' r='3'/><circle cx='18' cy='17' r='3'/><path d='M9 17h6l-3-8H8M15 17l2-8h2'/>"
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ""}</svg>`;
}

// ---------- Avisos (toast) ----------
export function toast(message, type = "info") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => el.remove(), type === "error" ? 5200 : 3000);
}

// ---------- Modales ----------
let modalCleanup = null;

export function isModalOpen() {
  return !!document.querySelector("#modal-root .modal-backdrop");
}

export function closeModal() {
  const root = document.getElementById("modal-root");
  if (root) root.innerHTML = "";
  if (modalCleanup) {
    const fn = modalCleanup;
    modalCleanup = null;
    fn();
  }
}

function buildModal(contentHtml) {
  closeModal();
  const root = document.getElementById("modal-root");
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = contentHtml;
  backdrop.appendChild(modal);
  root.appendChild(backdrop);
  return { backdrop, modal };
}

// Diálogo de confirmación. Devuelve una promesa con true/false.
export function confirmDialog({ title, messageHtml, confirmText = "Aceptar", cancelText = "Cancelar" }) {
  return new Promise((resolve) => {
    const { backdrop, modal } = buildModal(
      `<h2>${esc(title)}</h2><div>${messageHtml || ""}</div>
       <div class="btn-row">
         <button type="button" class="btn btn--outline" data-role="cancel">${esc(cancelText)}</button>
         <button type="button" class="btn" data-role="ok">${esc(confirmText)}</button>
       </div>`
    );
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      modalCleanup = null;
      closeModal();
      resolve(value);
    };
    modalCleanup = () => { if (!done) { done = true; resolve(false); } };
    modal.querySelector('[data-role="cancel"]').addEventListener("click", () => finish(false));
    modal.querySelector('[data-role="ok"]').addEventListener("click", () => finish(true));
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) finish(false); });
  });
}

// Diálogo informativo con un solo botón (y un segundo opcional).
export function infoDialog({ title, messageHtml, okText = "Entendido", secondText = null }) {
  return new Promise((resolve) => {
    const { backdrop, modal } = buildModal(
      `<h2>${esc(title)}</h2><div>${messageHtml || ""}</div>
       <div class="btn-row">
         ${secondText ? `<button type="button" class="btn btn--outline" data-role="second">${esc(secondText)}</button>` : ""}
         <button type="button" class="btn" data-role="ok">${esc(okText)}</button>
       </div>`
    );
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      modalCleanup = null;
      closeModal();
      resolve(value);
    };
    modalCleanup = () => { if (!done) { done = true; resolve("dismissed"); } };
    modal.querySelector('[data-role="ok"]').addEventListener("click", () => finish("ok"));
    const second = modal.querySelector('[data-role="second"]');
    if (second) second.addEventListener("click", () => finish("second"));
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) finish("dismissed"); });
  });
}

// Modal con formulario. onSubmit(formElement) debe lanzar un Error con mensaje legible si falla.
export function openFormModal({ title, fieldsHtml, submitText = "Guardar", onSubmit }) {
  const { backdrop, modal } = buildModal(
    `<h2>${esc(title)}</h2>
     <form novalidate>
       <div class="form-error" role="alert"></div>
       ${fieldsHtml}
       <div class="btn-row">
         <button type="button" class="btn btn--outline" data-role="cancel">Cancelar</button>
         <button type="submit" class="btn">${esc(submitText)}</button>
       </div>
     </form>`
  );
  const form = modal.querySelector("form");
  const errorBox = modal.querySelector(".form-error");
  const submitBtn = form.querySelector('button[type="submit"]');
  modal.querySelector('[data-role="cancel"]').addEventListener("click", closeModal);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeModal(); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorBox.textContent = "";
    submitBtn.disabled = true;
    try {
      await onSubmit(form);
      closeModal();
    } catch (err) {
      errorBox.textContent = err && err.message ? err.message : "No se pudo completar la acción.";
      submitBtn.disabled = false;
    }
  });
  const first = form.querySelector("input, textarea");
  if (first) setTimeout(() => first.focus(), 50);
}
