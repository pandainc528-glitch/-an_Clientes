// Mapas con Leaflet (biblioteca cargada desde index.html como global "L").
// Proveedor de tiles inicial: OpenStreetMap, con atribución visible.
// IMPORTANTE: la política de uso de los tiles públicos de OSM limita el uso intensivo.
// Si la app crece, cambiar TILE_URL por un proveedor de tiles compatible (con su clave) aquí.
// Verificar en un dispositivo real que los tiles cargan dentro de Cordova.

const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const FALLBACK_CENTER = [-2.1894, -79.8891]; // Guayaquil, solo si no hay otra referencia.
const live = new Set();

function leafletReady() {
  return typeof window.L !== "undefined";
}

function baseMap(el, center, zoom, interactive) {
  const map = window.L.map(el, {
    center,
    zoom,
    zoomControl: interactive,
    dragging: interactive,
    touchZoom: interactive,
    scrollWheelZoom: false,
    doubleClickZoom: interactive,
    boxZoom: false,
    keyboard: false,
    tap: interactive
  });
  window.L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map);
  map.attributionControl.setPrefix(false);
  live.add(map);
  // El contenedor puede no tener tamaño final al crearse el mapa.
  setTimeout(() => { if (live.has(map)) map.invalidateSize(); }, 80);
  return map;
}

function showUnavailable(el) {
  el.textContent = "No se pudo cargar el mapa. Revisa tu conexión.";
  el.classList.add("center", "muted", "small");
}

// Muestra un punto guardado (solo lectura).
export function showPoint(el, lat, lng) {
  if (!el) return null;
  if (!leafletReady()) { showUnavailable(el); return null; }
  const map = baseMap(el, [lat, lng], 16, false);
  window.L.marker([lat, lng]).addTo(map);
  return map;
}

// Selector de ubicación: toque en el mapa o arrastre del marcador.
// opts: { lat, lng, onPick(lat, lng) }. Devuelve { setPoint(lat, lng, recenter) }.
export function pickPoint(el, opts) {
  if (!el) return null;
  if (!leafletReady()) { showUnavailable(el); return null; }
  const hasPoint = Number.isFinite(opts.lat) && Number.isFinite(opts.lng);
  const center = hasPoint ? [opts.lat, opts.lng] : (opts.centerHint || FALLBACK_CENTER);
  const map = baseMap(el, center, hasPoint ? 17 : 14, true);
  let marker = null;

  const round = (n) => Math.round(n * 1e6) / 1e6;
  const setPoint = (lat, lng, recenter) => {
    const latlng = [lat, lng];
    if (!marker) {
      marker = window.L.marker(latlng, { draggable: true }).addTo(map);
      marker.on("dragend", () => {
        const p = marker.getLatLng();
        opts.onPick(round(p.lat), round(p.lng));
      });
    } else {
      marker.setLatLng(latlng);
    }
    if (recenter) map.setView(latlng, Math.max(map.getZoom(), 17));
    opts.onPick(round(lat), round(lng));
  };

  map.on("click", (e) => setPoint(e.latlng.lat, e.latlng.lng, false));
  if (hasPoint) setPoint(opts.lat, opts.lng, false);
  return { setPoint };
}

// Ubicación actual del dispositivo (requiere cordova-plugin-geolocation en Android).
export function locateDevice() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error("Tu dispositivo no permite obtener la ubicación.")); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => reject(new Error("No se pudo obtener tu ubicación. Marca el punto manualmente en el mapa.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  });
}

// Se llama antes de cada cambio de pantalla para liberar los mapas anteriores.
export function destroyAll() {
  for (const map of live) {
    try { map.remove(); } catch { /* ya liberado */ }
  }
  live.clear();
}
