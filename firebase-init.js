// Punto único de acceso al SDK modular de Firebase (ES Modules desde el CDN oficial).
// La versión del SDK se cambia solo aquí (reemplazar "13.5.1" en las cuatro URLs).
// Firebase Analytics, Cloud Messaging y Storage NO se usan (ver documentación técnica).

import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { initializeFirestore } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getFunctions } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { firebaseConfig, FUNCTIONS_REGION } from "./firebase-config.js";

export const app = initializeApp(firebaseConfig);

// Persistencia de sesión compatible con Cordova (WebView en https://localhost):
// IndexedDB primero y localStorage como respaldo. No se usan popups ni redirecciones.
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence]
});

// Auto-detección de long polling: más fiable en algunos WebView de Android.
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true
});

export const functions = getFunctions(app, FUNCTIONS_REGION);

export {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  deleteUser
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

export {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

export { httpsCallable } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
