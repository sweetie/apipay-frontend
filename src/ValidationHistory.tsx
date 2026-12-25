import { useEffect, useRef, useState } from "react";
import { History, RefreshCw, ScanLine } from "lucide-react";
import {
  Expired,
  labels,
  validationPage,
  type HistoryPage,
  type Original,
} from "./api";

const time = new Intl.DateTimeFormat("es-VE", {
  timeZone: "America/Caracas",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
export function OriginalPayment({ original }: { original: Original }) {
  const date = new Date(original.creada);
  return (
    <small className="original">
      <strong>Validación original #{original.id}</strong>
      <br />
      {original.sucursal || "Sucursal #" + original.sucursalId} ·{" "}
      {original.cajero ||
        (original.cajeroId
          ? "Cajero #" + original.cajeroId
          : "Sin cajero identificado")}
      <br />
      {Number.isFinite(date.getTime())
        ? time.format(date) + " (Venezuela)"
        : "Fecha no disponible"}
    </small>
  );
}
export function ValidationHistory({
  revision,
  bank,
  branch,
  name,
  token,
  exit,
}: {
  revision: string;
  bank: boolean;
  branch: string;
  name: string;
  token: string;
  exit: (message: string) => void;
}) {
  const [page, setPage] = useState<HistoryPage>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [cursors, setCursors] = useState<number[]>([]);
  const onExit = useRef(exit);
  onExit.current = exit;
  useEffect(() => {
    let active = true;
    setPage(undefined);
    setError("");
    validationPage(branch, token, cursors.at(-1), bank)
      .then((data) => {
        if (active) setPage(data);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof Expired) return onExit.current(e.message);
        setError("No se pudo cargar el historial de QA. Vuelve a intentarlo.");
      });
    return () => {
      active = false;
    };
  }, [branch, token, cursors, refresh, revision, bank]);
  return (
    <aside className="validation-history">
      <div className="row">
        <h2>
          <History />
          Validaciones
        </h2>
        <button
          aria-label="Actualizar historial"
          onClick={() => {
            setCursors([]);
            setRefresh((n) => n + 1);
          }}
        >
          <RefreshCw />
        </button>
      </div>
      <p>
        {name} · {bank ? "Banco Activo QA" : "Historial de simulaciones"}
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : !page ? (
        <p>Cargando historial…</p>
      ) : page.items.length === 0 ? (
        <div className="empty">
          <ScanLine size={32} />
          Aún no hay validaciones
        </div>
      ) : (
        <div className="receipts">
          {page.items.map((item) => (
            <div className="entry" key={item.id}>
              <strong>Bs. {item.monto.replace(".", ",")}</strong>
              <span className={item.eventoId ? "conciliado" : item.estado}>
                {item.eventoId
                  ? "Conciliado"
                  : item.estado === "SIN_RESULTADO"
                    ? "Sin resultado"
                    : labels[item.estado]}
              </span>
              <small>
                {item.tipoPago === "1" ? "Pago móvil" : "Transferencia"} · Ref.{" "}
                {item.referencia}
              </small>
              {item.original && <OriginalPayment original={item.original} />}
              {item.eventoId && (
                <small className="match-info">
                  {name} · Webhook #{item.eventoId}
                </small>
              )}
              <small>
                {time.format(new Date(item.creada))} · #{item.id} ·{" "}
                {item.cajeroId
                  ? (item.cajero || "Usuario") + " #" + item.cajeroId
                  : "Sin usuario identificado"}
              </small>
            </div>
          ))}
        </div>
      )}
      {(cursors.length > 0 || page?.anterior) && (
        <div className="row">
          <button
            disabled={!cursors.length}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            Más recientes
          </button>
          <button
            disabled={!page?.anterior}
            onClick={() => {
              if (page?.anterior) setCursors([...cursors, page.anterior]);
            }}
          >
            Anteriores
          </button>
        </div>
      )}
    </aside>
  );
}
