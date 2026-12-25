import test from "node:test";
import assert from "node:assert/strict";
import { amount, login, validate, Expired } from "../src/api.ts";
test("montos exactos", () => {
  assert.equal(amount("999999999999,99"), "999999999999.99");
  assert.equal(amount("0.2"), "0.20");
  for (const bad of ["0", "0,01", "-10", "2.034", "1e2", ""])
    assert.throws(() => amount(bad));
});
test("no permite entrar sin sedes y cierra la sesión", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path) => {
    calls.push(path);
    return Response.json(
      path.endsWith("login") ? { accessToken: crypto.randomUUID() } : [],
    );
  });
  await assert.rejects(
    login("demo@example.test", crypto.randomUUID()),
    /sucursales/,
  );
  assert.equal(calls.at(-1), "/api/v1/auth/logout");
});
test("un HTTP 200 no basta para confirmar una simulación", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ estado: "VALIDADO", simulado: false, aplicado: false }),
  );
  await assert.rejects(validate({}, crypto.randomUUID()), /confirmar/);
});
test("detecta sesión vencida", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 401 }),
  );
  await assert.rejects(validate({}, crypto.randomUUID()), Expired);
});
