import { useState, useEffect, useCallback, type FormEvent } from "react";
import { ArrowLeft, Copy, Landmark } from "lucide-react";
import { request, Expired } from "./api";
type Account = {
  id: number;
  cuentaId: string;
  cuentaReceptor: string;
  estado: string;
  version: string;
};
type Hook = {
  cabecera: string;
  disponibles: string[];
  actual: null | {
    cuentas: string[];
    version: number;
    revocadaAt: string | null;
  };
};
const banks = "configuraciones-bancarias",
  hook = "credenciales-webhook/banco-activo";
const tabs = ["Cuentas", "Webhook", "GitHub Actions"];
function Value({ label, value }: { label: string; value: string }) {
  const [message, set] = useState("");
  return (
    <div className="bank-value">
      <strong>{label}</strong>
      <div>
        <code>{value || "Dejar vacío"}</code>
        {value && (
          <button
            type="button"
            aria-label={"Copiar " + label}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(value);
                set("Copiado");
              } catch {
                set("Copia el valor manualmente");
              }
            }}
          >
            <Copy size={17} />
            {message}
          </button>
        )}
      </div>
    </div>
  );
}
function mapping(tenant: number, selections: string[]) {
  return selections
    .map((id, i) => (id ? [tenant, i + 1, id].join(":") : ""))
    .filter(Boolean)
    .join(",");
}
function Actions({ tenant, rows }: { tenant: number; rows: Account[] }) {
  const [accounts, set] = useState(["", ""]),
    [overrides, change] = useState(["", ""]);
  return (
    <section className="panel">
      <h2>Preparar variables para GitHub</h2>
      <p>
        Elige el receptor de cada tipo de pago. Si el banco reporta el abono en
        otra cuenta, selecciónala para conciliar el webhook.
      </p>
      {["Pago móvil", "Transferencia"].map((name, i) => (
        <div className="bank-pair" key={name}>
          <label>
            {name}
            <select
              value={accounts[i]}
              onChange={(e) => {
                set(accounts.map((x, j) => (i === j ? e.target.value : x)));
                change(overrides.map((x, j) => (i === j ? "" : x)));
              }}
            >
              <option value="">Sin configurar</option>
              {rows
                .filter((r) => r.estado === "PREPARADA")
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.cuentaReceptor} · #{r.id}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Cuenta del webhook
            <select
              disabled={!accounts[i]}
              value={overrides[i]}
              onChange={(e) =>
                change(overrides.map((x, j) => (i === j ? e.target.value : x)))
              }
            >
              <option value="">La misma del validador</option>
              {rows
                .filter(
                  (r) =>
                    r.cuentaId &&
                    r.cuentaId !==
                      rows.find((a) => String(a.id) === accounts[i])?.cuentaId,
                )
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.cuentaReceptor} · #{r.id}
                  </option>
                ))}
            </select>
          </label>
        </div>
      ))}
      {accounts.some(Boolean) && (
        <>
          <p>
            Copia estos valores al entorno qa de GitHub. Conserva las entradas
            de otras empresas separadas por comas. Esta pantalla solo genera la
            selección para la empresa #{tenant}.
          </p>
          <Value label="ACTIVO_QA_ACCOUNTS" value={mapping(tenant, accounts)} />
          <Value
            label="ACTIVO_QA_WEBHOOK_ACCOUNTS"
            value={mapping(tenant, overrides)}
          />
          <p>
            Ejecuta configurar-banco con el simulador activo y luego
            verificar-banco. Para cambiar de proveedor ejecuta activar-banco o
            activar-simulador y vuelve a iniciar sesión.
          </p>
        </>
      )}
    </section>
  );
}
type Props = {
  token: string;
  tenant: number;
  back?: () => void;
  close: () => void;
  exit: (message: string) => void;
};
export function BankAdmin({ token, tenant, back, close, exit }: Props) {
  const [tab, select] = useState(0),
    [rows, setRows] = useState<Account[]>(),
    [status, setStatus] = useState<Hook>(),
    [rotate, setRotate] = useState<Account>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [key, setKey] = useState("");
  const fail = useCallback(
    (e: Error) => {
      if (e instanceof Expired) exit(e.message);
      else setError(e.message);
    },
    [exit],
  );
  const refresh = useCallback(async () => {
    setError("");
    setRows(undefined);
    setStatus(undefined);
    try {
      const list = await request(banks, token);
      setRows(list);
      if (tab === 1) setStatus(await request(hook, token));
    } catch (e) {
      fail(e as Error);
    }
  }, [token, fail, tab]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const current = status?.actual;
  const active = current && !current.revocadaAt;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form);
    const revoke =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "revoke";
    if (
      tab === 1 &&
      active &&
      !confirm("La clave actual dejará de funcionar. ¿Continuar?")
    )
      return;
    const currentPassword = data.get("currentPassword"),
      apiKey = data.get("apiKey");
    const path =
      tab === 1
        ? hook + (revoke ? "/revocar" : "/emitir")
        : rotate
          ? banks + "/" + rotate.id + "/rotar"
          : banks;
    const payload =
      tab === 1
        ? {
            currentPassword,
            version: current?.version ?? 0,
            ...(revoke ? {} : { cuentas: data.getAll("cuentas") }),
          }
        : rotate
          ? { currentPassword, apiKey, version: rotate.version }
          : {
              ...Object.fromEntries(data),
              proveedor: "ACTIVO",
              ambiente: "QA",
            };
    setBusy(true);
    setNotice("");
    setError("");
    setKey("");
    form
      .querySelectorAll<HTMLInputElement>("input[type=password]")
      .forEach((i) => (i.value = ""));
    try {
      const result = await request(path, token, payload);
      if (result.apiKey) setKey(result.apiKey);
      setNotice(
        tab === 1
          ? revoke
            ? "Clave revocada."
            : "Clave emitida. Guárdala ahora. Solo se muestra una vez."
          : "Configuración guardada.",
      );
      form.reset();
      setRotate(undefined);
      await refresh();
    } catch (err) {
      fail(err as Error);
    } finally {
      setBusy(false);
    }
  }
  const available = Array.from(
    new Map(
      rows
        ?.filter((r) => status?.disponibles.includes(r.cuentaId))
        .map((r) => [r.cuentaId, r]),
    ).values(),
  );
  return (
    <main className="wrap banking">
      <nav>
        {back && (
          <button disabled={busy} onClick={back}>
            <ArrowLeft size={17} />
            Validador
          </button>
        )}
        <button disabled={busy} onClick={close}>
          Salir
        </button>
      </nav>
      <h1>Administración bancaria</h1>
      <p>Banco Activo · QA · Empresa #{tenant}</p>
      <nav className="bank-tabs">
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={i === tab}
            disabled={busy}
            onClick={() => {
              if (i !== tab) {
                setRows(undefined);
                setKey("");
                setNotice("");
                setRotate(undefined);
                select(i);
              }
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      {notice && <p role="status">{notice}</p>}
      {key && (
        <section className="panel">
          <Value label="Clave del webhook" value={key} />
          <button onClick={() => setKey("")}>Ocultar definitivamente</button>
        </section>
      )}
      {error && (
        <div role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setRotate(undefined);
              void refresh();
            }}
          >
            Actualizar
          </button>
        </div>
      )}
      {!rows && !error && <p>Cargando cuentas…</p>}
      {rows && tab === 2 && <Actions tenant={tenant} rows={rows} />}
      {rows && tab === 0 && (
        <div className="bank-grid">
          <section className="panel">
            <h2>Cuentas receptoras</h2>
            <p>
              Usa el teléfono para pago móvil o el número de cuenta para
              transferencias.
            </p>
            {!rows.length && <p>Aún no hay cuentas registradas.</p>}
            {rows.map((r) => (
              <div className="bank-item" key={r.id}>
                <Landmark size={20} />
                <div>
                  <strong>
                    {r.cuentaReceptor} · #{r.id}
                  </strong>
                  <p>
                    {r.estado === "PREPARADA" ? "Clave guardada" : "Sin clave"}
                  </p>
                </div>
                <button disabled={busy} onClick={() => setRotate(r)}>
                  Cambiar clave
                </button>
              </div>
            ))}
          </section>
          <form className="panel" key={rotate?.id ?? 0} onSubmit={save}>
            <fieldset disabled={busy}>
              <h2>
                {rotate ? "Cambiar clave · #" + rotate.id : "Registrar cuenta"}
              </h2>
              {!rotate && (
                <>
                  <label>
                    Teléfono o cuenta receptora
                    <input
                      name="cuentaReceptor"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{1,20}"
                    />
                  </label>
                  <label>
                    Documento del receptor
                    <input
                      name="identificadorReceptor"
                      required
                      maxLength={20}
                      placeholder="RIF o cédula con letra"
                    />
                  </label>
                  <label>
                    Código de empresa del banco
                    <input name="codigoEmpresa" required maxLength={50} />
                  </label>
                </>
              )}
              <label>
                API Key del validador
                <input
                  type="password"
                  autoComplete="new-password"
                  required
                  name="apiKey"
                  maxLength={4096}
                />
              </label>
              <Password />
              <button className="primary">Guardar configuración</button>
              {rotate && (
                <button type="button" onClick={() => setRotate(undefined)}>
                  Cancelar
                </button>
              )}
            </fieldset>
          </form>
        </div>
      )}
      {tab === 1 && status && (
        <div className="bank-grid">
          <section className="panel">
            <h2>Datos para el banco</h2>
            <Value
              label="URL del webhook"
              value="https://apipay-qa.mascialab.com/api/v1/webhooks/banco-activo"
            />
            <Value label="Cabecera" value={status.cabecera} />
            <p>
              Configura la IP de origen del banco en GitHub con
              configurar-webhook. Entrega la clave al banco por un canal seguro.
            </p>
          </section>
          <form className="panel" onSubmit={save}>
            <fieldset disabled={busy}>
              <h2>
                {active
                  ? "Clave vigente · v" + current.version
                  : "Emitir clave"}
              </h2>
              <p>Selecciona las cuentas que recibirán abonos.</p>
              {available.map((r) => (
                <label key={r.cuentaId}>
                  <input
                    type="checkbox"
                    name="cuentas"
                    value={r.cuentaId}
                    defaultChecked={current?.cuentas.includes(r.cuentaId)}
                  />
                  {r.cuentaReceptor} · #{r.id}
                </label>
              ))}
              {!available.length && <p>Primero registra una cuenta.</p>}
              {(!!available.length || active) && <Password />}
              {!!available.length && (
                <button className="primary">
                  {active ? "Reemplazar clave" : "Generar clave"}
                </button>
              )}
              {active && <button value="revoke">Revocar clave</button>}
            </fieldset>
          </form>
        </div>
      )}
    </main>
  );
}
function Password() {
  return (
    <label>
      Tu contraseña de ApiPay
      <input
        required
        name="currentPassword"
        autoComplete="current-password"
        type="password"
      />
    </label>
  );
}
