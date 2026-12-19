"use strict";
// Lógica pura (sin Firebase) de las Cloud Functions, aislada para poder probarla.

const MAX_ADDRESSES = 5;
const MAX_QTY = 99;
// Tope técnico de líneas por pedido: una transacción de Firestore admite como máximo
// 500 escrituras y el pedido borra una por cada línea del carrito. No es una regla de negocio.
const MAX_CART_ITEMS = 200;

class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = "InputError";
    this.field = field;
  }
}

// Comisión: USD 0,50 por las primeras 3 unidades + USD 0,25 por cada unidad adicional.
function commissionCents(totalUnits) {
  if (!Number.isInteger(totalUnits) || totalUnits < 1) {
    throw new RangeError("totalUnits debe ser un entero >= 1");
  }
  return 50 + 25 * Math.max(0, totalUnits - 3);
}

function cleanText(value, field, label, { min, max }) {
  if (typeof value !== "string") throw new InputError(`${label} no es válido.`, field);
  const v = value.replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  if (v.length < min) {
    throw new InputError(min === 1 ? `${label} es obligatorio.` : `${label} es demasiado corto.`, field);
  }
  if (v.length > max) throw new InputError(`${label} supera los ${max} caracteres.`, field);
  return v;
}

function cleanCoordinate(value, field, label, limit) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new InputError(`${label} no es válida.`, field);
  }
  return Math.round(value * 1e6) / 1e6;
}

// Valida y normaliza los datos de una dirección. Lanza InputError si algo no es válido.
function validateAddressInput(data) {
  if (!data || typeof data !== "object") throw new InputError("Datos de dirección no válidos.", null);
  return {
    label: cleanText(data.label, "label", "La etiqueta", { min: 1, max: 30 }),
    addressText: cleanText(data.addressText, "addressText", "La dirección", { min: 5, max: 200 }),
    reference: data.reference === undefined || data.reference === null
      ? ""
      : cleanText(data.reference, "reference", "La referencia", { min: 0, max: 200 }),
    latitude: cleanCoordinate(data.latitude, "latitude", "La latitud", 90),
    longitude: cleanCoordinate(data.longitude, "longitude", "La longitud", 180)
  };
}

// Devuelve el id de la dirección que debe quedar como predeterminada.
// entries: [{ id, isDefault, createdAtMs }]. Garantiza exactamente una si hay direcciones.
function resolveDefaultId(entries, preferredId) {
  if (entries.length === 0) return null;
  if (preferredId && entries.some((e) => e.id === preferredId)) return preferredId;
  const byAge = [...entries].sort((a, b) => (a.createdAtMs - b.createdAtMs) || a.id.localeCompare(b.id));
  const existing = byAge.find((e) => e.isDefault === true);
  return (existing || byAge[0]).id;
}

// Construye las líneas del pedido con los precios VIGENTES de "productos".
// cartItems: [{ productId, quantity, addedAtMs }]
// products: Map(productId -> datos del producto | null)
// Devuelve { lines, unavailable, totals }. Si hay artículos no disponibles, totals es null.
function buildOrderLines(cartItems, products) {
  const sorted = [...cartItems].sort((a, b) => (a.addedAtMs - b.addedAtMs) || a.productId.localeCompare(b.productId));
  const lines = [];
  const unavailable = [];

  for (const item of sorted) {
    const p = products.get(item.productId);
    if (!p) {
      unavailable.push({ productId: item.productId, name: null, reason: "missing" });
      continue;
    }
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (p.available !== true) {
      unavailable.push({ productId: item.productId, name: name || null, reason: "unavailable" });
      continue;
    }
    if (!name || !Number.isSafeInteger(p.priceCents) || p.priceCents < 0) {
      unavailable.push({ productId: item.productId, name: name || null, reason: "invalid" });
      continue;
    }
    lines.push({
      productId: item.productId,
      name,
      unitPriceCents: p.priceCents,
      quantity: item.quantity,
      lineTotalCents: p.priceCents * item.quantity
    });
  }

  if (unavailable.length > 0) return { lines, unavailable, totals: null };

  const totalUnits = lines.reduce((sum, l) => sum + l.quantity, 0);
  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
  const commission = commissionCents(totalUnits);
  const totalCents = subtotalCents + commission;
  if (!Number.isSafeInteger(totalCents)) {
    throw new RangeError("El total del pedido excede el rango permitido.");
  }
  return {
    lines,
    unavailable,
    totals: { totalUnits, subtotalCents, commissionCents: commission, totalCents }
  };
}

module.exports = {
  MAX_ADDRESSES,
  MAX_QTY,
  MAX_CART_ITEMS,
  InputError,
  commissionCents,
  validateAddressInput,
  resolveDefaultId,
  buildOrderLines
};
