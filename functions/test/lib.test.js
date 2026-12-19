"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  commissionCents, validateAddressInput, resolveDefaultId, buildOrderLines, InputError
} = require("../lib");

test("comisión: ejemplos del documento", () => {
  assert.equal(commissionCents(1), 50);
  assert.equal(commissionCents(2), 50);
  assert.equal(commissionCents(3), 50);
  assert.equal(commissionCents(4), 75);
  assert.equal(commissionCents(5), 100);
  assert.equal(commissionCents(10), 50 + 25 * 7);
});

test("comisión: rechaza unidades no válidas", () => {
  for (const bad of [0, -1, 1.5, NaN, "3", null]) {
    assert.throws(() => commissionCents(bad), RangeError);
  }
});

const goodAddress = { label: "Casa", addressText: "Calle 1 y Calle 2", reference: "Portón negro", latitude: -2.19, longitude: -79.88 };

test("dirección: válida y normalizada", () => {
  const r = validateAddressInput({ ...goodAddress, label: "  Casa  ", latitude: -2.1894123456 });
  assert.equal(r.label, "Casa");
  assert.equal(r.latitude, -2.189412);
  assert.equal(r.reference, "Portón negro");
});

test("dirección: referencia opcional", () => {
  assert.equal(validateAddressInput({ ...goodAddress, reference: undefined }).reference, "");
  assert.equal(validateAddressInput({ ...goodAddress, reference: "" }).reference, "");
});

test("dirección: rechaza datos inválidos", () => {
  const bad = [
    { ...goodAddress, label: "" },
    { ...goodAddress, label: "x".repeat(31) },
    { ...goodAddress, label: 5 },
    { ...goodAddress, addressText: "abc" },
    { ...goodAddress, addressText: "x".repeat(201) },
    { ...goodAddress, latitude: 91 },
    { ...goodAddress, longitude: -181 },
    { ...goodAddress, latitude: "1" },
    { ...goodAddress, longitude: NaN },
    { ...goodAddress, latitude: Infinity },
    null,
    "texto"
  ];
  for (const b of bad) assert.throws(() => validateAddressInput(b), InputError, JSON.stringify(b));
});

test("predeterminada: siempre exactamente una", () => {
  const e = (id, isDefault, ms) => ({ id, isDefault, createdAtMs: ms });
  assert.equal(resolveDefaultId([], null), null);
  assert.equal(resolveDefaultId([e("a", false, 1)], null), "a");
  assert.equal(resolveDefaultId([e("a", false, 1), e("b", true, 2)], null), "b");
  assert.equal(resolveDefaultId([e("a", false, 1), e("b", true, 2)], "a"), "a");
  assert.equal(resolveDefaultId([e("a", true, 5), e("b", true, 2)], null), "b"); // dos marcadas: gana la más antigua
  assert.equal(resolveDefaultId([e("b", false, 9), e("a", false, 3)], null), "a"); // ninguna: la más antigua
  assert.equal(resolveDefaultId([e("a", false, 1)], "zzz"), "a"); // preferida inexistente
});

const cart = (...pairs) => pairs.map(([productId, quantity], i) => ({ productId, quantity, addedAtMs: i }));
const prod = (name, priceCents, available = true) => ({ name, priceCents, available });

test("pedido: usa precios vigentes y calcula importes", () => {
  const products = new Map([["p1", prod("Pizza", 850)], ["p2", prod("Arroz 1kg", 120)]]);
  const r = buildOrderLines(cart(["p1", 2], ["p2", 3]), products);
  assert.equal(r.unavailable.length, 0);
  assert.deepEqual(r.totals, { totalUnits: 5, subtotalCents: 2 * 850 + 3 * 120, commissionCents: 100, totalCents: 2060 + 100 });
  assert.deepEqual(r.lines[0], { productId: "p1", name: "Pizza", unitPriceCents: 850, quantity: 2, lineTotalCents: 1700 });
});

test("pedido: la comisión cuenta unidades, no productos distintos", () => {
  const products = new Map([["p1", prod("A", 100)]]);
  assert.equal(buildOrderLines(cart(["p1", 1]), products).totals.commissionCents, 50);
  assert.equal(buildOrderLines(cart(["p1", 3]), products).totals.commissionCents, 50);
  assert.equal(buildOrderLines(cart(["p1", 4]), products).totals.commissionCents, 75);
});

test("pedido: rechaza no disponibles, inexistentes e inválidos", () => {
  const products = new Map([
    ["ok", prod("Bueno", 100)],
    ["off", prod("Agotado", 100, false)],
    ["noprice", { name: "Sin precio", available: true }],
    ["float", prod("Decimal", 10.5)],
    ["neg", prod("Negativo", -5)],
    ["noname", { name: "  ", priceCents: 5, available: true }]
  ]);
  const r = buildOrderLines(cart(["ok", 1], ["off", 1], ["gone", 1], ["noprice", 1], ["float", 1], ["neg", 1], ["noname", 1]), products);
  assert.equal(r.totals, null);
  assert.deepEqual(r.unavailable.map((u) => [u.productId, u.reason]), [
    ["off", "unavailable"], ["gone", "missing"], ["noprice", "invalid"],
    ["float", "invalid"], ["neg", "invalid"], ["noname", "invalid"]
  ]);
  assert.equal(r.unavailable[0].name, "Agotado");
});

test("pedido: available distinto de true no cuenta como disponible", () => {
  const products = new Map([["p", { name: "X", priceCents: 1, available: "true" }]]);
  assert.equal(buildOrderLines(cart(["p", 1]), products).unavailable.length, 1);
});

test("pedido: orden determinista por fecha de alta", () => {
  const products = new Map([["a", prod("A", 1)], ["b", prod("B", 1)]]);
  const items = [{ productId: "b", quantity: 1, addedAtMs: 1 }, { productId: "a", quantity: 1, addedAtMs: 2 }];
  assert.deepEqual(buildOrderLines(items, products).lines.map((l) => l.productId), ["b", "a"]);
});

test("pedido: total fuera de rango seguro se rechaza", () => {
  const products = new Map([["p", prod("Caro", Number.MAX_SAFE_INTEGER - 10)]]);
  assert.throws(() => buildOrderLines(cart(["p", 99]), products), RangeError);
});
