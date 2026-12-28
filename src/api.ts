export type Branch = { id: string; nombre: string };
export type Mode = {
  proveedor: "simulator" | "banco-activo-qa" | "disabled";
  tipos: ("1" | "2")[];
};
export type Session = {
  debitoSimulado?: boolean;
  admin?: boolean;
  tenantId?: number;
  validador?: Mode;
  email: string;
  branches: Branch[];
  token?: string;
};
export const scenarios = {
  "00": "VALIDADO",
  "01": "PREVIAMENTE_VALIDADO",
  "02": "NO_ENCONTRADO",
  "503": "NO_DISPONIBLE",
} as const;
export const labels = {
  VALIDADO: "Validado",
  PENDIENTE: "Consulta pendiente",
  EN_REVISION: "En revisión",
  REGISTRO_INCIERTO: "Registro incierto · No repetir",
  DATOS_INVALIDOS: "Datos rechazados",
  CONFIGURACION: "Revisar configuración bancaria",
  CONFIGURACION_LOCAL: "Revisar credencial local",
  ERROR_BANCO: "Error del banco",
  NO_AUTORIZADO: "Credencial bancaria no autorizada",
  LIMITE: "Límite de consultas",
  SIN_RESPUESTA: "Sin respuesta · No repetir",
  INCONSISTENTE: "Respuesta inesperada · Revisar",
  PREVIAMENTE_VALIDADO: "Ya validado",
  NO_ENCONTRADO: "No encontrado",
  NO_DISPONIBLE: "Servicio no disponible",
};
export type Scenario = keyof typeof scenarios;
export type Status = keyof typeof labels;
export type Payment = {
  sucursalId: string;
  tipoPago: "1" | "2";
  bancoEmisor: string;
  cuentaEmisor: string;
  identificadorEmisor: string;
  monto: string;
  fechaTransaccion: string;
  referencia: string;
  escenario?: Scenario;
};
export function amount(raw: string) {
  const value = raw.replace(",", ".");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value) || Number(value) < 0.02)
    throw Error("Ingresa al menos Bs. 0,02 y hasta dos decimales.");
  const [whole, part = ""] = value.split(".");
  return whole + "." + part.padEnd(2, "0");
}
export class Expired extends Error {}
export async function request(path: string, token?: string, data?: object) {
  const res = await fetch("/api/v1/" + path, {
    method: data ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(40000),
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: JSON.stringify(data),
  }).catch(() => {
    throw Error(
      path.startsWith("debitos-inmediatos/")
        ? "Sin conexión. Revisa el historial de débitos antes de repetir."
        : path === "pagos/validar"
          ? "Sin confirmación. Consulta el historial antes de repetir el pago."
          : "No se pudo conectar con la API.",
    );
  });
  if (res.status === 401 && token)
    throw new Expired("Sesión vencida. Vuelve a iniciar sesión.");
  if (!res.ok && path.startsWith("debitos-inmediatos/")) {
    const messages: Record<number, string> = {
      400: "Revisa los datos del pagador y el código de prueba.",
      403: "No tienes permiso para simular débitos en esta sucursal.",
      404: "El simulador de débito o la operación no están disponibles.",
      409: "Cambió la cuenta o la solicitud. Revisa el historial antes de continuar.",
      503: "El simulador no está disponible. Revisa la configuración de QA.",
    };
    throw Error(
      messages[res.status] ??
        "No se pudo confirmar la respuesta. Actualiza el historial antes de repetir.",
    );
  }
  if (!res.ok)
    throw Error(
      (
        {
          400: path.endsWith("/empresa")
            ? "Revisa el teléfono, la cuenta, el documento y la clave del banco."
            : "Revisa los datos ingresados.",
          401: "Correo o contraseña incorrectos.",
          403: "No tienes permiso para esta operación.",
          404: path.endsWith("/empresa")
            ? "La versión de QA aún no ofrece la configuración unificada."
            : "Revisa la sucursal y la configuración del validador.",
          409:
            path === "pagos/validar"
              ? "Existe una consulta anterior. Revisa el historial antes de continuar."
              : path.endsWith("/empresa")
                ? "Actualiza los datos. Si cambias de cuenta, revisa el titular y revoca primero la clave del webhook anterior."
                : "Conflicto de configuración. Actualiza la lista y revisa los datos.",
          412: "Cambió el proveedor o los tipos de pago disponibles. Cierra la sesión y vuelve a entrar.",
          429: "Demasiados intentos. Espera un momento.",
          502: "No se pudo confirmar la respuesta de QA.",
          503: "Servicio no disponible. Revisa la configuración de QA.",
        } as Record<number, string>
      )[res.status] ?? "API no disponible. Verifica el servidor.",
    );
  if (res.status !== 204)
    return res.json().catch(() => {
      throw Error("Respuesta de API inválida.");
    });
}
export async function logout(token?: string) {
  if (token) await request("auth/logout", token, {});
}
export async function login(email: string, password: string): Promise<Session> {
  const login = await request("auth/login", undefined, { email, password });
  const token = login?.accessToken;
  if (typeof token !== "string" || !token) throw Error("Sesión inválida.");
  try {
    const branches = await request("me/sucursales", token);
    if (
      !Array.isArray(branches) ||
      (!branches.length && !login.admin) ||
      !branches.every(
        (b) =>
          b?.activo === true &&
          typeof b.id === "string" &&
          typeof b.nombre === "string",
      )
    )
      throw Error("No se encontraron sucursales activas asignadas.");
    return {
      ...(login.debitoSimulado === true && { debitoSimulado: true }),
      admin: login.admin === true,
      tenantId: login.tenantId,
      email,
      token,
      branches,
      validador: login.validador,
    };
  } catch (error) {
    await logout(token).catch(() => {});
    throw error;
  }
}
export type Original = {
  id: number;
  sucursalId: string;
  sucursal: string | null;
  cajeroId: number | null;
  cajero: string | null;
  creada: string;
};
export type Outcome = { estado: Status; original?: Original };
export async function validate(
  payment: Payment,
  token?: string,
  bank = false,
): Promise<Outcome> {
  if (!token) return { estado: scenarios[payment.escenario ?? "00"] };
  const result = await request("pagos/validar", token, payment);
  if (
    result?.simulado !== !bank ||
    (bank && result.proveedor !== "banco-activo-qa") ||
    result.aplicado !== false ||
    !Object.hasOwn(labels, result.estado) ||
    (!bank && !Object.values(scenarios).includes(result.estado))
  )
    throw Error("No se pudo confirmar el resultado de la validación.");
  return { estado: result.estado, original: result.original };
}

export interface HistoryPage {
  anterior: number | null;
  items: {
    id: number;
    sucursalId: string;
    monto: string;
    referencia: string;
    tipoPago: "1" | "2";
    creada: string;
    cajeroId: number | null;
    cajero?: string | null;
    eventoId?: string | null;
    original?: Original;
    estado: Status | "SIN_RESULTADO";
    simulado: boolean;
    aplicado: false;
  }[];
}
export async function validationPage(
  branch: string,
  token: string,
  cursor?: number,
  bank = false,
): Promise<HistoryPage> {
  const result: HistoryPage = await request(
    "me/sucursales/" +
      branch +
      "/validaciones" +
      (cursor ? "/anteriores/" + cursor : ""),
    token,
  );
  if (
    !Array.isArray(result?.items) ||
    !result.items.every(
      (row) =>
        row.sucursalId === branch &&
        row.simulado === !bank &&
        row.aplicado === false &&
        typeof row.monto === "string" &&
        Number.isFinite(Date.parse(row.creada)) &&
        (row.estado === "SIN_RESULTADO" || Object.hasOwn(labels, row.estado)),
    ) ||
    !(result.anterior === null || Number.isSafeInteger(result.anterior))
  )
    throw Error("Historial inválido");
  return result;
}
