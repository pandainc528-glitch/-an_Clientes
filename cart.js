// Carrito persistente por usuario: users/{uid}/cart/{productId}.
// El carrito NO guarda precios: el backend toma el precio vigente de "productos" al crear el pedido.
// Los importes calculados aquí son solo informativos para mostrar al cliente.

import {
  db, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp
} from "./firebase-init.js";

export const MAX_QTY_PER_PRODUCT = 99; // límite también aplicado por firestore.rules

const cartCol = (uid) => collection(db, "users", uid, "cart");
const cartDoc = (uid, productId) => doc(db, "users", uid, "cart", productId);

export function listenCart(uid, onData, onError) {
  return onSnapshot(cartCol(uid), (snap) => {
    const items = snap.docs.map((d) => {
      const data = d.data();
      return { productId: d.id, quantity: Number(data.quantity) || 0, addedAt: data.addedAt };
    });
    items.sort((a, b) => {
      const ta = a.addedAt && a.addedAt.toMillis ? a.addedAt.toMillis() : Number.MAX_SAFE_INTEGER;
      const tb = b.addedAt && b.addedAt.toMillis ? b.addedAt.toMillis() : Number.MAX_SAFE_INTEGER;
      return ta - tb || a.productId.localeCompare(b.productId);
    });
    onData(items);
  }, onError);
}

// Agrega "quantity" unidades; si ya existe, suma sin pasar de 99. Devuelve la cantidad final.
export async function addToCart(uid, productId, quantity, currentQty = 0) {
  const finalQty = Math.min(MAX_QTY_PER_PRODUCT, currentQty + quantity);
  const create = () => setDoc(cartDoc(uid, productId), {
    productId,
    quantity: finalQty,
    addedAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  if (currentQty > 0) {
    try {
      await updateDoc(cartDoc(uid, productId), { quantity: finalQty, updatedAt: serverTimestamp() });
    } catch (err) {
      // El artículo pudo eliminarse desde otro dispositivo justo antes de actualizar.
      if (err && err.code === "not-found") await create(); else throw err;
    }
  } else {
    await create();
  }
  return finalQty;
}

export function setQuantity(uid, productId, quantity) {
  const q = Math.max(1, Math.min(MAX_QTY_PER_PRODUCT, Math.trunc(quantity)));
  return updateDoc(cartDoc(uid, productId), { quantity: q, updatedAt: serverTimestamp() });
}

export function removeFromCart(uid, productId) {
  return deleteDoc(cartDoc(uid, productId));
}

// Comisión: USD 0,50 por las primeras 3 unidades + USD 0,25 por cada unidad adicional.
// (Misma fórmula que el backend; el backend es quien manda al crear el pedido.)
export function commissionCents(totalUnits) {
  if (totalUnits < 1) return 0;
  return 50 + 25 * Math.max(0, totalUnits - 3);
}

// lines: [{ quantity, product }] donde product = null o { priceCents, available }
export function summarize(lines) {
  let units = 0;
  let subtotal = 0;
  for (const line of lines) {
    if (!line.product || line.product.available !== true) continue;
    const price = Number(line.product.priceCents) || 0;
    units += line.quantity;
    subtotal += price * line.quantity;
  }
  const commission = commissionCents(units);
  return { units, subtotalCents: subtotal, commissionCents: commission, totalCents: subtotal + commission };
}
