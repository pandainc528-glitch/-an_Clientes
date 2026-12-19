// Configuración web de Firebase (proyecto delivery-system-ca25f).
// Esta configuración identifica el proyecto y es pública por diseño: la seguridad
// la aplican Firebase Authentication, firestore.rules y las Cloud Functions.
// NO incluir aquí claves privadas, service accounts ni credenciales Admin SDK.

export const firebaseConfig = {
  apiKey: "AIzaSyBbBTwQPdP2Q1MiuCzQRUnrlqeQVkCv9rM",
  authDomain: "delivery-system-ca25f.firebaseapp.com",
  projectId: "delivery-system-ca25f",
  storageBucket: "delivery-system-ca25f.firebasestorage.app",
  messagingSenderId: "202846973536",
  appId: "1:202846973536:web:304f2f6af2a9e348addd05",
  measurementId: "G-YSHRRBX4XN"
};

// Región de las Cloud Functions (alineada con Firestore).
export const FUNCTIONS_REGION = "southamerica-west1";
