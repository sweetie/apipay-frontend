// Ensayo aislado sin systemd, credenciales del VPS ni conexiones al banco.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { publish } from "./publicar.mjs";

const root = mkdtempSync(join(tmpdir(), "ferozo-qa-"));
const checkout = join(root, "checkout");
let starts = 0;
async function start(dir) {
  starts++;
  const { server } = await import(pathToFileURL(join(dir, "server/qa.mjs")));
  const app = server(undefined, true);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  try {
    const base = "http://127.0.0.1:" + app.address().port;
    const html = await (await fetch(base)).text();
    const assets = Array.from(html.matchAll(/"(\/assets\/[^"]+)"/g));
    assert(assets.length >= 2);
    for (const [, file] of assets)
      assert.equal((await fetch(base + file)).status, 200);
  } finally {
    app.close();
  }
}
try {
  for (const name of [
    ".nvmrc",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "index.html",
    "src",
    "server",
    "test",
  ])
    cpSync(name, join(checkout, name), { recursive: true });
  await publish(checkout, root, start);
  const current = () => readlinkSync(join(root, "current"));
  const first = current();
  await publish(checkout, root, start);
  assert.equal(starts, 1);
  appendFileSync(join(checkout, "index.html"), "\n<!-- segunda versión -->\n");
  await assert.rejects(
    publish(checkout, root, async (dir) => {
      if (dir !== join(root, first)) throw Error("fallo de arranque simulado");
      await start(dir);
    }),
  );
  assert.equal(starts, 2);
  assert.equal(current(), first);
  await publish(checkout, root, start);
  assert.notEqual(current(), first);
  assert.equal(starts, 3);
  const last = current();
  writeFileSync(join(checkout, "package.json"), "{");
  await assert.rejects(publish(checkout, root, start));
  assert.equal(current(), last);
  console.log(
    "OK · publicación, recursos, sin cambios, recuperación, actualización y build inválido",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
