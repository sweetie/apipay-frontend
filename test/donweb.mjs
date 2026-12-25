import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const accounts = readFileSync(
  process.env.APIPAY_QA_ACCESOS ?? process.env.MASCIA_QA_ACCESOS,
  "utf8",
)
  .trim()
  .split(/\r?\n/)
  .map((row) => row.trim().split(/\s+/));
const loginOnly = process.argv.includes("--solo-login");
const duplicates = process.argv.includes("--duplicados");
const reference = () => "QA-" + crypto.randomUUID().slice(0, 16);
const shared = reference();
const cases = duplicates
  ? [
      ["central", ["Central"], "00", "Validado"],
      ["norte", ["Norte"], "00", "Ya validado"],
    ]
  : [
      ["admin", ["Central", "Norte", "Sur"], "00", "Validado"],
      ["central", ["Central"], "01", "Ya validado"],
      ["norte", ["Norte"], "02", "No encontrado"],
      ["sur", ["Sur"], "503", "Servicio no disponible"],
    ];
const browser = await chromium.launch({ channel: "chrome" });
let step = "inicio";
try {
  for (const [account, branches, code, label] of cases) {
    const page = await browser.newPage();
    page.setDefaultTimeout(45000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const observe = (path) =>
      page.waitForResponse(
        (r) => r.url() === "http://127.0.0.1:5181/api/v1/" + path,
      );
    try {
      await page.goto("http://127.0.0.1:5181/");
      await page.getByText("DonWeb · QA").waitFor();
      step = "login " + account;
      const [email, password] = accounts.find(([email]) =>
        email.endsWith("." + account + "@example.invalid"),
      );
      await page.locator("#email").fill(email);
      await page.locator("#pass").fill(password);
      const login = observe("auth/login");
      await click("Iniciar sesión");
      const status = (await login).status();
      console.log(step, status);
      assert.equal(status, 200);
      step = "sucursales";
      await page.locator(".branch select").waitFor();
      assert.deepEqual(
        (await page.locator(".branch option").allTextContents()).sort(),
        branches,
      );
      console.log(step, branches.join(", "));
      if (loginOnly) continue;
      if (account === "admin")
        await page.locator(".branch select").selectOption({ label: "Central" });
      if (["norte", "central"].includes(account)) await click("Transferencia");
      await click("Cargar ejemplo");
      await page.locator("[name=ref]").fill(duplicates ? shared : reference());
      await page.locator("[name=scenario]").selectOption(code);
      step = "validación " + code;
      const payment = observe("pagos/validar");
      await click("Validar pago");
      const res = await payment;
      console.log(step, res.status());
      assert.equal(res.status(), 200);
      const data = await res.json();
      assert.ok(data.simulado === true && data.aplicado === false);
      await page
        .getByRole("status")
        .filter({ hasText: "Simulación · " + label })
        .waitFor();
      if (duplicates) {
        const row = page
          .locator(".validation-history .entry")
          .filter({ hasText: shared });
        await row.getByText(label, { exact: true }).waitFor();
        if (account === "norte") {
          assert.equal(data.original.sucursal, "Central");
          assert.ok(
            data.original.cajero &&
              Number.isFinite(Date.parse(data.original.creada)),
          );
          for (const panel of [page.getByRole("status"), row]) {
            const info = await panel.locator(".original").innerText();
            assert.ok(
              info.includes(data.original.cajero) &&
                info.includes("Central") &&
                info.includes("Venezuela"),
            );
          }
        }
      }
      console.log("OK", label);
    } finally {
      if (await page.getByRole("button", { name: "Salir" }).isVisible()) {
        const out = observe("auth/logout");
        await click("Salir");
        assert.equal((await out).status(), 204);
      }
      await page.close();
    }
  }
} catch {
  console.error("No verificado:", step);
  process.exitCode = 1;
} finally {
  await browser.close();
}
