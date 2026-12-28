import { useState, useEffect, useRef, type FormEvent } from "react";
import {
  BadgeCheck,
  CircleAlert,
  Clock3,
  History,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { request, Expired } from "./api";
import { banks } from "./banks";

const labels = {
  ESPERANDO_OTP: "Esperando OTP",
  APROBADO: "Aprobado",
  RECHAZADO: "Rechazado",
  EXPIRADO: "Vencido",
  EN_REVISION: "En revisión",
};
type State = keyof typeof labels;
type Order = {
  codigo?: string;
  id: string;
  operacionId: string;
  sucursalId: string;
  estado: State;
  monto: string;
  creada: string;
  referencia: string | null;
  intentosRestantes: number;
  otpVenceAt: string;
};
type Entry = Order & {
  eventos: {
    etapa: string;
    estado: State;
    createdAt: string;
    invalido: boolean;
  }[];
};
type Page = { items: Entry[]; anterior: string | null };
type Props = {
  token: string;
  branch: string;
  busy: boolean;
  setBusy: (v: boolean) => void;
  exit: (msg: string) => void;
};
const base = "debitos-inmediatos/";
const money = (v: string) => "Bs. " + v.replace(".", ",");
const date = (v: string) =>
  new Date(v).toLocaleString("es-VE", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Caracas",
  });
function amount(raw: string) {
  const match = /^(0|[1-9]\d{0,11})(?:[.,](\d{1,2}))?$/.exec(raw.trim());
  if (!match) throw Error("Usa un monto positivo con hasta dos decimales.");
  const value = match[1] + "." + (match[2] ?? "").padEnd(2, "0");
  if (value === "0.00") throw Error("El monto debe ser mayor que cero.");
  return value;
}
function check(
  value: Order & { simulado?: boolean; aplicado?: boolean },
  branch: string,
) {
  if (
    value?.simulado !== true ||
    value.aplicado !== false ||
    value.sucursalId !== branch ||
    !Object.hasOwn(labels, value.estado)
  )
    throw Error("Respuesta de simulación inválida. Revisa el historial.");
}

function Payer({ sample }: { sample: boolean }) {
  return (
    <div className="grid">
      <label>
        Banco del pagador
        <select
          name="bancoPagador"
          required
          defaultValue={sample ? "0102" : ""}
        >
          <option value="">Selecciona el banco</option>
          {banks.map((b) => (
            <option key={b} value={b.slice(0, 4)}>
              {b}
            </option>
          ))}
        </select>
      </label>
      <label>
        Teléfono del pagador
        <input
          required
          name="cuentaPagador"
          inputMode="numeric"
          type="tel"
          maxLength={11}
          pattern="04[0-9]{8,9}"
          title="Ingresa 10 u 11 dígitos que comiencen por 04, sin espacios"
          placeholder="04XXXXXXXXX"
          defaultValue={sample ? "04000000000" : ""}
        />
      </label>
      <label>
        Nombre del pagador
        <input
          required
          name="nombrePagador"
          maxLength={100}
          pattern=".*\S.*"
          placeholder="Nombre y apellido"
          defaultValue={sample ? "Persona ficticia" : ""}
        />
      </label>
      <div>
        <label htmlFor="debit-document">Identificación del pagador</label>
        <div className="doc">
          <select aria-label="Tipo de documento" name="prefix">
            {[..."VEPJGC"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input
            required
            id="debit-document"
            name="document"
            inputMode="numeric"
            maxLength={9}
            pattern="[0-9]{1,9}"
            placeholder="Documento"
            defaultValue={sample ? "1" : ""}
          />
        </div>
      </div>
      <label>
        Monto (Bs.)
        <input
          name="monto"
          required
          inputMode="decimal"
          placeholder="0,00"
          defaultValue={sample ? "12,30" : ""}
        />
      </label>
      <label>
        Descripción
        <input
          name="descripcion"
          required
          maxLength={128}
          pattern=".*\S.*"
          placeholder="Motivo del débito"
          defaultValue={sample ? "Prueba de débito" : ""}
        />
      </label>
      <label className="di-wide">
        Escenario de prueba
        <select name="escenario">
          {(["APROBADO", "RECHAZADO", "EN_REVISION"] as const).map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function DebitHistory({
  branch,
  token,
  exit,
  busy,
  open,
  current,
}: { current?: string; open: (row: Order) => void } & Omit<Props, "setBusy">) {
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const exitRef = useRef(exit);
  exitRef.current = exit;
  useEffect(() => {
    let active = true;
    const cursor = cursors.at(-1);
    setPage(undefined);
    setError("");
    request(
      base +
        "sucursales/" +
        branch +
        "/historial" +
        (cursor ? "/anteriores/" + cursor : ""),
      token,
    )
      .then((data: Page) => {
        if (!active) return;
        data.items.forEach((item) => check(item, branch));
        setPage(data);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof Expired) exitRef.current(e.message);
        else setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [cursors, branch, token]);
  return (
    <aside className="di-history">
      <div className="row">
        <h2>
          <History />
          Mis débitos
        </h2>
        <button
          aria-label="Actualizar débitos"
          disabled={busy}
          onClick={() => setCursors([])}
        >
          <RefreshCw />
        </button>
      </div>
      <p>Simulaciones de esta sucursal · Hora de Venezuela</p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <p>Cargando historial…</p>
      ) : !page.items.length ? (
        <div className="empty">
          <History size={32} />
          Aún no hay débitos
        </div>
      ) : (
        page.items.map((row) => (
          <details key={row.id}>
            <summary>
              <strong>{money(row.monto)}</strong>
              <span className={"di-state " + row.estado}>
                {labels[row.estado]}
              </span>
              <small>
                #{row.id} · {date(row.creada)}
              </small>
            </summary>
            <small>Orden {row.operacionId}</small>
            {row.referencia && <small>Ref. {row.referencia}</small>}
            <ol>
              {row.eventos.map((e, i) => (
                <li key={i}>
                  {e.invalido
                    ? "Código incorrecto"
                    : e.estado === "ESPERANDO_OTP"
                      ? "OTP solicitado"
                      : labels[e.estado]}{" "}
                  · {date(e.createdAt)}
                </li>
              ))}
            </ol>
            {row.estado === "ESPERANDO_OTP" && !current && (
              <button disabled={busy} onClick={() => open(row)}>
                Continuar con mi OTP
              </button>
            )}
          </details>
        ))
      )}
      {page && (page.anterior || cursors.length > 0) && (
        <div className="row di-pages">
          <button
            disabled={!cursors.length}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Más recientes
          </button>
          <button
            disabled={!page.anterior}
            onClick={() => setCursors([...cursors, page.anterior!])}
          >
            Anteriores
          </button>
        </div>
      )}
    </aside>
  );
}

export function Debit({ branch, token, busy, setBusy, exit }: Props) {
  const [sample, setSample] = useState(0);
  const [id, setId] = useState(() => crypto.randomUUID());
  const [order, setOrder] = useState<Order>();
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const lock = useRef(false);
  const pending = order?.estado === "ESPERANDO_OTP";
  const seconds = order
    ? Math.max(0, Math.ceil((Date.parse(order.otpVenceAt) - now) / 1000))
    : 0;
  const expired = pending && seconds === 0;
  useEffect(() => {
    if (!pending) return;
    if (expired) {
      setHint("");
      setRevision((n) => n + 1);
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending, expired]);
  function reset() {
    setHint("");
    setError("");
    setOrder(undefined);
    setSample(0);
    setId(crypto.randomUUID());
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || busy || expired) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const read = (k: string) => String(data.get(k)).trim();
    const operacionId = order?.operacionId ?? id;
    setError("");
    lock.current = true;
    try {
      const payload = order
        ? { otp: read("otp") }
        : {
            bancoPagador: read("bancoPagador"),
            cuentaPagador: read("cuentaPagador"),
            identificadorPagador: read("prefix") + read("document"),
            nombrePagador: read("nombrePagador"),
            monto: amount(read("monto")),
            descripcion: read("descripcion"),
            escenario: read("escenario"),
          };
      if (order) form.reset();
      setBusy(true);
      const result = await request(
        base + (order ? "confirmar" : "otp"),
        token,
        { operacionId, sucursalId: branch, ...payload },
      );
      check(result, branch);
      if (
        result.operacionId !== operacionId ||
        result.monto !== (order?.monto ?? payload.monto)
      )
        throw Error("La respuesta no coincide con la orden.");
      const { otpSimulado, codigo, ...saved } = result;
      setOrder({ ...saved, codigo });
      setNow(Date.now());
      setHint(result.estado === "ESPERANDO_OTP" ? (otpSimulado ?? hint) : "");
      if (codigo === "OTP_INVALIDO" && result.estado === "ESPERANDO_OTP")
        setError("Código incorrecto. Revisa los seis dígitos.");
    } catch (err) {
      if (err instanceof Expired) exit(err.message);
      else setError((err as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
      setRevision((n) => n + 1);
    }
  }
  const state = expired ? "EXPIRADO" : order?.estado;
  return (
    <div className="columns di">
      <section className="panel">
        {!order ? (
          <form autoComplete="off" onSubmit={submit}>
            <fieldset disabled={busy}>
              <div className="row">
                <h2>Datos del pagador</h2>
                <button
                  type="button"
                  onClick={() => {
                    setSample(sample + 1);
                    setError("");
                  }}
                >
                  <Sparkles />
                  Cargar ejemplo
                </button>
              </div>
              <p className="di-note">
                Paso 1 de 2 · Solicita un código de prueba.
              </p>
              <Payer key={sample} sample={sample > 0} />
              <button className="primary">
                <KeyRound />
                {busy ? "Solicitando…" : "Solicitar OTP"}
              </button>
            </fieldset>
          </form>
        ) : (
          <>
            <div className="row">
              <h2>
                {state === "ESPERANDO_OTP"
                  ? "Confirmar débito"
                  : "Resultado de la simulación"}
              </h2>
              <small>#{order.id}</small>
            </div>
            <p className="di-money">{money(order.monto)}</p>
            {state === "ESPERANDO_OTP" ? (
              <form onSubmit={submit} autoComplete="off">
                <fieldset disabled={busy}>
                  <p>Paso 2 de 2 · El simulador no envía SMS.</p>
                  <div className="di-code">
                    {hint ? (
                      <>
                        <span>OTP de prueba</span>
                        <strong>{hint}</strong>
                      </>
                    ) : (
                      <span>
                        Usa el código que recibiste al crear la orden.
                      </span>
                    )}
                    <span>
                      <Clock3 size={16} /> {Math.floor(seconds / 60)}:
                      {String(seconds % 60).padStart(2, "0")}
                    </span>
                  </div>
                  <label>
                    Código OTP
                    <input
                      name="otp"
                      pattern="[0-9]{6}"
                      placeholder="6 dígitos"
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="off"
                      required
                      autoFocus
                    />
                  </label>
                  <small>
                    Intentos restantes: {order.intentosRestantes}. Al salir se
                    oculta el código.
                  </small>
                  <button className="primary">
                    <ShieldCheck />
                    {busy ? "Confirmando…" : "Confirmar débito"}
                  </button>
                </fieldset>
              </form>
            ) : (
              <>
                <div className={"di-result " + state} role="status">
                  {state === "APROBADO" ? <BadgeCheck /> : <CircleAlert />}
                  Simulación · {labels[state!]}
                </div>
                <p>
                  {state === "EXPIRADO"
                    ? "El OTP venció. Solicita otro para una nueva prueba."
                    : state === "EN_REVISION"
                      ? "La orden está en revisión. Consulta su historial antes de repetir."
                      : state === "RECHAZADO" &&
                          order.intentosRestantes === 0 &&
                          order.codigo === "OTP_INVALIDO"
                        ? "Se agotaron los intentos."
                        : "No se movieron fondos."}
                </p>
                {order.referencia && <small>Ref. {order.referencia}</small>}
              </>
            )}
            <button className="secondary" disabled={busy} onClick={reset}>
              {state === "ESPERANDO_OTP"
                ? "Volver al formulario"
                : "Nuevo débito"}
            </button>
          </>
        )}
        {error && !expired && <p role="alert">{error}</p>}
      </section>
      <DebitHistory
        key={revision}
        {...{ branch, token, exit, busy }}
        current={order?.operacionId}
        open={(row) => {
          setError("");
          setNow(Date.now());
          setOrder(row);
        }}
      />
    </div>
  );
}
