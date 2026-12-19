// Catálogo unificado (restaurante + supermercado): categorías y productos.
// Colecciones de Firestore: "categories" y "productos" (nombre según el contrato de datos).

import { db, collection, doc, getDoc, query, where, onSnapshot } from "./firebase-init.js";

const CATEGORIES = "categories";
const PRODUCTS = "productos";

export function listenCategories(onData, onError) {
  const q = query(collection(db, CATEGORIES), where("active", "==", true));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // Orden por el campo "order" y, a igualdad, por nombre (se ordena en el cliente para no exigir índices compuestos).
    list.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) ||
      String(a.name || "").localeCompare(String(b.name || ""), "es"));
    onData(list);
  }, onError);
}

export function listenProducts(onData, onError) {
  const q = query(collection(db, PRODUCTS), where("available", "==", true));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "es"));
    onData(list);
  }, onError);
}

// Lectura puntual (p. ej. artículos del carrito que ya no están disponibles).
export async function fetchProduct(productId) {
  const snap = await getDoc(doc(db, PRODUCTS, productId));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// Búsqueda por nombre sin distinguir mayúsculas ni acentos.
export function normalizeText(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function filterProducts(products, { search = "", categoryId = "" } = {}) {
  const term = normalizeText(search);
  return products.filter((p) =>
    (!categoryId || p.categoryId === categoryId) &&
    (!term || normalizeText(p.name).includes(term)));
}
