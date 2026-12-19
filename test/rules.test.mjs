// Pruebas de firestore.rules con Firebase Emulator Suite.
// Ejecutar con:  npm run test:rules   (requiere Java 21+ y `npm install` en la raíz)
//
// ESTADO: escritas pero NO ejecutadas en el entorno de desarrollo (el emulador no se pudo
// iniciar allí). Deben ejecutarse en tu equipo antes de desplegar las reglas.

import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import {
  initializeTestEnvironment, assertSucceeds, assertFails
} from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where, Timestamp
} from "firebase/firestore";

let env;
const ts = () => Timestamp.now();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-delivery",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") }
  });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const asUser = (uid, email = `${uid}@test.com`) => env.authenticatedContext(uid, { email }).firestore();
const asAdmin = () => env.authenticatedContext("adm", { email: "adm@test.com", admin: true }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const seed = (fn) => env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));

// ---------- users ----------
const profile = (email = "ana@test.com") => ({ name: "Ana", email, phone: "0999999999", createdAt: ts(), updatedAt: ts() });

test("users: el dueño crea su perfil con los campos permitidos", async () => {
  await assertSucceeds(setDoc(doc(asUser("ana"), "users/ana"), profile()));
});
test("users: no se puede crear con campos extra ni con otro correo ni en otro uid", async () => {
  await assertFails(setDoc(doc(asUser("ana"), "users/ana"), { ...profile(), role: "admin" }));
  await assertFails(setDoc(doc(asUser("ana"), "users/ana"), profile("otro@test.com")));
  await assertFails(setDoc(doc(asUser("ana"), "users/bob"), profile()));
  await assertFails(setDoc(doc(anon(), "users/ana"), profile()));
});
test("users: lectura solo del dueño o admin", async () => {
  await seed((db) => setDoc(doc(db, "users/ana"), profile()));
  await assertSucceeds(getDoc(doc(asUser("ana"), "users/ana")));
  await assertSucceeds(getDoc(doc(asAdmin(), "users/ana")));
  await assertFails(getDoc(doc(asUser("bob"), "users/ana")));
  await assertFails(getDoc(doc(anon(), "users/ana")));
});
test("users: solo se editan nombre y teléfono; no se borra", async () => {
  await seed((db) => setDoc(doc(db, "users/ana"), profile()));
  const db = asUser("ana");
  await assertSucceeds(updateDoc(doc(db, "users/ana"), { name: "Ana M.", phone: "0988888888", updatedAt: ts() }));
  await assertFails(updateDoc(doc(db, "users/ana"), { email: "nuevo@test.com" }));
  await assertFails(updateDoc(doc(db, "users/ana"), { createdAt: ts() }));
  await assertFails(deleteDoc(doc(db, "users/ana")));
});

// ---------- addresses (solo lectura para el cliente) ----------
test("addresses: el dueño lee pero no escribe (solo Cloud Functions)", async () => {
  await seed((db) => setDoc(doc(db, "users/ana/addresses/a1"), { label: "Casa", isDefault: true }));
  const db = asUser("ana");
  await assertSucceeds(getDoc(doc(db, "users/ana/addresses/a1")));
  await assertFails(setDoc(doc(db, "users/ana/addresses/a2"), { label: "Trabajo" }));
  await assertFails(updateDoc(doc(db, "users/ana/addresses/a1"), { isDefault: false }));
  await assertFails(deleteDoc(doc(db, "users/ana/addresses/a1")));
  await assertFails(getDoc(doc(asUser("bob"), "users/ana/addresses/a1")));
});

// ---------- cart ----------
const cartItem = (productId, quantity) => ({ productId, quantity, addedAt: ts(), updatedAt: ts() });

test("cart: el dueño crea, actualiza y elimina con cantidades 1–99", async () => {
  const db = asUser("ana");
  await assertSucceeds(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", 1)));
  await assertSucceeds(updateDoc(doc(db, "users/ana/cart/p1"), { quantity: 99, updatedAt: ts() }));
  await assertSucceeds(getDoc(doc(db, "users/ana/cart/p1")));
  await assertSucceeds(deleteDoc(doc(db, "users/ana/cart/p1")));
});
test("cart: rechaza cantidades inválidas, campos extra (precio) y productId distinto", async () => {
  const db = asUser("ana");
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", 0)));
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", 100)));
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", 1.5)));
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", "2")));
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), { ...cartItem("p1", 1), priceCents: 1 }));
  await assertFails(setDoc(doc(db, "users/ana/cart/p1"), cartItem("p2", 1)));
});
test("cart: otro usuario o anónimo no puede leer ni escribir", async () => {
  await seed((db) => setDoc(doc(db, "users/ana/cart/p1"), cartItem("p1", 1)));
  await assertFails(getDoc(doc(asUser("bob"), "users/ana/cart/p1")));
  await assertFails(setDoc(doc(asUser("bob"), "users/ana/cart/p2"), cartItem("p2", 1)));
  await assertFails(getDoc(doc(anon(), "users/ana/cart/p1")));
});

// ---------- catálogo y configuración ----------
for (const path of ["categories/c1", "productos/p1", "settings/general"]) {
  test(`${path}: lectura con sesión; escritura solo con claim admin`, async () => {
    await seed((db) => setDoc(doc(db, path), { x: 1 }));
    await assertSucceeds(getDoc(doc(asUser("ana"), path)));
    await assertFails(getDoc(doc(anon(), path)));
    await assertFails(setDoc(doc(asUser("ana"), path), { x: 2 }));
    await assertFails(updateDoc(doc(asUser("ana"), path), { x: 2 }));
    await assertFails(setDoc(doc(env.authenticatedContext("ana", { admin: false }).firestore(), path), { x: 2 }));
    await assertSucceeds(setDoc(doc(asAdmin(), path), { x: 2 }));
  });
}

// ---------- orders ----------
const order = (userId) => ({ userId, totalCents: 100, status: "received", createdAt: ts() });

test("orders: el cliente lee solo sus pedidos; nadie del cliente escribe", async () => {
  await seed(async (db) => {
    await setDoc(doc(db, "orders/o1"), order("ana"));
    await setDoc(doc(db, "orders/o2"), order("bob"));
  });
  const ana = asUser("ana");
  await assertSucceeds(getDoc(doc(ana, "orders/o1")));
  await assertFails(getDoc(doc(ana, "orders/o2")));
  await assertSucceeds(getDocs(query(collection(ana, "orders"), where("userId", "==", "ana"))));
  await assertFails(getDocs(collection(ana, "orders")));
  await assertSucceeds(getDoc(doc(asAdmin(), "orders/o2")));
  // Escrituras: ni crear, ni cambiar precio/comisión/pago/estado, ni borrar.
  await assertFails(setDoc(doc(ana, "orders/nuevo"), order("ana")));
  await assertFails(updateDoc(doc(ana, "orders/o1"), { totalCents: 1 }));
  await assertFails(updateDoc(doc(ana, "orders/o1"), { status: "delivered" }));
  await assertFails(updateDoc(doc(ana, "orders/o1"), { paymentStatus: "paid" }));
  await assertFails(updateDoc(doc(ana, "orders/o1"), { commissionCents: 0 }));
  await assertFails(deleteDoc(doc(ana, "orders/o1")));
  await assertFails(setDoc(doc(asAdmin(), "orders/nuevo"), order("ana"))); // también solo vía Cloud Functions
});

// ---------- admins ----------
test("admins: solicitud propia 'pending' permitida; no se puede auto-aprobar", async () => {
  const req = (status) => ({ name: "Adm", email: "ana@test.com", status, createdAt: ts() });
  await assertSucceeds(setDoc(doc(asUser("ana"), "admins/ana"), req("pending")));
  await assertFails(setDoc(doc(asUser("bob"), "admins/bob"), req("active")));
  await assertFails(setDoc(doc(asUser("bob"), "admins/ana"), req("pending")));
  await assertFails(updateDoc(doc(asUser("ana"), "admins/ana"), { status: "active" }));
  await assertFails(deleteDoc(doc(asUser("ana"), "admins/ana")));
});

// ---------- cualquier otra ruta ----------
test("rutas no documentadas: denegadas", async () => {
  await seed((db) => setDoc(doc(db, "secretos/s1"), { x: 1 }));
  await assertFails(getDoc(doc(asUser("ana"), "secretos/s1")));
  await assertFails(getDoc(doc(asAdmin(), "secretos/s1")));
  await assertFails(setDoc(doc(asAdmin(), "secretos/s2"), { x: 1 }));
});
