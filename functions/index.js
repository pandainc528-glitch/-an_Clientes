"use strict";
// Delivery System · Cloud Functions (Fase 1: operaciones del cliente)
//
// Funciones incluidas: createOrder, saveAddress, deleteAddress, setDefaultAddress.
// Las funciones administrativas (updateOrderStatus, markPaymentPaid, approveAdmin)
// pertenecen a la Fase 2 y NO se implementan hasta recibir autorización expresa.
//
// El Admin SDK NO está limitado por firestore.rules: cada función valida por sí misma
// UID, tipos, rangos y campos permitidos.

const { onCall, HttpsError } = require("firebase-functions/https");
const { setGlobalOptions } = require("firebase-functions/options");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");

const {
  MAX_ADDRESSES, MAX_QTY, MAX_CART_ITEMS,
  InputError, validateAddressInput, resolveDefaultId, buildOrderLines
} = require("./lib");

initializeApp();
const db = getFirestore();

// Región alineada con Firestore (southamerica-west1).
setGlobalOptions({ region: "southamerica-west1", maxInstances: 10 });

// ---------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------
function requireAuth(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  }
  return request.auth.uid;
}

function requireObject(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Solicitud no válida.");
  }
  return data;
}

function requireId(value, field) {
  // Los ids de documento de Firestore generados por la app son alfanuméricos.
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpsError("invalid-argument", `Valor no válido: ${field}.`);
  }
  return value;
}

function toHttpsError(err) {
  if (err instanceof HttpsError) return err;
  if (err instanceof InputError) {
    return new HttpsError("invalid-argument", err.message, { code: "INVALID_INPUT", field: err.field || null });
  }
  logger.error("Error inesperado", err);
  return new HttpsError("internal", "Ocurrió un error inesperado. Inténtalo de nuevo.");
}

const millis = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0);

// ---------------------------------------------------------------------
// createOrder
// ---------------------------------------------------------------------
// Entrada: { addressId, requestId }
//  - requestId: identificador generado por el cliente (idempotencia). El pedido se guarda
//    en orders/{uid}_{requestId}; repetir la misma solicitud devuelve el pedido ya creado.
// El backend ignora cualquier precio, comisión o total enviado por el cliente.
exports.createOrder = onCall(async (request) => {
  try {
    const uid = requireAuth(request);
    const data = requireObject(request.data);
    const addressId = requireId(data.addressId, "addressId");
    if (typeof data.requestId !== "string" || !/^[A-Za-z0-9-]{16,64}$/.test(data.requestId)) {
      throw new HttpsError("invalid-argument", "Valor no válido: requestId.");
    }

    const orderRef = db.collection("orders").doc(`${uid}_${data.requestId}`);
    const settingsRef = db.doc("settings/general");
    const cartRef = db.collection("users").doc(uid).collection("cart");
    const addressRef = db.collection("users").doc(uid).collection("addresses").doc(addressId);

    return await db.runTransaction(async (tx) => {
      // 1) Lecturas (todas antes de cualquier escritura)
      const [existing, settingsSnap, cartSnap, addressSnap] = await Promise.all([
        tx.get(orderRef), tx.get(settingsRef), tx.get(cartRef), tx.get(addressRef)
      ]);

      // Idempotencia: la misma solicitud ya fue procesada.
      if (existing.exists) {
        const o = existing.data();
        return { orderId: orderRef.id, alreadyCreated: true, totalCents: o.totalCents };
      }

      // 2) Establecimiento abierto
      const settings = settingsSnap.exists ? settingsSnap.data() : null;
      if (!settings || settings.isOpen !== true) {
        const message = (settings && typeof settings.closedMessage === "string" && settings.closedMessage.trim())
          || "El establecimiento está cerrado por ahora.";
        throw new HttpsError("failed-precondition", message, { code: "STORE_CLOSED" });
      }

      // 3) Carrito
      if (cartSnap.empty) {
        throw new HttpsError("failed-precondition", "Tu carrito está vacío.", { code: "EMPTY_CART" });
      }
      if (cartSnap.size > MAX_CART_ITEMS) {
        throw new HttpsError("failed-precondition",
          `Tu carrito tiene demasiados artículos distintos (máximo ${MAX_CART_ITEMS}).`, { code: "CART_TOO_LARGE" });
      }
      const cartItems = cartSnap.docs.map((d) => {
        const c = d.data();
        if (!Number.isInteger(c.quantity) || c.quantity < 1 || c.quantity > MAX_QTY) {
          throw new HttpsError("failed-precondition",
            "Hay una cantidad no válida en tu carrito. Corrígela e inténtalo de nuevo.",
            { code: "INVALID_CART_ITEM", productId: d.id });
        }
        return { productId: d.id, quantity: c.quantity, addedAtMs: millis(c.addedAt) };
      });

      // 4) Dirección
      if (!addressSnap.exists) {
        throw new HttpsError("failed-precondition", "La dirección seleccionada ya no existe.", { code: "ADDRESS_NOT_FOUND" });
      }
      const a = addressSnap.data();
      const deliveryAddress = {
        label: String(a.label || ""),
        addressText: String(a.addressText || ""),
        reference: String(a.reference || ""),
        latitude: a.latitude,
        longitude: a.longitude
      };
      if (!Number.isFinite(deliveryAddress.latitude) || !Number.isFinite(deliveryAddress.longitude) || !deliveryAddress.addressText) {
        throw new HttpsError("failed-precondition", "La dirección seleccionada está incompleta. Edítala e inténtalo de nuevo.", { code: "ADDRESS_INVALID" });
      }

      // 5) Productos con el precio vigente (dentro de la transacción)
      const productRefs = cartItems.map((i) => db.collection("productos").doc(i.productId));
      const productSnaps = await tx.getAll(...productRefs);
      const products = new Map(productSnaps.map((s) => [s.id, s.exists ? s.data() : null]));

      const { lines, unavailable, totals } = buildOrderLines(cartItems, products);
      if (unavailable.length > 0) {
        throw new HttpsError("failed-precondition",
          "Algunos artículos ya no están disponibles. Retíralos o corrígelos para continuar.",
          { code: "PRODUCT_UNAVAILABLE", items: unavailable });
      }

      // 6) Escritura: pedido + vaciado del carrito (atómico)
      const now = Timestamp.now();
      tx.set(orderRef, {
        userId: uid,
        items: lines,
        deliveryAddress,
        totalUnits: totals.totalUnits,
        subtotalCents: totals.subtotalCents,
        commissionCents: totals.commissionCents,
        totalCents: totals.totalCents,
        paymentMethod: "cash",
        paymentStatus: "pending",
        status: "received",
        failureReason: null,
        failureDescription: null,
        createdAt: now,
        updatedAt: now,
        statusUpdatedAt: now,
        statusHistory: [{ status: "received", changedAt: now, changedBy: uid }]
      });
      cartSnap.docs.forEach((d) => tx.delete(d.ref));

      return { orderId: orderRef.id, alreadyCreated: false, ...totals };
    });
  } catch (err) {
    throw toHttpsError(err);
  }
});

// ---------------------------------------------------------------------
// Direcciones (máximo cinco, una única predeterminada)
// ---------------------------------------------------------------------
const addressesCol = (uid) => db.collection("users").doc(uid).collection("addresses");

const toEntries = (snap) => snap.docs.map((d) => ({
  id: d.id, ref: d.ref, isDefault: d.data().isDefault === true, createdAtMs: millis(d.data().createdAt)
}));

// Aplica el invariante "exactamente una predeterminada" escribiendo solo lo que cambia.
function applyDefaults(tx, entries, defaultId, now, skipIds = new Set()) {
  for (const e of entries) {
    if (skipIds.has(e.id)) continue;
    const should = e.id === defaultId;
    if (e.isDefault !== should) tx.update(e.ref, { isDefault: should, updatedAt: now });
  }
}

// Entrada: { addressId?, label, addressText, reference?, latitude, longitude, isDefault? }
exports.saveAddress = onCall(async (request) => {
  try {
    const uid = requireAuth(request);
    const data = requireObject(request.data);
    const fields = validateAddressInput(data);
    const addressId = data.addressId === undefined || data.addressId === null ? null : requireId(data.addressId, "addressId");
    const wantsDefault = data.isDefault === true;

    const savedId = await db.runTransaction(async (tx) => {
      const snap = await tx.get(addressesCol(uid));
      const entries = toEntries(snap);
      const now = Timestamp.now();

      if (addressId === null) {
        if (entries.length >= MAX_ADDRESSES) {
          throw new HttpsError("failed-precondition",
            `Solo puedes guardar hasta ${MAX_ADDRESSES} direcciones. Elimina una para agregar otra.`, { code: "ADDRESS_LIMIT" });
        }
        const ref = addressesCol(uid).doc();
        const makeDefault = entries.length === 0 || wantsDefault;
        const all = [...entries, { id: ref.id, ref, isDefault: false, createdAtMs: now.toMillis() }];
        const defaultId = resolveDefaultId(all, makeDefault ? ref.id : null);
        tx.set(ref, { ...fields, isDefault: defaultId === ref.id, createdAt: now, updatedAt: now });
        applyDefaults(tx, entries, defaultId, now);
        return ref.id;
      }

      const current = entries.find((e) => e.id === addressId);
      if (!current) throw new HttpsError("not-found", "La dirección no existe.", { code: "ADDRESS_NOT_FOUND" });
      const defaultId = resolveDefaultId(entries, wantsDefault ? addressId : null);
      tx.update(current.ref, { ...fields, isDefault: defaultId === addressId, updatedAt: now });
      applyDefaults(tx, entries, defaultId, now, new Set([addressId]));
      return addressId;
    });

    return { addressId: savedId };
  } catch (err) {
    throw toHttpsError(err);
  }
});

// Entrada: { addressId }. Si se elimina la predeterminada, la dirección más antigua pasa a serlo.
exports.deleteAddress = onCall(async (request) => {
  try {
    const uid = requireAuth(request);
    const data = requireObject(request.data);
    const addressId = requireId(data.addressId, "addressId");

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(addressesCol(uid));
      const entries = toEntries(snap);
      const target = entries.find((e) => e.id === addressId);
      if (!target) throw new HttpsError("not-found", "La dirección no existe.", { code: "ADDRESS_NOT_FOUND" });

      const remaining = entries.filter((e) => e.id !== addressId);
      const now = Timestamp.now();
      tx.delete(target.ref);
      applyDefaults(tx, remaining, resolveDefaultId(remaining, null), now);
    });

    return { ok: true };
  } catch (err) {
    throw toHttpsError(err);
  }
});

// Entrada: { addressId }. Marca una dirección como predeterminada y desmarca las demás.
exports.setDefaultAddress = onCall(async (request) => {
  try {
    const uid = requireAuth(request);
    const data = requireObject(request.data);
    const addressId = requireId(data.addressId, "addressId");

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(addressesCol(uid));
      const entries = toEntries(snap);
      if (!entries.some((e) => e.id === addressId)) {
        throw new HttpsError("not-found", "La dirección no existe.", { code: "ADDRESS_NOT_FOUND" });
      }
      applyDefaults(tx, entries, addressId, Timestamp.now());
    });

    return { ok: true };
  } catch (err) {
    throw toHttpsError(err);
  }
});
