# Delivery System · App del cliente (Fase 1)

App móvil Android (Apache Cordova) con HTML/CSS/JavaScript, Firebase Authentication, Firestore y Cloud Functions.
Esta entrega cubre la **Fase 1** del documento técnico: app del cliente + reglas + funciones del cliente.
La app del administrador y sus funciones (`updateOrderStatus`, `markPaymentPaid`, `approveAdmin`) son Fase 2 y **no** están implementadas.

## Qué incluye

| Área | Archivos |
|---|---|
| Interfaz | `index.html`, `styles.css`, `app.js` (rutas y vistas), `ui.js` |
| Firebase | `firebase-config.js`, `firebase-init.js`, `auth.js`, `products.js`, `cart.js`, `addresses.js`, `orders.js` |
| Mapas | `maps.js` (Leaflet + OpenStreetMap) |
| Backend | `firestore.rules`, `functions/` (`createOrder`, `saveAddress`, `deleteAddress`, `setDefaultAddress`) |
| Cordova | `config.xml`, `package.json`, `sync-www.mjs`, `serve.mjs` |
| Pruebas | `functions/test/lib.test.js`, `test/rules.test.mjs` |

Funciones de la app: registro, inicio de sesión y recuperación de contraseña; catálogo con búsqueda y categorías; carrito persistente; direcciones (máx. 5, una predeterminada, ubicación en mapa); confirmación de pedido con pago en efectivo; pedidos activos/anteriores en tiempo real; perfil y cambio de contraseña.

Reglas de negocio aplicadas en el **servidor** (`createOrder`): precios tomados de `productos`, comisión USD 0,50 por las primeras 3 unidades + USD 0,25 por cada adicional, tienda abierta, productos disponibles, carrito vaciado en la misma transacción e idempotencia por `requestId`.

## Pasos que debes hacer tú (no se pueden hacer desde aquí)

1. **Firebase Console**: activar *Authentication → Email/Password*; Firestore en `southamerica-west1`; las Cloud Functions requieren el plan **Blaze**.
2. **Desplegar** (con `firebase-tools` y Node 22):
   ```
   firebase login
   firebase use delivery-system-ca25f
   cd functions && npm install && cd ..
   firebase deploy --only firestore:rules,functions
   ```
3. **Datos iniciales** en Firestore (hasta que exista la app admin):
   - `settings/general`: `{ businessName, isOpen: true, closedMessage, latitude, longitude }`
   - `categories/{id}`: `{ name, description, imageUrl, active: true, order }`
   - `productos/{id}`: `{ name, description, priceCents (entero, centavos), imageUrl (https), categoryId, available: true }`
4. **Probar en el navegador**: `npm install && npm run serve` → http://localhost:8080 (añade `localhost` a *Authentication → Settings → Authorized domains* si hace falta).
5. **Compilar Android** (requiere JDK 17+ y Android SDK):
   ```
   npm install
   npx cordova platform add android   # solo la primera vez
   npm run android:debug              # APK de prueba
   ```
   Para publicar firma el APK/AAB con tu propio keystore (no incluido).
6. **Pruebas de reglas** (requieren Java 21+/25 según `firebase-tools`): `npm run test:rules`.

## Qué se verificó y qué no

Verificado aquí:
- Sintaxis de todos los módulos y empaquetado real contra el SDK de Firebase 13.5.1.
- 12 pruebas unitarias de la lógica del backend (comisión, validación de direcciones, predeterminada única, precios y disponibilidad): todas pasan.
- 53 comprobaciones de interfaz en un navegador con Firebase simulado (registro, catálogo, búsqueda, carrito, direcciones, pedido, estados en tiempo real, tienda cerrada, escape de HTML, etc.): todas pasan.

**No** verificado (haz estas pruebas antes de publicar):
- `firestore.rules` y las Cloud Functions contra Firebase real o el emulador (no pude iniciarlo en mi entorno). `test/rules.test.mjs` está escrito pero sin ejecutar.
- La compilación del APK y el funcionamiento en un dispositivo Android (sesión persistente, mapa, geolocalización, botón atrás).
- Carga de mapas OSM, imágenes y fuentes (la red de mi entorno las bloquea). Los tiles públicos de OSM tienen límites de uso; para producción valora un proveedor propio (se cambia en `maps.js`).

## Notas

- `firebase-config.js` contiene la configuración web pública del proyecto; no incluye claves privadas.
- La CSP de `index.html` limita los orígenes permitidos; si cambias de CDN o proveedor de mapas, actualízala.
- `config.xml` lleva un correo/web de autor de ejemplo: reemplázalos.
