// Direcciones del cliente: users/{uid}/addresses/{addressId}.
// Las lecturas son directas; las ESCRITURAS pasan por Cloud Functions (saveAddress,
// deleteAddress, setDefaultAddress) para garantizar el máximo de cinco y una única
// dirección predeterminada. firestore.rules bloquea la escritura directa.

import { db, functions, collection, onSnapshot, httpsCallable } from "./firebase-init.js";

export const MAX_ADDRESSES = 5;

export function listenAddresses(uid, onData, onError) {
  return onSnapshot(collection(db, "users", uid, "addresses"), (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // Predeterminada primero; después por antigüedad.
    list.sort((a, b) => {
      if (!!a.isDefault !== !!b.isDefault) return a.isDefault ? -1 : 1;
      const ta = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
      return ta - tb;
    });
    onData(list);
  }, onError);
}

const call = (name) => httpsCallable(functions, name);

// data: { addressId?, label, addressText, reference, latitude, longitude, isDefault }
export async function saveAddress(data) {
  const res = await call("saveAddress")(data);
  return res.data; // { addressId }
}

export async function deleteAddress(addressId) {
  await call("deleteAddress")({ addressId });
}

export async function setDefaultAddress(addressId) {
  await call("setDefaultAddress")({ addressId });
}

// Mensaje legible para errores de las funciones de direcciones.
export function addressErrorMessage(err) {
  const code = (err && err.code) || "";
  if (code === "functions/invalid-argument" || code === "functions/failed-precondition" || code === "functions/not-found") {
    return err.message || "No se pudo guardar la dirección.";
  }
  if (code === "functions/unauthenticated") return "Tu sesión expiró. Vuelve a iniciar sesión.";
  if (code === "functions/unavailable" || code === "functions/deadline-exceeded") return "Sin conexión con el servidor. Inténtalo de nuevo.";
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}
