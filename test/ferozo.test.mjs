import test from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { server } from "../server/qa.mjs";

test("Ferozo acepta únicamente el origen HTTPS de pagos QA detrás de Apache", async (t) => {
  let calls = 0;
  const app = server(async () => {
    calls++;
    return { ok: true };
  }, true);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const base = "http://127.0.0.1:" + app.address().port;
  const post = (headers) =>
    fetch(base + "/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: "{}",
    });
  const origin = "https://pagos-qa.mascialab.com";
  for (const headers of [
    {},
    { origin: "null" },
    { origin: base },
    { origin: "http://pagos-qa.mascialab.com" },
    {
      origin: origin + ".example.org",
      "x-forwarded-host": "pagos-qa.mascialab.com",
    },
  ])
    assert.equal((await post(headers)).status, 403);
  assert.equal((await post({ origin })).status, 200);
  assert.equal(calls, 1);
  for (const path of [
    "/.git/config",
    "/qa.json",
    "/server/qa.mjs",
    "/assets/config.json",
  ])
    assert.equal((await fetch(base + path)).status, 404);
});
