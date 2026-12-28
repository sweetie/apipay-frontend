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

test("débito exige autorización, revalida sucursal y filtra OTP y datos privados", async () => {
  const settings = { ...cfg };
  const order = { sucursalId: "2", operacionId: crypto.randomUUID() };
  const code = String(
    crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
  ).padStart(6, "0");
  const issue = {
    ...order,
    escenario: "APROBADO",
    monto: "12.30",
    nombrePagador: "Prueba",
    identificadorPagador: "V1",
    cuentaPagador: "00000000000000000001",
    bancoPagador: "0001",
    descripcion: "Prueba",
  };
  const date = new Date().toISOString();
  const record = {
    ...order,
    estado: "ESPERANDO_OTP",
    id: "3",
    simulado: true,
    aplicado: false,
    moneda: "VES",
    monto: "12.30",
    otpSimulado: code,
    creada: date,
    otpVenceAt: date,
    intentosRestantes: 3,
    referencia: null,
    privado: true,
    eventos: [
      { estado: "ESPERANDO_OTP", etapa: "OTP", createdAt: date, privado: true },
    ],
  };
  let active = true;
  const send = gateway(
    async (path, token, body, signal, session) => {
      if (path.startsWith("debitos-inmediatos/")) {
        assert.ok(token === technical && session === human);
        return body ? record : { items: [record], anterior: null };
      }
      return {
        "auth/login": { accessToken: human, expiresIn: 60 },
        "auth/me": {
          tenantId: 7,
          rol: "cajero",
          validador: { proveedor: "disabled", tipos: [] },
        },
        "me/sucursales": [{ id: "2", activo: active }],
        "tecnica/token": { accessToken: technical, expiresIn: 60 },
        "tecnica/me": {
          clientId: cfg.clientId,
          tipo: "BACKEND",
          vinculada: false,
          tenantId: 7,
        },
      }[path];
    },
    async () => settings,
  );
  const route = "POST /api/v1/debitos-inmediatos/otp",
    history = "GET /api/v1/debitos-inmediatos/sucursales/2/historial";
  const disabled = await send(login, null, user);
  assert.equal(disabled.debitoSimulado, undefined);
  await assert.rejects(send(route, disabled.accessToken, issue), {
    status: 404,
  });
  settings.debitoSimulado = true;
  const { accessToken: id, debitoSimulado } = await send(login, null, user);
  assert.equal(debitoSimulado, true);
  await assert.rejects(send(route, id, { ...issue, tenantId: 7 }), {
    status: 400,
  });
  await assert.rejects(send(history + "/anteriores/0", id), { status: 404 });
  active = false;
  await assert.rejects(send(route, id, issue), { status: 403 });
  active = true;
  const response = await send(route, id, issue);
  assert.ok(response.otpSimulado === code && !("privado" in response));
  const page = await send(history + "/anteriores/4", id);
  assert.doesNotMatch(JSON.stringify(page), /privado|otpSimulado/);
  const confirmation = await send(
    "POST /api/v1/debitos-inmediatos/confirmar",
    id,
    { ...order, otp: code },
  );
  assert.ok(!("otpSimulado" in confirmation));
  record.simulado = false;
  await assert.rejects(send(route, id, issue), { status: 502 });
  record.simulado = true;
  record.sucursalId = "9";
  await assert.rejects(send(history, id), { status: 502 });
});
