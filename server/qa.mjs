import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { createServer } from "node:http";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const host = "127.0.0.1:5181";
const base = "https://apipay-qa.mascialab.com/api/v1/";
class Failure extends Error {
  constructor(status) {
    super();
    this.status = status;
  }
}
async function call(path, token, body, signal, userToken) {
  const stream = path.endsWith("/stream");
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: stream
      ? AbortSignal.any([signal, AbortSignal.timeout(610000)])
      : AbortSignal.timeout(path === "pagos/validar" ? 28000 : 8000),
    headers: {
      ...(path === "pagos/validar" && userToken
        ? { "Apipay-User-Authorization": "Bearer " + userToken }
        : {}),
      ...(token ? { authorization: "Bearer " + token } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Failure(response.status);
  if (stream) {
    if (
      !response.body ||
      !response.headers.get("content-type")?.startsWith("text/event-stream")
    )
      throw new Failure(502);
    return response;
  }
  if (response.status !== 204) return response.json();
}
async function config() {
  const path =
    process.env.APIPAY_QA_CONFIG ??
    process.env.MASCIA_QA_CONFIG ??
    homedir() + "/.config/apipay-mascia-qa/qa.json";
  if (!path || !isAbsolute(path)) throw new Failure(503);
  const info = await lstat(path).catch(() => {
    throw new Failure(503);
  });
  if (!info.isFile() || info.uid !== process.getuid() || info.mode & 0o077)
    throw new Failure(503);
  const data = JSON.parse(await readFile(path, "utf8"));
  if (!Number.isSafeInteger(data.tenantId) || data.tenantId < 1)
    throw new Failure(503);
  return data;
}
export function gateway(api = call, settings = config) {
  const sessions = new Map();
  let technical;
  async function checkUser(token, tenantId) {
    const user = await api("auth/me", token);
    if (user.tenantId !== tenantId || !["admin", "cajero"].includes(user.rol))
      throw new Failure(403);
    // Las versiones anteriores solo admiten el escenario explícito del simulador.
    const mode =
      user.validador === undefined
        ? { proveedor: "simulator", tipos: ["1", "2"] }
        : user.validador;
    if (
      !mode ||
      !["simulator", "banco-activo-qa", "disabled"].includes(mode.proveedor) ||
      !Array.isArray(mode.tipos) ||
      !mode.tipos.every((t) => ["1", "2"].includes(t))
    )
      throw new Failure(502);
    return {
      admin: user.rol === "admin",
      mode: { proveedor: mode.proveedor, tipos: mode.tipos },
    };
  }
  async function client({ tenantId, clientId, clientSecret }) {
    if (!clientId || !clientSecret) throw new Failure(503);
    if (
      technical?.tenantId === tenantId &&
      technical.clientId === clientId &&
      technical.until > Date.now()
    )
      return technical.token;
    const { accessToken, expiresIn } = await api("tecnica/token", undefined, {
      clientId,
      clientSecret,
    });
    if (!accessToken) throw new Failure(502);
    const profile = await api("tecnica/me", accessToken);
    if (
      profile.tenantId !== tenantId ||
      profile.tipo !== "BACKEND" ||
      profile.clientId !== clientId ||
      profile.vinculada !== false
    )
      throw new Failure(403);
    technical = {
      tenantId,
      clientId,
      token: accessToken,
      until: Date.now() + 1000 * (Math.min(expiresIn, 300) - 15),
    };
    return accessToken;
  }
  return async function dispatch(route, id, body, signal) {
    for (const [key, value] of sessions)
      if (value.until <= Date.now()) sessions.delete(key);
    const cfg = await settings();
    if (route === "POST /api/v1/auth/login") {
      if (typeof body.email !== "string" || typeof body.password !== "string")
        throw new Failure(400);
      const { accessToken, expiresIn } = await api("auth/login", undefined, {
        email: body.email,
        password: body.password,
      });
      if (!accessToken || !(expiresIn > 0)) throw new Failure(502);
      let validador, admin;
      try {
        ({ mode: validador, admin } = await checkUser(
          accessToken,
          cfg.tenantId,
        ));
      } catch (err) {
        await api("auth/logout", accessToken, {}).catch(() => {});
        throw err;
      }
      const handle = randomUUID();
      sessions.set(handle, {
        token: accessToken,
        validador,
        until: Date.now() + expiresIn * 1000,
      });
      return { accessToken: handle, validador, admin, tenantId: cfg.tenantId };
    }
    const token = sessions.get(id)?.token;
    if (!token) throw new Failure(401);
    if (route === "POST /api/v1/auth/logout") {
      sessions.delete(id);
      await api("auth/logout", token, {});
      return;
    }
    const management =
      /^(GET|POST) \/api\/v1\/(configuraciones-bancarias(?:\/receptores|\/[1-9]\d{0,9}\/rotar)?|credenciales-webhook\/banco-activo(?:\/(?:emitir|revocar))?)$/.exec(
        route,
      );
    if (management) {
      if (!(await checkUser(token, cfg.tenantId)).admin) throw new Failure(403);
      const [, method, path] = management;
      const accounts = "configuraciones-bancarias";
      const webhook = "credenciales-webhook/banco-activo";
      if (path === accounts + "/receptores") {
        const fields = [
          "movil",
          "webhookMovil",
          "transferencia",
          "webhookTransferencia",
          "version",
        ];
        if (method === "POST") {
          const allowed = [...fields, "currentPassword"];
          if (
            Object.keys(body).length !== allowed.length ||
            !allowed.every((k) => Object.hasOwn(body, k))
          )
            throw new Failure(400);
        }
        const result = await api(
          path,
          token,
          method === "POST" ? body : undefined,
        );
        return Object.fromEntries(fields.map((k) => [k, result[k]]));
      }
      if (method === "GET") {
        if (path === webhook) {
          const { actual, disponibles, cabecera } = await api(path, token);
          return {
            actual: actual && {
              version: actual.version,
              cuentas: actual.cuentas,
              revocadaAt: actual.revocadaAt,
            },
            disponibles,
            cabecera,
          };
        }
        if (path !== accounts) throw new Failure(404);
        const all = [];
        let cursor = 0;
        for (;;) {
          const rows = await api(
            accounts + "?limit=100" + (cursor ? "&cursor=" + cursor : ""),
            token,
          );
          for (const {
            id,
            estado,
            cuentaId,
            cuentaReceptor,
            version,
          } of rows) {
            if (
              !Number.isSafeInteger(id) ||
              id <= cursor ||
              !/^\*{4}\d{0,4}$/.test(cuentaReceptor)
            )
              throw new Failure(502);
            all.push({ id, estado, cuentaId, cuentaReceptor, version });
            cursor = id;
          }
          if (rows.length < 100) return all;
        }
      }
      if (path === webhook) throw new Failure(404);
      const issue = path.endsWith("/emitir");
      const keys = [
        "currentPassword",
        ...(path === accounts
          ? [
              "proveedor",
              "ambiente",
              "cuentaReceptor",
              "identificadorReceptor",
              "codigoEmpresa",
              "apiKey",
            ]
          : [
              "version",
              ...(issue
                ? ["cuentas"]
                : path.endsWith("/rotar")
                  ? ["apiKey"]
                  : []),
            ]),
      ];
      if (
        Object.keys(body).length !== keys.length ||
        !keys.every((key) => Object.hasOwn(body, key))
      )
        throw new Failure(400);
      if (
        path === accounts &&
        (body.ambiente !== "QA" || body.proveedor !== "ACTIVO")
      )
        throw new Failure(400);
      const result = await api(path, token, body);
      return issue ? { apiKey: result.apiKey } : { ok: true };
    }
    const activity =
      /^GET \/api\/v1\/(me\/sucursales\/[1-9]\d{0,19}\/(?:webhooks(?:\/stream)?|validaciones(?:\/anteriores\/[1-9]\d{0,9})?))$/.exec(
        route,
      );
    if (activity) {
      await checkUser(token, cfg.tenantId);
      return api(activity[1], token, undefined, signal);
    }
    if (
      !["GET /api/v1/me/sucursales", "POST /api/v1/pagos/validar"].includes(
        route,
      )
    )
      throw new Failure(404);
    const { mode } = await checkUser(token, cfg.tenantId);
    const prior = sessions.get(id)?.validador;
    if (
      !prior ||
      prior.proveedor !== mode.proveedor ||
      prior.tipos.join() !== mode.tipos.join()
    )
      throw new Failure(412);
    const branches = await api("me/sucursales", token);
    if (route.startsWith("GET")) return branches;
    if (!branches.some((b) => b.activo === true && b.id === body.sucursalId))
      throw new Failure(403);
    const bank = mode.proveedor === "banco-activo-qa";
    if (mode.proveedor === "disabled" || !mode.tipos.includes(body.tipoPago))
      throw new Failure(403);
    const fields = [
      "sucursalId",
      "tipoPago",
      "identificadorEmisor",
      "bancoEmisor",
      "cuentaEmisor",
      "monto",
      "fechaTransaccion",
      "referencia",
      ...(bank ? [] : ["escenario"]),
    ];
    if (
      (!bank && !["00", "01", "02", "503"].includes(body.escenario)) ||
      fields.some((k) => typeof body[k] !== "string") ||
      Object.keys(body).length !== fields.length
    )
      throw new Failure(400);
    try {
      const result = await api(
        "pagos/validar",
        await client(cfg),
        body,
        signal,
        token,
      );
      if (
        result.simulado !== !bank ||
        result.aplicado !== false ||
        result.proveedor !== mode.proveedor
      )
        throw new Failure(502);
      const original =
        result.estado === "PREVIAMENTE_VALIDADO" && result.original;
      return {
        estado: result.estado,
        simulado: !bank,
        proveedor: mode.proveedor,
        aplicado: false,
        ...(original && {
          original: {
            id: original.id,
            sucursalId: original.sucursalId,
            sucursal: original.sucursal,
            cajeroId: original.cajeroId,
            cajero: original.cajero,
            creada: original.creada,
          },
        }),
      };
    } catch (e) {
      if (e.status === 401) {
        technical = undefined;
        throw new Failure(502);
      }
      throw e;
    }
  };
}
async function readBody(req) {
  if (!/^application\/json(;|$)/i.test(req.headers["content-type"] ?? ""))
    throw new Failure(415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new Failure(413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) ?? {};
  } catch {
    throw new Failure(400);
  }
}
export function server(dispatch = gateway()) {
  return createServer(async (req, res) => {
    const localHost = "127.0.0.1:" + req.socket.localPort;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      if (
        req.headers.host !== localHost ||
        (req.headers.origin && req.headers.origin !== "http://" + localHost)
      )
        throw new Failure(403);
      if (
        req.method === "GET" &&
        (req.url === "/" || /^\/assets\/[\w-]+\.(css|js)$/.test(req.url))
      ) {
        const asset = req.url === "/" ? "/index.html" : req.url;
        const file = await readFile(
          new URL("../dist-qa" + asset, import.meta.url),
        );
        res.setHeader(
          "Content-Type",
          asset.endsWith(".js")
            ? "text/javascript"
            : asset.endsWith(".css")
              ? "text/css"
              : "text/html; charset=utf-8",
        );
        return res.end(file);
      }
      if (!req.url.startsWith("/api/v1/")) throw new Failure(404);
      const body = req.method === "POST" ? await readBody(req) : undefined;
      const connection = new AbortController();
      res.once("close", () => connection.abort());
      const data = await dispatch(
        req.method + " " + req.url,
        req.headers.authorization?.match(/^Bearer (.+)$/)?.[1],
        body,
        connection.signal,
      );
      if (data instanceof Response) {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders();
        for await (const chunk of data.body) {
          if (res.destroyed || !res.write(chunk)) break;
        }
        return res.end();
      }
      if (data === undefined) return res.writeHead(204).end();
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(data));
    } catch (e) {
      if (res.headersSent || res.destroyed) return res.end();
      res.writeHead(e instanceof Failure ? e.status : 502).end();
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  server().listen(5181, "127.0.0.1", () =>
    console.log("ApiPay QA · http://" + host),
  );
}
