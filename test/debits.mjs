// Prueba entre repositorios. NestJS y HTTP reales, identidades sintéticas y Prisma en memoria.
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { gateway, server } from "../server/qa.mjs";
const original = process.env,
  key = () => randomBytes(32).toString("hex");
const cfg = {
  tenantId: 7,
  clientId: randomUUID(),
  clientSecret: randomUUID(),
  debitoSimulado: true,
};
process.env = {
  NODE_ENV: "test",
  AUTH_ACCESS_KEY: key(),
  AUTH_REFRESH_KEY: key(),
  TECH_HMAC_KEY: key(),
  TECH_TOKEN_KEY: key(),
  TECH_ROTATION_KEY: key(),
  DEBIT_SIMULATOR_ENABLED: "true",
  DEBIT_SIMULATOR_KEY: key(),
  DEBIT_SIMULATOR_CLIENT_ID: cfg.clientId,
};
const load = (path) => import("../../apipay-backend/dist/" + path + ".js");
const { createApp } = await load("app"),
  { qaServers } = await load("qa"),
  { TechnicalKeys } = await load("modules/technical/keys"),
  { Tokens } = await load("modules/auth/security"),
  { PrismaService } = await load("database/prisma.service"),
  { Prisma } = await load("generated/prisma/client");
const app = await createApp();
await app.init();
const client = {
  clientId: cfg.clientId,
  tenantId: 7,
  tipo: "BACKEND",
  version: 1,
  estado: "ACTIVA",
  estacionId: null,
  venceAt: null,
};
const tech = app.get(TechnicalKeys).sign(client, "technical");
const human = app
  .get(Tokens)
  .issue({ tenant: 7, uid: 41, sid: randomUUID() }, 0).accessToken;
const rows = [],
  events = [];
const bank = {
  tenantId: 7,
  id: 5,
  cuentaId: randomUUID(),
  ambiente: "QA",
  nombreBanco: "ACTIVO",
  activo: false,
  cuentaReceptor: "00000000000000000002",
  identificadorReceptor: "J1",
};
const match = (r, where) =>
  Object.entries(where).every(([k, v]) =>
    v?.lte
      ? r[k] <= v.lte
      : v?.lt
        ? r[k] < v.lt
        : v?.gt
          ? r[k] > v.gt
          : r[k] === v,
  );
const tx = {
  $queryRaw: async (sql) =>
    sql[0].includes("UTC_TIMESTAMP") ? [{ utc: new Date() }] : [{ activo: 1 }],
  credencialIntegracion: { findFirst: async () => client },
  sesionUsuario: {
    findFirst: async () => ({
      vence: new Date(Date.now() + 60000),
      inactiva: new Date(Date.now() + 60000),
      usuario: { activo: true, rol: "cajero", tenantId: 7 },
    }),
  },
  usuarioSucursal: { findFirst: async () => ({}) },
  servicioEmpresa: {
    findMany: async () =>
      ["CUENTA", "BACKEND", "CONECTIVIDAD"].map((servicio) => ({
        servicio,
        estado: "HABILITADA",
        desde: new Date(0),
        hasta: null,
      })),
  },
  receptorPago: { findUnique: async () => ({ validador: bank }) },
  debitoInmediato: {
    findFirst: async ({ where }) => rows.find((r) => match(r, where)),
    create: async ({ data }) => {
      const row = {
        ...data,
        id: BigInt(rows.length + 1),
        monto: new Prisma.Decimal(data.monto),
        referenciaBancaria: null,
        fallos: 0,
        createdAt: new Date(),
      };
      rows.push(row);
      return row;
    },
    updateMany: async ({ where, data }) => {
      const row = rows.find((r) => match(r, where));
      if (row) Object.assign(row, data);
      return { count: row ? 1 : 0 };
    },
    findMany: async ({ where, take }) =>
      rows
        .filter((r) => match(r, where))
        .reverse()
        .slice(0, take)
        .map((r) => ({
          ...r,
          eventos: events
            .filter((e) => r.id === e.debitoId)
            .map(({ etapa, estado, codigoResultado, createdAt }) => ({
              etapa,
              estado,
              codigoResultado,
              createdAt,
            })),
        })),
  },
  debitoInmediatoEvento: {
    create: async ({ data }) => events.push({ ...data, createdAt: new Date() }),
  },
};
Object.assign(app.get(PrismaService), {
  client: { $disconnect: async () => {}, $transaction: (fn) => fn(tx) },
});
process.env = {
  ...process.env,
  NODE_ENV: "production",
  APP_ENV: "qa",
  APIPAY_QA_PERMANENT: "true",
  ACTIVO_WEBHOOK_ENABLED: "true",
  ACTIVO_WEBHOOK_STORE: "mysql",
  ACTIVO_VALIDATOR_QA: "disabled",
  APIPAY_SIMULATOR: "true",
};
const { privateApi } = qaServers(
  app.getHttpAdapter().getInstance(),
  "permanent",
);
const qaEnvironment = process.env;
process.env = original;
const realFetch = globalThis.fetch;
const paymentTypes = [];
globalThis.fetch = async (url, options) => {
  if (url.startsWith("http://127.0.0.1:38178/api/v1/debitos-inmediatos/"))
    return realFetch(url, options);
  const path = new URL(url).pathname.slice(8);
  if (path === "pagos/validar") {
    paymentTypes.push(JSON.parse(options.body).tipoPago);
    return Response.json({
      simulado: true,
      aplicado: false,
      estado: "VALIDADO",
      proveedor: "simulator",
    });
  }
  const value = {
    "auth/login": { accessToken: human, expiresIn: 300 },
    "auth/me": {
      tenantId: 7,
      rol: "cajero",
      validador: { proveedor: "simulator", tipos: ["1", "2"] },
    },
    "tecnica/token": { accessToken: tech.token, expiresIn: tech.expiresIn },
    "tecnica/me": { ...client, vinculada: false },
    "me/sucursales": [
      { id: "1", activo: true, nombre: "Central" },
      { id: "2", activo: true, nombre: "Norte" },
    ],
  }[path];
  return Response.json(value ?? { items: [], anterior: null });
};
const web = server(gateway(undefined, async () => cfg));
let browser;
try {
  privateApi.listen(38178, "127.0.0.1");
  await once(privateApi, "listening");
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  browser = await chromium.launch({ channel: "chrome" });
  process.env = qaEnvironment;
  for (const width of [1440, 375]) {
    rows.length = 0;
    events.length = 0;
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(5000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const snap = async (stage) => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (original.PREVIEW_DIR && stage !== "otp")
        await page.screenshot({
          path: original.PREVIEW_DIR + "/debit-" + stage + width + ".png",
          fullPage: true,
        });
    };
    await page.goto("http://127.0.0.1:" + web.address().port);
    await page.fill("#email", "demo@example.invalid");
    await page.fill("#pass", randomUUID());
    await click("Iniciar sesión");
    await click("Cargar ejemplo");
    await click("Validar pago");
    await page.getByText("Simulación · Validado").waitFor();
    await click("Débito inmediato");
    await page.getByText("Aún no hay débitos").waitFor();
    await snap("form");
    for (const [scenario, label] of [
      ["APROBADO", "Aprobado"],
      ["RECHAZADO", "Rechazado"],
      ["EN_REVISION", "En revisión"],
    ]) {
      await click("Cargar ejemplo");
      const phone = page.getByLabel("Teléfono del pagador");
      assert.equal(await phone.inputValue(), "04000000000");
      await phone.fill("02000000000");
      assert.equal(
        await phone.evaluate((input) => input.checkValidity()),
        false,
      );
      await phone.fill(scenario === "RECHAZADO" ? "0400000000" : "04000000000");
      await page.selectOption("[name=escenario]", scenario);
      await click("Solicitar OTP");
      const code = await page.locator(".di-code strong").innerText();
      assert.ok(/^\d{6}$/.test(code));
      await snap("otp");
      if (scenario === "APROBADO") {
        await page.fill("[name=otp]", code === "000000" ? "111111" : "000000");
        await click("Confirmar débito");
        await page.getByText(/Código incorrecto. Revisa/).waitFor();
        await page.getByText(/Intentos restantes: 2/).waitFor();
      }
      await page.fill("[name=otp]", code);
      await click("Confirmar débito");
      await page.getByText("Simulación · " + label, { exact: true }).waitFor();
      await page
        .locator(".di-history summary .di-state")
        .first()
        .getByText(label, { exact: true })
        .waitFor();
      assert.equal(await page.locator(".di-code").count(), 0);
      await page.locator(".di-history summary").first().click();
      await page.locator(".di-history details[open] li").last().waitFor();
      if (scenario === "APROBADO") await snap("result");
      await click("Nuevo débito");
    }
    assert.equal(rows.length, 3);
    assert.equal(events.length, 7);
    await click("Cargar ejemplo");
    await click("Solicitar OTP");
    const previous = await page.locator(".di-code strong").innerText();
    await click("Volver al formulario");
    await page.locator(".di-history summary").first().click();
    await click("Continuar con mi OTP");
    assert.equal(await page.locator(".di-code strong").count(), 0);
    rows.at(-1).otpVenceAt = new Date(0);
    await page.fill("[name=otp]", previous);
    await click("Confirmar débito");
    await page.getByText("Simulación · Vencido", { exact: true }).waitFor();
    for (let j = 0; j < 17; j++) {
      const operacionId = randomUUID();
      rows.push({
        ...rows[0],
        id: BigInt(rows.length + 1),
        operacionId,
        referenciaBancaria: "SIM-DI-" + operacionId,
      });
    }
    await click("Actualizar débitos");
    await click("Anteriores");
    await page.locator(".di-history summary small").getByText(/#1 ·/).waitFor();
    await click("Más recientes");
    await page
      .locator(".di-history summary small")
      .getByText(/#21 ·/)
      .waitFor();
    await page.selectOption(".branch select", "2");
    await page.getByText("Aún no hay débitos").waitFor();
    await click("Validaciones");
    await click("Transferencia");
    await click("Cargar ejemplo");
    await click("Validar pago");
    await page.getByText("Simulación · Validado").waitFor();
    await click("Salir");
    await page.close();
    console.log("Débitos 8B + QA web OK", width);
  }
  assert.deepEqual(paymentTypes, ["1", "2", "1", "2"]);
} finally {
  process.env = original;
  globalThis.fetch = realFetch;
  await browser?.close();
  web.close();
  privateApi.close();
  await app.close();
}
