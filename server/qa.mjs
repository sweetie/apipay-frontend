import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { readFile, lstat, mkdir, rmdir } from "node:fs/promises";
import { createServer } from "node:http";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

const publicOrigin = "https://pagos-qa.mascialab.com";
const debitBase = "http://127.0.0.1:38178/api/v1/";
const base = "https://apipay-qa.mascialab.com/api/v1/";
class Failure extends Error {
  constructor(status) {
    super();
    this.status = status;
  }
}
async function call(path, token, body, signal, userToken) {
  const stream = path.endsWith("/stream");
  const debit = path.startsWith("debitos-inmediatos/");
  const response = await fetch((debit ? debitBase : base) + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: stream
      ? AbortSignal.any([signal, AbortSignal.timeout(610000)])
      : AbortSignal.timeout(path === "pagos/validar" ? 28000 : 8000),
    headers: {
      ...((debit || path === "pagos/validar") && userToken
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
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const decimalId = (v) => typeof v === "string" && /^[1-9]\d{0,19}$/.test(v);
const states = [
  "APROBADO",
  "RECHAZADO",
  "EN_REVISION",
  "ESPERANDO_OTP",
  "EXPIRADO",
];
const date = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
function debitRow(row, branch, action, order) {
  if (
    row?.simulado !== true ||
    row.aplicado !== false ||
    row.sucursalId !== branch ||
    !decimalId(row.id) ||
    !uuid.test(row.operacionId) ||
    (order && order !== row.operacionId) ||
    !states.includes(row.estado) ||
    row.moneda !== "VES" ||
    typeof row.monto !== "string" ||
    !/^\d{1,12}\.\d{2}$/.test(row.monto) ||
    !date(row.creada) ||
    !date(row.otpVenceAt) ||
    ![0, 1, 2, 3].includes(row.intentosRestantes) ||
    row.referencia !==
      (row.estado === "APROBADO" ? "SIM-DI-" + row.operacionId : null)
  )
    throw new Failure(502);
  const {
    id,
    operacionId,
    estado,
    monto,
    referencia,
    creada,
    otpVenceAt,
    intentosRestantes,
  } = row;
  const out = {
    id,
    operacionId,
    estado,
    monto,
    referencia,
    creada,
    otpVenceAt,
    intentosRestantes,
    sucursalId: branch,
    simulado: true,
    aplicado: false,
    moneda: "VES",
  };
  if (
    action === "otp" &&
    estado === "ESPERANDO_OTP" &&
    row.otpSimulado !== undefined
  ) {
    if (typeof row.otpSimulado !== "string" || !/^\d{6}$/.test(row.otpSimulado))
      throw new Failure(502);
    out.otpSimulado = row.otpSimulado;
  }
  if (action === "confirmar" && row.codigo === "OTP_INVALIDO")
    out.codigo = row.codigo;
  if (!action) {
    if (!Array.isArray(row.eventos)) throw new Failure(502);
    out.eventos = row.eventos.map(
      ({ estado, etapa, createdAt, codigoResultado }) => {
        if (
          !states.includes(estado) ||
          !["OTP", "CONFIRMACION"].includes(etapa) ||
          !date(createdAt)
        )
          throw new Failure(502);
        return {
          estado,
          etapa,
          createdAt,
          invalido: codigoResultado === "OTP_INVALIDO",
        };
      },
    );
  }
  return out;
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
// systemd provides a private writable directory. No write access to qa.json.
export function debitSwitch(directory) {
  return async (cfg, next) => {
    const file = directory + "/activo-" + cfg.tenantId;
    if (next === true)
      await mkdir(file, { mode: 0o700 }).catch((e) => {
        if (e.code !== "EEXIST") throw e;
      });
    if (next === false)
      await rmdir(file).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    return lstat(file)
      .then((info) => info.isDirectory())
      .catch((e) => {
        if (e.code === "ENOENT") return false;
        throw e;
      });
  };
}
export function gateway(api = call, settings = config, toggle) {
  async function active(cfg) {
    if (cfg.debitoSimulado !== true) return false;
    return toggle ? toggle(cfg).catch(() => false) : true;
  }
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
      return {
        accessToken: handle,
        validador,
        admin,
        tenantId: cfg.tenantId,
        ...((await active(cfg)) && { debitoSimulado: true }),
      };
    }
    const token = sessions.get(id)?.token;
    if (!token) throw new Failure(401);
    if (route === "POST /api/v1/auth/logout") {
      sessions.delete(id);
      await api("auth/logout", token, {});
      return;
    }
    if (
      [
        "GET /api/v1/configuracion/debito",
        "POST /api/v1/configuracion/debito",
      ].includes(route)
    ) {
      if (!(await checkUser(token, cfg.tenantId)).admin) throw new Failure(403);
      const preparado = cfg.debitoSimulado === true && !!toggle;
      if (route.startsWith("GET"))
        return { preparado, activo: await active(cfg) };
      if (!preparado) throw new Failure(503);
      if (typeof body?.activo !== "boolean" || Object.keys(body).length !== 1)
        throw new Failure(400);
      if (body.activo) {
        const branches = await api("me/sucursales", token);
        const site = branches.find((b) => b.activo && decimalId(b.id));
        if (!site) throw new Failure(403);
        try {
          const page = await api(
            "debitos-inmediatos/sucursales/" + site.id + "/historial",
            await client(cfg),
            undefined,
            signal,
            token,
          );
          if (!Array.isArray(page?.items)) throw new Failure(502);
        } catch {
          technical = undefined;
          throw new Failure(503);
        }
      }
      return { preparado, activo: await toggle(cfg, body.activo) };
    }
    const debit =
      /^(?:POST \/api\/v1\/debitos-inmediatos\/(otp|confirmar)|GET \/api\/v1\/debitos-inmediatos\/sucursales\/([1-9]\d{0,19})\/historial(?:\/anteriores\/[1-9]\d{0,19})?)$/.exec(
        route,
      );
    if (debit) {
      if (!(await active(cfg))) throw new Failure(404);
      const [, action, site] = debit;
      const branch = site ?? body?.sucursalId;
      if (action) {
        const fields = [
          "operacionId",
          "sucursalId",
          ...(action === "otp"
            ? [
                "monto",
                "bancoPagador",
                "cuentaPagador",
                "identificadorPagador",
                "nombrePagador",
                "descripcion",
                "escenario",
              ]
            : ["otp"]),
        ];
        if (
          !body ||
          Object.keys(body).length !== fields.length ||
          fields.some((k) => typeof body[k] !== "string") ||
          !uuid.test(body.operacionId)
        )
          throw new Failure(400);
      }
      await checkUser(token, cfg.tenantId);
      const branches = await api("me/sucursales", token);
      if (!branches.some((b) => b.activo === true && b.id === branch))
        throw new Failure(403);
      const path = route.split("/api/v1/")[1];
      try {
        const value = await api(
          path,
          await client(cfg),
          action ? body : undefined,
          signal,
          token,
        );
        if (action) return debitRow(value, branch, action, body.operacionId);
        if (
          !Array.isArray(value?.items) ||
          value.items.length > 20 ||
          !(value.anterior === null || decimalId(value.anterior))
        )
          throw new Failure(502);
        return {
          anterior: value.anterior,
          items: value.items.map((row) => debitRow(row, branch)),
        };
      } catch (e) {
        if (e.status === 401) {
          technical = undefined;
          throw new Failure(502);
        }
        throw e;
      }
    }
    const management =
      /^(GET|POST) \/api\/v1\/(configuraciones-bancarias\/empresa|credenciales-webhook\/banco-activo(?:\/(?:emitir|revocar))?)$/.exec(
        route,
      );
    if (management) {
      if (!(await checkUser(token, cfg.tenantId)).admin) throw new Failure(403);
      const [, method, path] = management;
      const profile = path === "configuraciones-bancarias/empresa";
      const hook = path === "credenciales-webhook/banco-activo";
      const issue = path.endsWith("/emitir");
      if (
        (method === "GET" && !profile && !hook) ||
        (method === "POST" && hook)
      )
        throw new Failure(404);
      const fields = [
        "telefonoMovil",
        "cuentaReceptor",
        "codigoEmpresa",
        "identificadorReceptor",
      ];
      if (method === "POST") {
        const required = [
          "currentPassword",
          "version",
          ...(issue ? ["cuentas"] : []),
        ];
        const allowed = profile ? [...required, ...fields, "apiKey"] : required;
        if (
          !required.every((k) => Object.hasOwn(body, k)) ||
          Object.keys(body).some((k) => !allowed.includes(k))
        )
          throw new Failure(400);
      }
      const result = await api(
        path,
        token,
        method === "POST" ? body : undefined,
      );
      if (profile) {
        const { version, anterior, cuenta } = result;
        if (!cuenta) return { version, anterior, cuenta: null };
        if (
          !fields.every(
            (k) =>
              /^\*{4}\d{0,4}$/.test(cuenta[k]) ||
              /^\*{4}\S{4}$/.test(cuenta[k]),
          )
        )
          throw new Failure(502);
        const {
          cuentaId,
          telefonoMovil,
          cuentaReceptor,
          codigoEmpresa,
          identificadorReceptor,
        } = cuenta;
        return {
          version,
          anterior,
          cuenta: {
            cuentaId,
            telefonoMovil,
            cuentaReceptor,
            codigoEmpresa,
            identificadorReceptor,
          },
        };
      }
      if (hook) {
        const { actual, disponibles, cabecera } = result;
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
export function server(dispatch = gateway(), hosted = false) {
  return createServer(async (req, res) => {
    const localHost = "127.0.0.1:" + req.socket.localPort;
    const origin = hosted ? publicOrigin : "http://" + localHost;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      if (
        req.headers.host !== localHost ||
        (req.headers.origin !== undefined && req.headers.origin !== origin) ||
        (hosted && req.method === "POST" && !req.headers.origin)
      )
        throw new Failure(403);
      if (
        (req.method === "GET" || req.method === "HEAD") &&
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
  const hosted = process.argv[2] === "--ferozo";
  if (hosted) {
    try {
      if (!process.env.APIPAY_QA_CONFIG) throw new Failure(503);
      const { clientId, clientSecret } = await config();
      if (
        ![clientId, clientSecret].every(
          (v) => typeof v === "string" && v.trim(),
        )
      )
        throw new Failure(503);
    } catch {
      console.error("Configuración privada de pagos QA ausente o inválida.");
      process.exit(1);
    }
  }
  server(
    gateway(
      call,
      config,
      hosted ? debitSwitch("/var/lib/pagos-debito-qa") : undefined,
    ),
    hosted,
  ).listen(5181, "127.0.0.1", () =>
    console.log(
      hosted ? "ApiPay QA · Ferozo" : "ApiPay QA · http://127.0.0.1:5181",
    ),
  );
}
