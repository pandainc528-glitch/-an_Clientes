// Copia los archivos fuente de la raíz al directorio www/ que Cordova empaqueta.
// Uso: node sync-www.mjs   (también se ejecuta desde los scripts npm de Android)

import { cp, mkdir, rm, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const www = join(root, "www");

// Lista explícita: solo lo que la app necesita en tiempo de ejecución.
const FILES = [
  "index.html", "styles.css",
  "app.js", "ui.js", "auth.js", "products.js", "cart.js",
  "addresses.js", "orders.js", "maps.js",
  "firebase-config.js", "firebase-init.js"
];

await rm(www, { recursive: true, force: true });
await mkdir(www, { recursive: true });

for (const file of FILES) {
  const from = join(root, file);
  try { await access(from); } catch { throw new Error(`Falta el archivo fuente: ${file}`); }
  await cp(from, join(www, file));
}

console.log(`www/ sincronizado (${FILES.length} archivos).`);
