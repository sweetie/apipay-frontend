import assert from "node:assert/strict";
import { chromium } from "playwright";
import { once } from "node:events";
import { gateway, server } from "../server/qa.mjs";
const human = crypto.randomUUID(),
  key = crypto.randomUUID(),
  password = crypto.randomUUID(),
  account = crypto.randomUUID();
let rol = "admin",
  tenantId = 3,
  actual = null;
const banks = "configuraciones-bancarias",
  hook = "credenciales-webhook/banco-activo";
const rows = [
  {
    id: 23,
    cuentaId: account,
    estado: "PREPARADA",
    cuentaReceptor: "****0123",
    version: "a".repeat(64),
    apiKey: key,
  },
];
async function api(path, token, body) {
  if (path === "auth/login") return { accessToken: human, expiresIn: 60 };
  assert.equal(token, human);
  if (path === "auth/me") return { rol, tenantId };
  if (path === "me/sucursales")
    return [{ id: "1", nombre: "Central", activo: true }];
  if (path.includes("me/sucursales/")) return { items: [], anterior: null };
  if (path === banks + "?limit=100") return rows;
  if (path === hook)
    return { actual, disponibles: [account], cabecera: "x-test" };
  assert.equal(body.currentPassword, password);
  if (path === banks) {
    assert.equal(body.ambiente, "QA");
    assert.equal(body.apiKey, key);
    rows.push({
      ...rows[0],
      id: 24,
      cuentaReceptor: "****0234",
      cuentaId: crypto.randomUUID(),
    });
    return rows[1];
  }
  if (path === hook + "/emitir") {
    assert.deepEqual(body.cuentas, [account]);
    assert.equal(body.version, 0);
    actual = { version: 1, cuentas: [account], revocadaAt: null };
    return { apiKey: key };
  }
  throw Error("Unexpected request");
}
const dispatch = gateway(api, async () => ({ tenantId: 3 }));
const { accessToken } = await dispatch("POST /api/v1/auth/login", undefined, {
  email: "admin@example.invalid",
  password,
});
const list = () => dispatch("GET /api/v1/" + banks, accessToken);
assert.equal((await list())[0].apiKey, undefined);
rol = "cajero";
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
    cuentaReceptor: "00000000000000000234",
    identificadorReceptor: "J2",
    codigoEmpresa: "QA",
    apiKey: key,
    currentPassword: password,
  }))
    await page.locator('[name="' + name + '"]').fill(value);
  await click("Guardar configuración");
  await page.getByText(/0234/).waitFor();
  await click("GitHub Actions");
  await page.locator("select").nth(0).selectOption("23");
  await page.locator("select").nth(1).selectOption("24");
  await page.locator("select").nth(2).selectOption("24");
  await page.getByText("3:1:23,3:2:24", { exact: true }).waitFor();
  await page.getByText("3:1:24", { exact: true }).waitFor();
  await page.setViewportSize({ width: 375, height: 780 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await click("Webhook");
  await page.getByRole("checkbox").check();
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
  console.log("Administración QA verificada");
} finally {
  await browser?.close();
  app.closeAllConnections();
  app.close();
}
