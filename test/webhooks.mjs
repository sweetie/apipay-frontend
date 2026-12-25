import assert from "node:assert/strict";
import { chromium } from "playwright";
import { server, gateway } from "../server/qa.mjs";
import { once } from "node:events";
const token = crypto.randomUUID();
const streams = new Map();
const cfg = {
  tenantId: 3,
  clientId: crypto.randomUUID(),
  clientSecret: crypto.randomUUID(),
};
const technical = crypto.randomUUID();
let saved,
  duplicate,
  bank = false,
  bankRow;
const api = async (path, auth, body, signal) => {
  if (path === "auth/login") return { accessToken: token, expiresIn: 60 };
  if (path === "tecnica/token")
    return { accessToken: technical, expiresIn: 300 };
  if (path === "tecnica/me")
    return {
      clientId: cfg.clientId,
      tipo: "BACKEND",
      tenantId: 3,
      vinculada: false,
    };
  if (path === "pagos/validar") {
    assert.equal(auth, technical);
    if (bank) {
      assert.equal("escenario" in body, false);
      assert.equal(body.tipoPago, "2");
      bankRow = {
        id: 30,
        sucursalId: "1",
        cajeroId: 41,
        creada: new Date().toISOString(),
        referencia: body.referencia,
        tipoPago: body.tipoPago,
        monto: body.monto,
        simulado: false,
        aplicado: false,
        estado: "VALIDADO",
      };
      return { ...bankRow, proveedor: "banco-activo-qa" };
    }
    if (body.sucursalId === "2") {
      assert.equal(body.referencia, saved.referencia);
      assert.equal(body.monto, saved.monto);
      duplicate = {
        ...saved,
        id: 24,
        sucursalId: "2",
        cajeroId: 42,
        cajero: "Caja Norte",
        eventoId: null,
        estado: "PREVIAMENTE_VALIDADO",
        original: {
          id: saved.id,
          sucursalId: "1",
          sucursal: "Central",
          cajeroId: saved.cajeroId,
          cajero: saved.cajero,
          creada: "2026-12-25T18:35:00.000Z",
        },
      };
      return { ...duplicate, proveedor: "simulator" };
    }
    saved = {
      id: 23,
      cajeroId: 41,
      sucursalId: body.sucursalId,
      estado: "VALIDADO",
      referencia: body.referencia,
      monto: body.monto,
      creada: new Date().toISOString(),
      tipoPago: body.tipoPago,
      simulado: true,
      aplicado: false,
    };
    return {
      estado: "VALIDADO",
      simulado: true,
      aplicado: false,
      proveedor: "simulator",
      validacionId: saved.id,
    };
  }
  assert.ok(auth === token);
  if (path === "auth/me")
    return {
      tenantId: 3,
      rol: "admin",
      validador: bank
        ? { proveedor: "banco-activo-qa", tipos: ["2"] }
        : undefined,
    };
  if (path === "auth/logout") return;
  if (path === "me/sucursales")
    return ["Central", "Norte"].map((nombre, i) => ({
      nombre,
      id: String(i + 1),
      activo: true,
    }));
  if (path.includes("/validaciones")) {
    if (bank) return { items: bankRow ? [bankRow] : [], anterior: null };
    const old = path.endsWith("/anteriores/22");
    return path.startsWith("me/sucursales/1/")
      ? {
          items: [
            ...(saved && !old ? [saved] : []),
            {
              id: old ? 2 : 22,
              sucursalId: "1",
              estado: "VALIDADO",
              referencia: old ? "ANTERIOR-002" : "CENTRAL-022",
              monto: "20.00",
              creada: new Date().toISOString(),
              tipoPago: "1",
              simulado: true,
              aplicado: false,
            },
          ],
          anterior: old ? null : 22,
        }
      : { items: duplicate ? [duplicate] : [], anterior: null };
  }
  const branch = /^me\/sucursales\/([12])\/webhooks\/stream$/.exec(path)?.[1];
  assert.ok(branch);
  return new Response(
    new ReadableStream({
      start(controller) {
        const write = (items) =>
          controller.enqueue(
            new TextEncoder().encode(
              "data: " + JSON.stringify({ items }) + "\n\n",
            ),
          );
        streams.set(branch, write);
        signal.addEventListener("abort", () => {
          streams.delete(branch);
          controller.close();
        });
        write([]);
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
};
const app = server(gateway(api, async () => cfg));
app.listen(0, "127.0.0.1");
await once(app, "listening");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto("http://127.0.0.1:" + app.address().port);
  await page.locator("#email").fill("test@example.invalid");
  await page.locator("#pass").fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page.getByText("En vivo").waitFor();
  await page.getByText(/CENTRAL-022/).waitFor();
  await page.getByRole("button", { name: "Anteriores", exact: true }).click();
  await page.getByText(/ANTERIOR-002/).waitFor();
  await page.getByRole("button", { name: "Más recientes" }).click();
  await page.getByText(/CENTRAL-022/).waitFor();
  await page.getByRole("button", { name: "Cargar ejemplo" }).click();
  await page.getByRole("button", { name: "Validar pago" }).click();
  await page
    .locator(".validation-history")
    .getByText(/#23 · Usuario #41/)
    .waitFor();
  const data = {
    id: "123",
    sucursalId: "1",
    estado: "RECIBIDO",
    referencia: "QA-123456",
    monto: "75.25",
    moneda: "VES",
    recibidoAt: new Date().toISOString(),
    simulado: true,
    aplicado: false,
  };
  streams.get("1")([data]);
  await page.getByText("Bs. 75,25").waitFor();
  streams.get("1")([{ ...data, estado: "PROCESADO" }]);
  await page.getByText("Procesado").waitFor();
  saved.eventoId = data.id;
  saved.cajero = "Caja QA";
  const linked = {
    ...data,
    referencia: saved.referencia,
    monto: saved.monto,
    conciliado: true,
    cajero: saved.cajero,
    cajeroId: saved.cajeroId,
    validacionId: saved.id,
  };
  streams.get("1")([linked]);
  await page.locator(".webhooks").getByText("Conciliado").waitFor();
  await page.locator(".validation-history").getByText("Conciliado").waitFor();
  await page.getByText("Central · Caja QA #41 · Validación #23").waitFor();
  await page.getByText("Central · Webhook #123").waitFor();
  streams.get("1")([
    { ...data, duplicado: true, id: "124" },
    { ...data, revision: "MONTO_DISTINTO", id: "125" },
    linked,
  ]);
  await page.getByText("Duplicado").waitFor();
  await page.getByText("Monto distinto").waitFor();
  streams.get("1")([linked]);
  await page.getByText("Duplicado").waitFor({ state: "hidden" });
  assert.equal(await page.locator(".webhooks .entry").count(), 1);
  await page.locator(".branch select").selectOption("2");
  await page.getByText("En vivo").waitFor();
  assert.equal(await page.locator(".webhooks .entry").count(), 0);
  await page.getByText("Aún no hay validaciones").waitFor();
  assert.equal(await page.getByText(/CENTRAL-022/).count(), 0);
  await page.getByRole("button", { name: "Cargar ejemplo" }).click();
  await page.getByRole("button", { name: "Validar pago" }).click();
  for (const target of [
    page.getByRole("status"),
    page.locator(".validation-history .entry"),
  ]) {
    await target.locator(".original").waitFor();
    assert.match(await target.innerText(), /Ya validado/);
    const info = await target.locator(".original").innerText();
    assert.match(info, /Validación original #23/);
    assert.match(info, /Central · Caja QA/);
    assert.match(info, /14:35/);
  }
  assert.match(
    await page.locator(".validation-history").innerText(),
    /#24 · Caja Norte #42/,
  );
  await page.setViewportSize({ width: 375, height: 850 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.locator(".branch select").selectOption("1");
  await page.getByText(/CENTRAL-022/).waitFor();
  await page.setViewportSize({ width: 375, height: 850 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByRole("button", { name: "Salir" }).click();
  await page.getByText("Explorar demo").waitFor();
  await page.locator("#email").fill("test@example.invalid");
  await page.locator("#pass").fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page
    .locator(".validation-history")
    .getByText(/#23 · Caja QA #41/)
    .waitFor();
  await page.getByRole("button", { name: "Salir" }).click();
  await page.getByText("Explorar demo").waitFor();
  bank = true;
  await page.locator("#email").fill("test@example.invalid");
  await page.locator("#pass").fill(crypto.randomUUID());
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await page.getByText("Banco Activo · QA", { exact: true }).waitFor();
  await page.getByText("En vivo").waitFor();
  assert.equal(await page.locator("[name=scenario]").count(), 0);
  assert.equal(await page.getByText("Cargar ejemplo").count(), 0);
  assert.ok(
    await page.getByRole("button", { name: "Pago móvil" }).isDisabled(),
  );
  await page.locator("[name=bank]").selectOption("0102");
  for (const [field, value] of Object.entries({
    account: "00000000000000000001",
    document: "1",
    amount: "75,25",
    date: "2026-12-16",
    ref: "QA-123456",
  }))
    await page.locator("[name=" + field + "]").fill(value);
  await page.getByRole("button", { name: "Consultar Banco Activo QA" }).click();
  await page.getByText("Banco Activo QA · Validado").waitFor();
  await page.locator(".validation-history").getByText(/#30/).waitFor();
  bankRow.eventoId = "310";
  streams.get("1")([
    {
      ...linked,
      id: "310",
      simulado: false,
      referencia: bankRow.referencia,
      monto: bankRow.monto,
      validacionId: 30,
    },
  ]);
  await page.getByText("Central · Webhook #310").waitFor();
  await page.locator(".webhooks").getByText("Conciliado").waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  if (process.env.PREVIEW_DIR)
    await page.screenshot({
      path: process.env.PREVIEW_DIR + "/certificacion.png",
      fullPage: true,
    });
  await page.getByRole("button", { name: "Salir" }).click();
  console.log("OK · certificación de Banco Activo con transporte simulado");
  console.log(
    "OK · historial tras validar y volver a entrar, paginación, SSE, sedes y móvil",
  );
} finally {
  await browser?.close();
  app.closeAllConnections();
  app.close();
}
