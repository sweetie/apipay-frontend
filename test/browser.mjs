import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
const server = await createServer({ server: { port: 0 } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
  });
  for (const width of [1440, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(4000);
    const calls = [];
    const token = crypto.randomUUID();
    await page.route("**/api/v1/**", async (route) => {
      const path = new URL(route.request().url()).pathname.slice(8);
      calls.push(path);
      const replies = {
        "auth/login": { accessToken: token },
        "me/sucursales": [{ id: "25", nombre: "Central", activo: true }],
        "pagos/validar": {
          simulado: true,
          estado: "NO_ENCONTRADO",
          aplicado: false,
        },
        "auth/logout": {},
      };
      if (path === "pagos/validar") {
        const body = route.request().postDataJSON();
        assert.equal(body.sucursalId, "25");
        assert.equal(body.monto, "50.50");
        assert.equal(body.identificadorEmisor, "V1");
      }
      await route.fulfill({ json: replies[path] });
    });
    await page.goto(server.resolvedUrls.local[0]);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const snap = async (name) => {
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (process.env.PREVIEW_DIR)
        await page.screenshot({
          path: process.env.PREVIEW_DIR + "/" + name + width + ".png",
          fullPage: true,
        });
    };
    await page.getByText("Explorar demo").waitFor();
    assert.equal(await page.title(), "ApiPay · Validador de pagos");
    assert.equal(await page.locator(".brand").innerText(), "ApiPay");
    await snap("login");
    await click("Explorar demo");
    await click("Cargar ejemplo");
    await click("Validar pago");
    await page.getByText("Simulación · Validado").waitFor();
    assert.equal(await page.locator(".brand").innerText(), "ApiPay");
    await snap("validador");
    await page.locator(".branch select").selectOption("2");
    await page.getByText("Aún no hay validaciones").waitFor();
    await click("Transferencia");
    await click("Cargar ejemplo");
    await page.locator("[name=scenario]").selectOption("01");
    await click("Validar pago");
    await page.getByText("Simulación · Ya validado").waitFor();
    await click("Salir");
    assert.equal(calls.length, 0);
    await page.locator("#email").fill("demo@example.test");
    await page.locator("#pass").fill(crypto.randomUUID());
    await click("Iniciar sesión");
    await click("Cargar ejemplo");
    await click("Validar pago");
    await page.getByText("Simulación · No encontrado").waitFor();
    await click("Salir");
    await page.getByText("Explorar demo").waitFor();
    assert.deepEqual(calls, [
      "auth/login",
      "me/sucursales",
      "pagos/validar",
      "auth/logout",
    ]);
    await page.close();
    console.log("OK", width);
  }
} finally {
  await browser?.close();
  await server.close();
}
