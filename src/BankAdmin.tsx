import { useState, useEffect, useCallback, type FormEvent } from "react";
import { ArrowLeft, Copy, Landmark } from "lucide-react";
import { request, Expired } from "./api";
type Profile = {
  version: string;
  anterior: boolean;
  cuenta: null | {
    cuentaId: string;
    telefonoMovil: string;
    cuentaReceptor: string;
    identificadorReceptor: string;
    codigoEmpresa: string;
  };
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
const banks = "configuraciones-bancarias/empresa",
  hook = "credenciales-webhook/banco-activo";
const tabs = ["Datos bancarios", "Webhook", "Débito inmediato"];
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
type Props = {
  email: string;
  token: string;
  tenant: number;
  onDebit: (enabled: boolean) => void;
  back?: () => void;
  close: () => void;
  exit: (message: string) => void;
};
export function BankAdmin({
  email,
  token,
  tenant,
  back,
  close,
  exit,
  onDebit,
}: Props) {
  const [simulation, setSimulation] = useState<{
    activo: boolean;
    preparado: boolean;
  }>();
  const pathDebit = "configuracion/debito";
  async function toggleDebit() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await request(pathDebit, token, {
        activo: !simulation?.activo,
      });
      setSimulation(next);
      onDebit(next.activo);
      setNotice(
        "Cambio guardado. Los demás usuarios deben volver a iniciar sesión para actualizar el menú.",
      );
    } catch (e) {
      if (e instanceof Expired) exit(e.message);
      else
        setError(
          "No se pudo cambiar el estado. Verifica la sede asignada, el cliente técnico, las tablas 0013 y el servicio de QA.",
        );
    } finally {
      setBusy(false);
    }
  }
  const [editingAccount, editAccount] = useState(false);
  const [tab, select] = useState(0),
    [profile, setProfile] = useState<Profile>(),
    [status, setStatus] = useState<Hook>(),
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
  const [reload, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    editAccount(false);
    setProfile(undefined);
    setStatus(undefined);
    setSimulation(undefined);
    if (tab === 2) {
      request(pathDebit, token)
        .then((data) => {
          if (active) setSimulation(data);
        })
        .catch((e) => {
          if (active) fail(e);
        });
      return () => {
        active = false;
      };
    }
    Promise.all([
      request(banks, token),
      tab === 1 ? request(hook, token) : undefined,
    ])
      .then(([data, webhook]) => {
        if (active) {
          setProfile(data);
          setStatus(webhook);
        }
      })
      .catch((e) => {
        if (active) fail(e);
      });
    return () => {
      active = false;
    };
  }, [token, tab, fail, reload]);
  const account = profile?.cuenta;
  const current = status?.actual;
  const active = current && !current.revocadaAt;
  const authorized = account && status?.disponibles.includes(account.cuentaId);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!profile || busy) return;
    const form = e.currentTarget,
      data = new FormData(form);
    const revoke =
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
      "revoke";
    const changes = Object.fromEntries(
      [...data.entries()].filter(
        ([name, value]) => name !== "currentPassword" && value !== "",
      ),
    );
    if (tab === 0 && !Object.keys(changes).length) {
      setError("Indica al menos un cambio.");
      return;
    }
    if (
      tab === 0 &&
      profile.anterior &&
      !confirm(
        "Esto sustituye la selección anterior de pago móvil y transferencia. ¿Continuar?",
      )
    )
      return;
    if (
      tab === 0 &&
      account &&
      changes.cuentaReceptor &&
      !confirm(
        "Pago móvil y transferencia quedarán asociados a la nueva cuenta. ¿Continuar?",
      )
    )
      return;
    if (
      tab === 1 &&
      active &&
      !confirm("La clave actual del webhook dejará de funcionar. ¿Continuar?")
    )
      return;
    const currentPassword = data.get("currentPassword");
    const path = tab === 1 ? hook + (revoke ? "/revocar" : "/emitir") : banks;
    const payload =
      tab === 1
        ? {
            currentPassword,
            version: current?.version ?? 0,
            ...(revoke ? {} : { cuentas: [account?.cuentaId] }),
          }
        : { ...changes, currentPassword, version: profile.version };
    setBusy(true);
    setNotice("");
    setError("");
    setKey("");
    form
      .querySelectorAll<HTMLInputElement>("input[type=password]")
      .forEach((i) => (i.value = ""));
    try {
      const result = await request(path, token, payload);
      form.reset();
      if (tab === 0) {
        editAccount(false);
        setProfile(result);
        setNotice(
          "Datos guardados. Pago móvil y transferencia comparten la clave del validador.",
        );
      } else {
        if (result.apiKey) setKey(result.apiKey);
        setNotice(
          revoke
            ? "Clave revocada."
            : "Guarda la clave del webhook ahora. Solo se muestra una vez.",
        );
        retry((n) => n + 1);
      }
    } catch (err) {
      fail(err as Error);
    } finally {
      setBusy(false);
    }
  }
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
                editAccount(false);
                setProfile(undefined);
                setStatus(undefined);
                setKey("");
                setNotice("");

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
              retry((n) => n + 1);
            }}
          >
            Actualizar
          </button>
        </div>
      )}
      {tab === 2 && (
        <section className="panel">
          <h2>Simulador de débito inmediato</h2>
          <p>
            Solo para pruebas en QA. Genera un OTP en pantalla y registra el
            resultado en el historial. No envía SMS ni mueve dinero.
          </p>
          {simulation ? (
            <>
              <strong>
                {simulation.activo
                  ? "Activo"
                  : simulation.preparado
                    ? "Desactivado"
                    : "Preparación pendiente"}
              </strong>
              {simulation.preparado ? (
                <>
                  <p>
                    Se aplica a toda la empresa. Para activar se comprueba el
                    acceso al historial de una sede. Al desactivar se bloquean
                    también las confirmaciones pendientes.
                  </p>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={toggleDebit}
                  >
                    {simulation.activo
                      ? "Desactivar simulador"
                      : "Activar simulador"}
                  </button>
                </>
              ) : (
                <p>
                  El administrador del servidor debe verificar el SQL 0013 y
                  habilitar el simulador privado en QA.
                </p>
              )}
              <p>Pago móvil y transferencia conservan su configuración.</p>
            </>
          ) : (
            !error && <p>Cargando configuración…</p>
          )}
        </section>
      )}
      {tab !== 2 && !profile && !error && <p>Cargando datos bancarios…</p>}
      {profile && tab === 0 && (
        <form className="panel" onSubmit={save} autoComplete="off">
          <fieldset disabled={busy}>
            <h2>
              <Landmark size={19} /> Banco Activo
            </h2>
            <p>
              Registra los datos afiliados al banco. ApiPay usará la misma clave
              para validar pagos de todas las sucursales.
            </p>
            {profile.anterior && (
              <p role="alert">
                Hay receptores configurados por separado. Al guardar se
                reemplazará su selección por esta cuenta.
              </p>
            )}
            {account && (
              <p>
                Los datos guardados se muestran enmascarados. Completa solo los
                campos que quieras cambiar.
              </p>
            )}
            <div className="bank-pair">
              <label>
                RIF o documento del receptor
                <input
                  name="identificadorReceptor"
                  required={!account}
                  placeholder={
                    account?.identificadorReceptor ?? "Ej. J123456789"
                  }
                  pattern="[VEPJGC][0-9]{1,9}"
                  title="Letra mayúscula seguida de hasta nueve dígitos, sin guiones"
                />
              </label>
              <label>
                Código de empresa del banco
                <input
                  name="codigoEmpresa"
                  required={!account}
                  maxLength={50}
                  placeholder={
                    account?.codigoEmpresa ?? "Asignado por Banco Activo"
                  }
                />
              </label>
            </div>
            <div className="bank-pair">
              <label>
                Teléfono de pago móvil
                <input
                  name="telefonoMovil"
                  required={!account}
                  inputMode="numeric"
                  pattern="0[0-9]{10}"
                  title="11 dígitos, comenzando por 0"
                  placeholder={account?.telefonoMovil ?? "11 dígitos"}
                />
              </label>
              <div className="bank-value">
                {account && (
                  <div>
                    <strong>Cuenta guardada {account.cuentaReceptor}</strong>
                    <button
                      type="button"
                      onClick={() => {
                        editAccount(!editingAccount);
                        setNotice("");
                        setError("");
                      }}
                    >
                      {editingAccount ? "Cancelar cambio" : "Cambiar cuenta"}
                    </button>
                  </div>
                )}
                {(!account || editingAccount) && (
                  <label>
                    {account ? "Nueva cuenta bancaria" : "Cuenta bancaria"}
                    <input
                      name="cuentaReceptor"
                      autoComplete="off"
                      required
                      inputMode="numeric"
                      pattern="[0-9]{20}"
                      title="20 dígitos sin espacios"
                      placeholder="20 dígitos sin espacios"
                    />
                  </label>
                )}
              </div>
            </div>
            <p>
              ApiPay usa la cuenta bancaria para transferencias y para conciliar
              los avisos del webhook de ambos tipos de pago.
            </p>
            <div className="bank-pair">
              <label>
                API Key del validador
                <input
                  name="apiKey"
                  type="password"
                  required={!account}
                  autoComplete="new-password"
                  maxLength={4096}
                  placeholder={
                    account
                      ? "Dejar vacío para mantener la clave"
                      : "Entregada por Banco Activo"
                  }
                />
              </label>
              <Password email={email} />
            </div>
            {account && editingAccount && (
              <p>
                Deja la API Key vacía para conservar la clave de la empresa. Si
                tienes una clave de webhook activa, revócala primero en Webhook.
              </p>
            )}
            <button className="primary">
              {busy ? "Guardando…" : "Guardar configuración"}
            </button>
          </fieldset>
        </form>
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
              <p>
                ApiPay genera esta clave para que el banco envíe avisos. Es
                independiente de la API Key del validador.
              </p>
              {account && (
                <p>
                  Cuenta bancaria <strong>{account.cuentaReceptor}</strong>
                </p>
              )}
              {!authorized && (
                <p>Guarda primero la configuración en Datos bancarios.</p>
              )}
              {(authorized || active) && <Password email={email} />}
              {authorized && (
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
function Password({ email }: { email: string }) {
  return (
    <>
      {" "}
      <input
        hidden
        type="text"
        autoComplete="username"
        value={email}
        readOnly
      />{" "}
      <label>
        Tu contraseña de ApiPay
        <input
          required
          name="currentPassword"
          autoComplete="current-password"
          type="password"
        />
      </label>
    </>
  );
}
