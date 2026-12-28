import assert from "node:assert/strict";
import { chromium } from "playwright";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { debitSwitch, gateway, server } from "../server/qa.mjs";
const human = crypto.randomUUID(),
  key = crypto.randomUUID(),
  password = crypto.randomUUID(),
  account = crypto.randomUUID();
let rol = "admin",
  tenantId = 3,
  actual = null;
const banks = "configuraciones-bancarias/empresa",
  hook = "credenciales-webhook/banco-activo";
let profile = { cuenta: null, anterior: false, version: "a".repeat(64) };
const rotated = crypto.randomUUID();
async function api(path, token, body) {
  if (path === "auth/login") return { accessToken: human, expiresIn: 60 };
  if (path === "tecnica/token") return { accessToken: tech, expiresIn: 120 };
  if (path === "tecnica/me")
    return { tenantId, clientId: client, tipo: "BACKEND", vinculada: false };
  if (path === "debitos-inmediatos/sucursales/1/historial") {
    assert.equal(token, tech);
    return { items: [], anterior: null };
  }
  assert.equal(token, human);
  if (path === "auth/me") return { rol, tenantId };
  if (path === "me/sucursales")
    return [{ id: "1", nombre: "Central", activo: true }];
  if (path.includes("me/sucursales/")) return { items: [], anterior: null };
  if (path === banks) {
    if (body) {
      const { currentPassword, version, ...fields } = body;
      assert.equal(currentPassword, password);
      assert.equal(version, profile.version);
      if (profile.cuenta && fields.cuentaReceptor)
        assert.deepEqual(fields, {
          cuentaReceptor: "00000000000000000567",
        });
      else if (profile.cuenta) assert.deepEqual(fields, { apiKey: rotated });
      else
        assert.deepEqual(fields, {
          telefonoMovil: "04120000000",
          cuentaReceptor: "00000000000000000234",
          codigoEmpresa: "QA",
          identificadorReceptor: "J2",
          apiKey: key,
        });
      profile = {
        version: crypto.randomUUID(),
        anterior: false,
        cuenta: {
          cuentaId: account,
          telefonoMovil: "****0000",
          cuentaReceptor: "****" + (fields.cuentaReceptor?.slice(-4) ?? "0234"),
          codigoEmpresa: "****",
          identificadorReceptor: "****",
          apiKey: key,
        },
      };
    }
    return profile;
  }
  if (path === hook)
    return { actual, disponibles: [account], cabecera: "x-test" };
  assert.equal(body.currentPassword, password);
  if (path === hook + "/emitir") {
    assert.deepEqual(body.cuentas, [account]);
    assert.equal(body.version, 0);
    actual = { version: 1, cuentas: [account], revocadaAt: null };
    return { apiKey: key };
  }
  throw Error("Unexpected request");
}
const dir = await mkdtemp(tmpdir() + "/debito-test-"),
  client = crypto.randomUUID(),
  tech = crypto.randomUUID();
const settings = {
  tenantId: 3,
  clientId: client,
  clientSecret: crypto.randomUUID(),
  debitoSimulado: true,
};
const dispatch = gateway(api, async () => settings, debitSwitch(dir));
const { accessToken } = await dispatch("POST /api/v1/auth/login", undefined, {
  email: "admin@example.invalid",
  password,
});
const list = () => dispatch("GET /api/v1/" + banks, accessToken);
assert.equal((await list()).cuenta, null);
const change = (body) =>
  dispatch("POST /api/v1/configuracion/debito", accessToken, body);
await assert.rejects(change({ activo: true, tenantId: 4 }), { status: 400 });
rol = "cajero";
await assert.rejects(change({ activo: true }), { status: 403 });
await assert.rejects(list, { status: 403 });
rol = "admin";
tenantId = 4;
await assert.rejects(list, { status: 403 });
tenantId = 3;
await assert.rejects(
  dispatch("POST /api/v1/" + banks, accessToken, { tenantId: 4 }),
  { status: 400 },
);
const app = server(dispatch).listen(0, "127.0.0.1");
await once(app, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto("http://127.0.0.1:" + app.address().port);
  await page.locator("#email").fill("admin@example.invalid");
  await page.locator("#pass").fill(password);
  await click("Iniciar sesión");
  await click("Administración bancaria");
  for (const [name, value] of Object.entries({
    telefonoMovil: "04120000000",
    cuentaReceptor: "00000000000000000234",
    identificadorReceptor: "J2",
    codigoEmpresa: "QA",
    apiKey: key,
    currentPassword: password,
  }))
    await page.locator('[name="' + name + '"]').fill(value);
  await click("Guardar configuración");
  await page.getByText(/Datos guardados/).waitFor();
  assert.equal((await list()).cuenta.apiKey, undefined);
  assert.equal(
    await page.getByRole("button", { name: "Receptores" }).count(),
    0,
  );
  await page.getByText("Cuenta guardada ****0234").waitFor();
  const input = page.locator("[name=cuentaReceptor]");
  assert.equal(await input.count(), 0);
  await click("Cambiar cuenta");
  await input.fill("usuario@example.invalid");
  assert.equal(await input.evaluate((i) => i.validity.patternMismatch), true);
  await input.fill("00000000000000000567");
  assert.equal(
    await page
      .locator("[name=apiKey]")
      .evaluate((i) => i.validity.valueMissing),
    false,
  );
  await click("Cancelar cambio");
  assert.equal(await input.count(), 0);
  await page.getByPlaceholder("****0000").waitFor();
  assert.equal(await page.locator("[name=apiKey]").inputValue(), "");
  await page.locator("[name=apiKey]").fill(rotated);
  await page.locator("[name=currentPassword]").fill(password);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/empresa") && r.request().method() === "POST",
  );
  await click("Guardar configuración");
  assert.equal((await response).status(), 200);
  await page.setViewportSize({ width: 375, height: 780 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await click("Cambiar cuenta");
  await input.fill("00000000000000000567");
  assert.equal(await page.locator("[name=apiKey]").inputValue(), "");
  await page.locator("[name=currentPassword]").fill(password);
  page.once("dialog", (d) => d.accept());
  await click("Guardar configuración");
  await page.getByText("Cuenta guardada ****0567").waitFor();
  assert.equal(await input.count(), 0);
  await click("Webhook");
  await page.getByText(/0567/).waitFor();
  await page.locator("[name=currentPassword]").fill(password);
  await click("Generar clave");
  await page.getByText("Ocultar definitivamente").waitFor();
  assert.ok(
    await page.evaluate((k) => document.body.innerText.includes(k), key),
  );
  await click("Ocultar definitivamente");
  assert.ok(
    await page.evaluate((k) => !document.body.innerText.includes(k), key),
  );
  await click("Débito inmediato");
  await click("Activar simulador");
  await page.getByText("Activo", { exact: true }).waitFor();
  assert.equal(await debitSwitch(dir)(settings), true);
  await click("Desactivar simulador");
  await page.getByText("Desactivado", { exact: true }).waitFor();
  assert.equal(await debitSwitch(dir)(settings), false);
  console.log("Administración QA verificada");
} finally {
  await browser?.close();
  app.closeAllConnections();
  app.close();
  await debitSwitch(dir)(settings, false);
  await rmdir(dir);
}
