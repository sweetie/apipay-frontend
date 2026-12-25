import { useEffect, useRef, useState } from "react";
import { Radio, RefreshCw, Webhook } from "lucide-react";
interface Receipt {
  id: string;
  sucursalId: string | null;
  estado: string;
  recibidoAt: string;
  referencia: string | null;
  direccion: string | null;
  monto: string | null;
  moneda: string | null;
  aplicado: boolean;
  simulado: boolean;
  validacion: string | null;
  conciliado?: boolean;
  duplicado?: boolean;
  revision?: "AMBIGUA" | "MONTO_DISTINTO";
  validacionId?: number | null;
  cajero?: string | null;
  cajeroId?: number | null;
}
const states: Record<string, string> = {
  RECIBIDO: "Recibido",
  PROCESADO: "Procesado",
  EN_REVISION: "En revisión",
  ERROR: "Error",
};
const time = new Intl.DateTimeFormat("es-VE", {
  timeZone: "America/Caracas",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
export function Webhooks({
  token,
  name,
  onLinks,
  branch,
  exit,
}: {
  token: string;
  name: string;
  onLinks: (links: string) => void;
  branch: string;
  exit: (message: string) => void;
}) {
  const [items, setItems] = useState<Receipt[]>([]);
  const [status, setStatus] = useState("Conectando…");
  const [attempt, retry] = useState(0);
  const onExit = useRef(exit);
  onExit.current = exit;
  useEffect(() => {
    let stopped = false,
      delay = 2000;
    let timer: number, watchdog: number;
    const controller = new AbortController();
    function failure(status: number) {
      setItems([]);
      if (status === 401) {
        onExit.current("Sesión vencida. Vuelve a iniciar sesión.");
        return;
      }
      if (status === 403 || status === 404) {
        setStatus("Sin acceso o ruta no disponible");
        return;
      }
      setStatus("Reconectando…");
      timer = window.setTimeout(connect, delay);
      delay = Math.min(30000, delay * 2);
    }
    async function connect() {
      const idle = new AbortController();
      function reset() {
        clearTimeout(watchdog);
        watchdog = window.setTimeout(() => idle.abort(), 25000);
      }
      reset();
      try {
        const res = await fetch(
          "/api/v1/me/sucursales/" + branch + "/webhooks/stream",
          {
            headers: {
              Authorization: "Bearer " + token,
              Accept: "text/event-stream",
            },
            signal: AbortSignal.any([controller.signal, idle.signal]),
            cache: "no-store",
            redirect: "error",
            credentials: "omit",
          },
        );
        if (stopped) return;
        if (!res.ok || !res.body) return failure(res.status);
        const reader = res.body
          .pipeThrough(new TextDecoderStream())
          .getReader();
        let buffer = "";
        while (!stopped) {
          const { done, value } = await reader.read();
          if (stopped) return;
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const result = JSON.parse(line.slice(5));
            if (result.error) return failure(result.error);
            if (!Array.isArray(result.items)) throw Error();
            const receipts: Receipt[] = result.items;
            setItems(receipts);
            onLinks(
              receipts
                .filter((item) => item.conciliado)
                .map((item) => item.id + "-" + item.validacionId)
                .join(","),
            );

            setStatus("En vivo");
            reset();
            delay = 2000;
          }
        }
        if (!stopped) failure(503);
      } catch {
        if (!stopped) failure(503);
      } finally {
        clearTimeout(watchdog);
        idle.abort();
      }
    }
    setStatus("Conectando…");
    void connect();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      clearTimeout(watchdog);
    };
  }, [token, branch, attempt, onLinks]);
  return (
    <aside className="webhooks">
      <div className="row">
        <h2>
          <Webhook />
          Webhooks
        </h2>
        <button
          aria-label="Reconectar webhooks"
          onClick={() => retry((v) => v + 1)}
        >
          <RefreshCw />
        </button>
      </div>
      <small className={status === "En vivo" ? "live" : ""}>
        <Radio size={15} />
        {status}
      </small>
      <div className="receipts" aria-live="polite">
        {status === "En vivo" && !items.length && (
          <p>Esperando el primer aviso de QA.</p>
        )}
        {items.map((item) => (
          <div className="entry" key={item.id}>
            <strong>
              {item.monto
                ? (item.direccion === "DEBITO" ? "− " : "") +
                  (item.moneda === "VES" ? "Bs. " : item.moneda + " ") +
                  item.monto.replace(".", ",")
                : "Aviso #" + item.id}
            </strong>
            <span
              className={
                item.conciliado
                  ? "conciliado"
                  : item.duplicado || item.revision
                    ? "review"
                    : ""
              }
            >
              {item.conciliado
                ? "Conciliado"
                : item.duplicado
                  ? "Duplicado"
                  : item.revision === "MONTO_DISTINTO"
                    ? "Monto distinto"
                    : item.revision === "AMBIGUA"
                      ? "Revisar coincidencias"
                      : item.aplicado
                        ? "Aplicado"
                        : item.validacion === "VALIDADA"
                          ? "Validado"
                          : (states[item.estado] ?? "En revisión")}
            </span>
            <small>
              {item.simulado ? "Prueba pública · " : "Banco Activo QA · "}
              {item.referencia ? "Ref. " + item.referencia + " · " : ""}
              {item.conciliado
                ? ""
                : item.simulado
                  ? "Todas las sedes · "
                  : item.sucursalId === null
                    ? "Sin sucursal · "
                    : ""}
              {time.format(new Date(item.recibidoAt))}
            </small>
            {item.conciliado && (
              <small className="match-info">
                {name} ·{" "}
                {item.cajeroId
                  ? (item.cajero || "Usuario") + " #" + item.cajeroId
                  : "Sin usuario identificado"}{" "}
                · Validación #{item.validacionId}
              </small>
            )}
          </div>
        ))}
      </div>
      <p>Hora de Venezuela. Recibir un aviso no acredita fondos.</p>
    </aside>
  );
}
