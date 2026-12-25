import test from "node:test";
import assert from "node:assert/strict";
import { gateway } from "../server/qa.mjs";

const cfg = {
  tenantId: 7,
  clientId: crypto.randomUUID(),
  clientSecret: crypto.randomUUID(),
};
const human = crypto.randomUUID(),
  technical = crypto.randomUUID();
const body = {
  sucursalId: "2",
  tipoPago: "1",
  identificadorEmisor: "V1",
  bancoEmisor: "0102",
  cuentaEmisor: "00000000001",
  monto: "50.50",
  fechaTransaccion: "2026-07-27",
  referencia: "123456",
  escenario: "00",
};
const login = "POST /api/v1/auth/login",
  pay = "POST /api/v1/pagos/validar";
const user = { email: "caja@example.invalid", password: crypto.randomUUID() };
function fixture() {
  const replies = {
    "auth/login": { accessToken: human, expiresIn: 900 },
    "auth/me": { tenantId: 7, rol: "cajero" },
    "me/sucursales": [{ id: "2", activo: true }],
    "tecnica/token": { accessToken: technical, expiresIn: 300 },
    "tecnica/me": {
      tenantId: 7,
      tipo: "BACKEND",
      clientId: cfg.clientId,
      vinculada: false,
    },
    "pagos/validar": {
      proveedor: "simulator",
      simulado: true,
      aplicado: false,
      estado: "VALIDADO",
    },
  };
  const calls = [];
  const send = gateway(
    async (path, token, _body, _signal, userToken) => {
      assert.ok(
        path === "pagos/validar"
          ? userToken === human
          : userToken === undefined,
      );
      calls.push(path);
      assert.ok(
        token ===
          ({
            "auth/login": undefined,
            "tecnica/token": undefined,
            "tecnica/me": technical,
            "pagos/validar": technical,
          }[path] ??
            (["auth/login", "tecnica/token"].includes(path)
              ? undefined
              : human)),
      );
      return replies[path];
    },
    async () => cfg,
  );
  return { replies, calls, send };
}
test("separa la sesión de QA del canal técnico y revalida sedes", async () => {
  const { send, replies, calls } = fixture();
  const { accessToken: id } = await send(login, null, user);
  assert.ok(id !== human && id !== technical);
  assert.equal((await send(pay, id, body)).estado, "VALIDADO");
  replies["me/sucursales"] = [];
  await assert.rejects(send(pay, id, body), { status: 403 });
  assert.equal(calls.filter((p) => p === "pagos/validar").length, 1);
  await send("POST /api/v1/auth/logout", id, {});
  await assert.rejects(send(pay, id, body), { status: 401 });
});
test("rechaza otra empresa, un escenario ausente y una integración ajena", async () => {
  const { send, replies, calls } = fixture();
  replies["auth/me"].tenantId = 8;
  await assert.rejects(send(login, null, user), { status: 403 });
  replies["auth/me"].tenantId = 7;
  const { accessToken: id } = await send(login, null, user);
  await assert.rejects(send(pay, id, { ...body, escenario: undefined }), {
    status: 400,
  });
  replies["tecnica/me"].tenantId = 8;
  await assert.rejects(send(pay, id, body), { status: 403 });
  assert.ok(!calls.includes("pagos/validar"));
});
test("certificación exige proveedor vigente y tipo permitido, sin escenario ni secretos", async () => {
  const { send, replies, calls } = fixture();
  replies["auth/me"].validador = { proveedor: "banco-activo-qa", tipos: ["1"] };
  const { accessToken: id, validador } = await send(login, null, user);
  assert.equal(validador.proveedor, "banco-activo-qa");
  const clean = { ...body };
  delete clean.escenario;
  await assert.rejects(send(pay, id, body), { status: 400 });
  await assert.rejects(send(pay, id, { ...clean, apiKey: "no" }), {
    status: 400,
  });
  await assert.rejects(send(pay, id, { ...clean, tipoPago: "2" }), {
    status: 403,
  });
  assert.ok(!calls.includes("pagos/validar"));
  await assert.rejects(send(pay, id, clean), { status: 502 });
  replies["pagos/validar"] = {
    proveedor: "banco-activo-qa",
    estado: "SIN_RESPUESTA",
    simulado: false,
    aplicado: false,
  };
  assert.deepEqual(await send(pay, id, clean), replies["pagos/validar"]);
  replies["auth/me"].validador = { proveedor: "simulator", tipos: ["1", "2"] };
  await assert.rejects(send(pay, id, clean), { status: 412 });
  assert.equal(calls.filter((p) => p === "pagos/validar").length, 2);
});
