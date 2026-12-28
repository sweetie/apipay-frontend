import { banks } from "./banks";
import { Debit } from "./Debit";
import { version } from "../package.json";
import { BankAdmin } from "./BankAdmin";
import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  BadgeCheck,
  Mail,
  LockKeyhole,
  Eye,
  EyeOff,
  FlaskConical,
  LogOut,
  Store,
  ShieldCheck,
  Smartphone,
  Landmark,
  ScanLine,
  Sparkles,
  History,
} from "lucide-react";
import { ValidationHistory, OriginalPayment } from "./ValidationHistory";
import { Webhooks } from "./Webhooks";
import { Receipt } from "./Receipt";
import {
  login,
  logout,
  validate,
  amount,
  Expired,
  labels,
  scenarios,
  type Session,
  type Scenario,
  type Status,
  type Outcome,
  type Payment,
} from "./api";
import "./style.css";

function Logo() {
  return (
    <div className="brand">
      <BadgeCheck size={36} strokeWidth={2.4} aria-hidden="true" />
      ApiPay
    </div>
  );
}
const demo = {
  email: "Operador de prueba",
  branches: ["Central", "Norte", "Sur"].map((nombre, i) => ({
    nombre,
    id: String(i + 1),
  })),
};
function App() {
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setError("");
    setBusy(true);
    try {
      setSession(
        await login(
          String(form.get("email")).trim(),
          String(form.get("password")),
        ),
      );
      setShow(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (session)
    return (
      <Workspace
        session={session}
        exit={(message) => {
          setSession(undefined);
          setError(message);
          setShow(false);
        }}
      />
    );
  return (
    <main className="login">
      <section className="hero">
        <Logo />
        <div className="intro">
          <Receipt />
          <h1>Validador de pagos</h1>
          <p>
            Verifica pagos móviles y transferencias
            <br />
            desde cualquiera de tus sucursales.
          </p>
        </div>
      </section>
      <section className="access">
        <form onSubmit={signIn}>
          <span className="tag">
            <FlaskConical size={15} />
            {import.meta.env.MODE === "qa"
              ? `DonWeb · QA · v${version}`
              : "Entorno de pruebas"}
          </span>
          <h2>Iniciar sesión</h2>
          <p>Ingresa con tu cuenta de empresa.</p>
          <label htmlFor="email">Correo electrónico</label>
          <div className="field">
            <Mail />
            <input
              id="email"
              name="email"
              required
              type="email"
              maxLength={150}
              autoComplete="username"
              placeholder="usuario@empresa.com"
            />
          </div>
          <label htmlFor="pass">Contraseña</label>
          <div className="field">
            <LockKeyhole />
            <input
              id="pass"
              required
              name="password"
              maxLength={1024}
              type={show ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Ingresa tu contraseña"
            />
            <button
              type="button"
              aria-label={show ? "Ocultar contraseña" : "Mostrar contraseña"}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? "Conectando…" : "Iniciar sesión"}
            <ArrowRight />
          </button>
          <div className="divider">o</div>
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => setSession(demo)}
          >
            <FlaskConical />
            Explorar demo
          </button>
          <small>
            La demo usa datos ficticios y funciona sin conexión a la API.
          </small>
        </form>
      </section>
    </main>
  );
}

type Entry = Pick<
  Payment,
  "referencia" | "monto" | "tipoPago" | "sucursalId"
> & { status: Status };
function Workspace({
  session,
  exit,
}: {
  session: Session;
  exit: (message: string) => void;
}) {
  const [enabled, setEnabled] = useState(session.debitoSimulado);
  const canDebit = import.meta.env.MODE === "qa" && enabled && session.token;
  const [debit, setDebit] = useState(false);
  const mode = session.validador;
  const bank = !debit && mode?.proveedor === "banco-activo-qa";
  const available = mode?.proveedor !== "disabled" && mode?.tipos.length !== 0;
  const [branch, setBranch] = useState(session.branches[0]?.id);
  const [manage, setManage] = useState(!branch);
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [links, setLinks] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const history = entries.filter((item) => item.sucursalId === branch);
  const canManage =
    import.meta.env.MODE === "qa" &&
    session.admin &&
    session.token &&
    session.tenantId;
  if (manage && canManage)
    return (
      <BankAdmin
        email={session.email}
        token={session.token!}
        tenant={canManage}
        onDebit={(value) => {
          setEnabled(value);
          setDebit(false);
        }}
        back={branch ? () => setManage(false) : undefined}
        close={close}
        exit={exit}
      />
    );
  async function close() {
    setBusy(true);
    try {
      await logout(session.token);
      exit("");
    } catch {
      exit(
        "Saliste de este dispositivo. La API no confirmó el cierre de sesión.",
      );
    }
  }
  return (
    <>
      <header>
        <div className="wrap">
          <Logo />
          <span className={bank ? "tag bank-mode" : "tag"}>
            {bank ? <Landmark size={15} /> : <FlaskConical size={15} />}
            {debit
              ? "Débito · Simulador"
              : !available
                ? "Sin validador"
                : bank
                  ? "Banco Activo · QA"
                  : session.token
                    ? import.meta.env.MODE === "qa"
                      ? "Simulador · QA"
                      : "API local"
                    : "Demo"}
          </span>
          <span className="user">{session.email}</span>
          <button disabled={busy} onClick={close}>
            <LogOut />
            Salir
          </button>
        </div>
      </header>
      <main className="wrap dashboard">
        <div className="heading">
          <div>
            <h1>{debit ? "Débito inmediato" : "Validador de pagos"}</h1>
            {canManage && !debit && (
              <button
                className="bank-link"
                disabled={busy}
                onClick={() => setManage(true)}
              >
                <Landmark size={16} />
                Administración bancaria
              </button>
            )}
            <p>
              {bank
                ? "Certificación de Banco Activo. Usa solo casos autorizados. La consulta no acredita fondos."
                : "Solo datos ficticios. Las simulaciones no acreditan pagos."}
            </p>
          </div>
          <label className="branch">
            <Store />
            Sucursal
            <select
              disabled={busy}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
            >
              {session.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nombre}
                </option>
              ))}
            </select>
          </label>
        </div>
        {canDebit && (
          <nav className="tabs operations" aria-label="Operación">
            <button
              disabled={busy}
              aria-pressed={!debit}
              onClick={() => setDebit(false)}
            >
              <ScanLine />
              Validaciones
            </button>
            <button
              disabled={busy}
              aria-pressed={debit}
              onClick={() => setDebit(true)}
            >
              <FlaskConical />
              Débito inmediato
            </button>
          </nav>
        )}
        {debit && canDebit ? (
          <Debit
            token={canDebit}
            branch={branch}
            key={branch}
            busy={busy}
            setBusy={setBusy}
            exit={exit}
          />
        ) : (
          <div className="columns">
            {available ? (
              <Validator
                onAttempt={() => setAttempts((n) => n + 1)}
                bank={bank}
                tipos={mode?.tipos ?? ["1", "2"]}
                key={branch}
                branch={branch}
                token={session.token}
                busy={busy}
                setBusy={setBusy}
                exit={exit}
                record={(entry) => setEntries((prev) => [entry, ...prev])}
              />
            ) : (
              <aside>
                <h2>Validador no disponible</h2>
                <p>Revisa los tipos de pago habilitados para esta empresa.</p>
              </aside>
            )}
            <div className="activity">
              {session.token && import.meta.env.MODE === "qa" && (
                <Webhooks
                  name={session.branches.find((b) => b.id === branch)!.nombre}
                  onLinks={setLinks}
                  key={branch}
                  branch={branch}
                  token={session.token}
                  exit={exit}
                />
              )}
              {session.token && import.meta.env.MODE === "qa" ? (
                <ValidationHistory
                  bank={bank}
                  revision={links}
                  key={branch + "-" + attempts}
                  branch={branch}
                  name={session.branches.find((b) => b.id === branch)!.nombre}
                  token={session.token}
                  exit={exit}
                />
              ) : (
                <aside>
                  <h2>
                    <History />
                    Actividad reciente
                  </h2>
                  <p>En esta sucursal durante tu sesión</p>
                  {!history.length ? (
                    <div className="empty">
                      <ScanLine size={40} />
                      Aún no hay validaciones
                    </div>
                  ) : (
                    history.map(
                      ({ status, monto, referencia, tipoPago }, i) => (
                        <div className="entry" key={history.length - i}>
                          <strong>Bs. {monto.replace(".", ",")}</strong>
                          <span className={status}>{labels[status]}</span>
                          <small>
                            {tipoPago === "1" ? "Pago móvil" : "Transferencia"}{" "}
                            · Ref. {referencia}
                          </small>
                        </div>
                      ),
                    )
                  )}
                </aside>
              )}
            </div>
          </div>
        )}
      </main>
    </>
  );
}
function Validator({
  onAttempt,
  bank,
  tipos,
  branch,
  token,
  busy,
  setBusy,
  exit,
  record,
}: {
  onAttempt: () => void;
  bank: boolean;
  tipos: ("1" | "2")[];
  branch: string;
  token?: string;
  busy: boolean;
  setBusy: (v: boolean) => void;
  exit: (message: string) => void;
  record: (entry: Entry) => void;
}) {
  const [mobile, setMobile] = useState(tipos.includes("1"));
  const [result, setResult] = useState<Outcome>();
  const [error, setError] = useState("");
  const [sample, setSample] = useState(0);
  const clear = () => {
    setResult(undefined);
    setError("");
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clear();
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name));
    try {
      const payment: Payment = {
        tipoPago: mobile ? "1" : "2",
        sucursalId: branch,
        ...(bank ? {} : { escenario: get("scenario") as Scenario }),
        identificadorEmisor: get("prefix") + get("document"),
        bancoEmisor: get("bank"),
        cuentaEmisor: get("account"),
        fechaTransaccion: get("date"),
        monto: amount(get("amount")),
        referencia: get("ref"),
      };
      setBusy(true);
      const outcome = await validate(payment, token, bank).finally(onAttempt);
      setResult(outcome);
      record({
        status: outcome.estado,
        monto: payment.monto,
        referencia: payment.referencia,
        tipoPago: payment.tipoPago,
        sucursalId: branch,
      });
    } catch (err) {
      if (err instanceof Expired) exit(err.message);
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="panel"
      onSubmit={submit}
      autoComplete="off"
      onChange={clear}
    >
      <fieldset disabled={busy}>
        <div className="row">
          <h2>Datos del pago</h2>
          {!bank && (
            <button
              type="button"
              onClick={() => {
                clear();
                setSample(sample + 1);
              }}
            >
              <Sparkles />
              Cargar ejemplo
            </button>
          )}
        </div>
        <div className="tabs">
          {[true, false].map((m) => (
            <button
              key={String(m)}
              disabled={!tipos.includes(m ? "1" : "2")}
              type="button"
              aria-pressed={mobile === m}
              onClick={() => {
                if (m !== mobile) {
                  clear();
                  setSample(0);
                  setMobile(m);
                }
              }}
            >
              {m ? <Smartphone /> : <Landmark />}
              {m ? "Pago móvil" : "Transferencia"}
            </button>
          ))}
        </div>
        <div className="grid" key={String(mobile) + sample}>
          <label>
            Banco emisor
            <select
              required
              name="bank"
              defaultValue={sample ? (mobile ? "0102" : "0108") : ""}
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
            {mobile ? "Teléfono del emisor" : "Cuenta de origen"}
            <input
              required
              name="account"
              inputMode="numeric"
              pattern={mobile ? "0[0-9]{10}" : "[0-9]{1,20}"}
              maxLength={mobile ? 11 : 20}
              placeholder={mobile ? "04XXXXXXXXX" : "Hasta 20 dígitos"}
              defaultValue={
                sample ? (mobile ? "00000000001" : "00000000000000000001") : ""
              }
            />
          </label>
          <div>
            <label htmlFor="document">Identificación del emisor</label>
            <div className="doc">
              <select
                aria-label="Tipo de documento"
                name="prefix"
                defaultValue={sample && !mobile ? "P" : "V"}
              >
                {[..."VEPJGC"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <input
                id="document"
                required
                name="document"
                inputMode="numeric"
                pattern="[0-9]{1,9}"
                maxLength={9}
                placeholder="Documento"
                defaultValue={sample ? "1" : ""}
              />
            </div>
          </div>
          <label>
            Monto (Bs.)
            <input
              required
              inputMode="decimal"
              name="amount"
              placeholder="0,00"
              defaultValue={sample ? (mobile ? "50,50" : "100,00") : ""}
            />
          </label>
          <label>
            Fecha del pago
            <input
              required
              type="date"
              name="date"
              min="1000-01-01"
              max="9999-12-31"
              defaultValue={sample ? "2026-07-27" : ""}
            />
          </label>
          <label>
            Referencia
            <input
              required
              name="ref"
              minLength={6}
              maxLength={30}
              pattern="[A-Za-z0-9\-]{6,30}"
              title="De 6 a 30 letras, números o guiones"
              placeholder="Mínimo 6 caracteres"
              defaultValue={
                sample ? (mobile ? "123456" : "TRANSFERENCIA-001") : ""
              }
            />
          </label>
        </div>
        {!bank && (
          <label>
            Escenario de prueba
            <select name="scenario" defaultValue="00">
              {(["00", "01", "02", "503"] as const).map((k) => (
                <option key={k} value={k}>
                  {k} · {labels[scenarios[k]]}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="primary">
          {busy ? (
            "Procesando…"
          ) : (
            <>
              <ShieldCheck />
              {bank ? "Consultar Banco Activo QA" : "Validar pago"}
            </>
          )}
        </button>
        {error && <p role="alert">{error}</p>}
        {result && (
          <div role="status" className={result.estado}>
            {bank ? "Banco Activo QA" : "Simulación"} · {labels[result.estado]}
            {result.original && <OriginalPayment original={result.original} />}
          </div>
        )}
      </fieldset>
    </form>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
