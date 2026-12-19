// Pedidos. Los pedidos solo se CREAN mediante la Cloud Function createOrder (el backend
// recalcula precios, comisión y total, y comprueba tienda abierta y disponibilidad).
// El cliente únicamente lee sus pedidos; no puede cancelarlos ni modificarlos.

import { db, functions, auth, collection, query, where, onSnapshot, httpsCallable } from "./firebase-init.js";
import { toMillis } from "./ui.js";

export const STATUS = {
  received: { label: "Recibido", final: false },
  on_the_way: { label: "En camino", final: false },
  delivered: { label: "Entregado", final: true },
  not_delivered: { label: "No entregado", final: true }
};

export const FAILURE_REASONS = {
  recipient_absent: "Destinatario ausente",
  other: "Otro motivo"
};

export function statusLabel(status) {
  return (STATUS[status] && STATUS[status].label) || String(status || "—");
}

export function isActive(order) {
  return order.status === "received" || order.status === "on_the_way";
}

export function listenOrders(uid, onData, onError) {
  // La consulta incluye userId == uid, como exigen las reglas. Se ordena en el cliente
  // (más recientes primero) para no depender de un índice compuesto.
  const q = query(collection(db, "orders"), where("userId", "==", uid));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    list.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    onData(list);
  }, onError);
}

// ---------- Idempotencia ----------
// El identificador de la solicitud se conserva mientras el pedido (mismo carrito y dirección)
// no se haya creado, de modo que un doble toque o un reintento tras un corte de red nunca
// genere dos pedidos: el backend usa "uid_requestId" como id del documento.
let pending = null;

function newRequestId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function requestIdFor(fingerprint) {
  if (!pending || pending.fingerprint !== fingerprint) {
    pending = { fingerprint, requestId: newRequestId() };
  }
  return pending.requestId;
}

export function clearPendingRequest() {
  pending = null;
}

let inFlight = false;

// Devuelve { orderId, alreadyCreated, totalCents, ... }
export async function createOrder({ addressId, fingerprint }) {
  if (inFlight) throw Object.assign(new Error("Ya se está procesando tu pedido."), { code: "client/in-flight" });
  if (!auth.currentUser) throw Object.assign(new Error("Sesión no válida."), { code: "functions/unauthenticated" });
  inFlight = true;
  try {
    const res = await httpsCallable(functions, "createOrder")({
      addressId,
      requestId: requestIdFor(fingerprint)
    });
    clearPendingRequest();
    return res.data;
  } finally {
    inFlight = false;
  }
}

// Traduce el error de createOrder a algo que la interfaz pueda mostrar.
// kind: "unavailable_items" | "store_closed" | "unknown_outcome" | "message"
export function describeOrderError(err) {
  const code = (err && err.code) || "";
  const details = (err && err.details) || {};
  if (details.code === "PRODUCT_UNAVAILABLE") {
    return {
      kind: "unavailable_items",
      message: err.message || "Algunos artículos ya no están disponibles.",
      items: Array.isArray(details.items) ? details.items : []
    };
  }
  if (details.code === "STORE_CLOSED") {
    return { kind: "store_closed", message: err.message || "El establecimiento está cerrado." };
  }
  if (code === "client/in-flight") return { kind: "message", message: err.message };
  if (code === "functions/unauthenticated") {
    return { kind: "message", message: "Tu sesión expiró. Vuelve a iniciar sesión." };
  }
  if (code === "functions/failed-precondition" || code === "functions/invalid-argument" || code === "functions/not-found") {
    return { kind: "message", message: err.message || "No se pudo crear el pedido." };
  }
  // Red caída, tiempo agotado o error interno: no sabemos si el pedido llegó a crearse.
  return {
    kind: "unknown_outcome",
    message: "No pudimos confirmar si tu pedido se creó. Revisa “Mis pedidos” antes de intentarlo de nuevo."
  };
}
