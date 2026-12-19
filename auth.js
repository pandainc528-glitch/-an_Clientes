// Autenticación (Firebase Authentication · Email/Password) y perfil del cliente.
// La contraseña la administra Firebase Authentication; nunca se guarda en Firestore.

import {
  auth, db,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut,
  sendPasswordResetEmail, EmailAuthProvider, reauthenticateWithCredential,
  updatePassword, deleteUser,
  doc, setDoc, updateDoc, serverTimestamp
} from "./firebase-init.js";

// ---------- Validaciones de formulario ----------
export function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}
export function validPhone(phone) {
  return /^\+?[0-9 ()-]{7,20}$/.test(phone);
}
export function validName(name) {
  return name.length >= 2 && name.length <= 80;
}
export const MIN_PASSWORD = 6; // mínimo exigido por Firebase Authentication

// ---------- Mensajes de error en español ----------
export function authErrorMessage(err) {
  const code = (err && err.code) || "";
  switch (code) {
    case "auth/invalid-email": return "El correo no tiene un formato válido.";
    case "auth/user-disabled": return "Esta cuenta está deshabilitada.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials": return "Correo o contraseña incorrectos.";
    case "auth/email-already-in-use": return "Ya existe una cuenta con ese correo.";
    case "auth/weak-password": return `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`;
    case "auth/too-many-requests": return "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";
    case "auth/network-request-failed": return "Sin conexión. Revisa tu internet e inténtalo de nuevo.";
    case "auth/requires-recent-login": return "Por seguridad, vuelve a iniciar sesión e inténtalo de nuevo.";
    case "permission-denied": return "No tienes permiso para realizar esta acción.";
    default: return "Ocurrió un error inesperado. Inténtalo de nuevo.";
  }
}

// ---------- Acciones ----------
export async function register({ name, email, phone, password }) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  try {
    await setDoc(doc(db, "users", cred.user.uid), {
      name,
      email: cred.user.email,
      phone,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    // Si el perfil no se pudo crear, se revierte el alta para no dejar una cuenta sin perfil.
    try { await deleteUser(cred.user); } catch { /* sin acción */ }
    throw err;
  }
  return cred.user;
}

export function login(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export function logout() {
  return signOut(auth);
}

export function sendReset(email) {
  return sendPasswordResetEmail(auth, email);
}

export function updateProfileData(uid, { name, phone }) {
  return updateDoc(doc(db, "users", uid), { name, phone, updatedAt: serverTimestamp() });
}

export async function changePassword(currentPassword, newPassword) {
  const user = auth.currentUser;
  if (!user || !user.email) throw Object.assign(new Error("Sesión no válida."), { code: "auth/requires-recent-login" });
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}
