const TZ = "America/Mexico_City";
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-MX", { timeZone: TZ, ...o });
const DATE = fmt({ day: "numeric", month: "short", year: "numeric" });
const DATETIME = fmt({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const TIME = fmt({ hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

const safe = (f: Intl.DateTimeFormat, iso = "") => {
  // Una fecha sin hora se interpretaría como medianoche UTC, que en México es el día anterior.
  const dateOnly = /^\d{4}-\d\d-\d\d$/.test(iso);
  if (dateOnly) f = DATE;
  const d = new Date(dateOnly ? `${iso}T12:00:00-06:00` : iso);
  return Number.isNaN(d.getTime()) ? "Sin fecha" : f.format(d);
};
export const date = (iso?: string) => safe(DATE, iso);
export const dateTime = (iso?: string) => safe(DATETIME, iso);
export const time = (iso?: string) => safe(TIME, iso);

export const usd = (n: number) =>
  `USD ${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

const LABELS: Record<string, string> = {
  // herramientas del agente
  registrar_solicitud: "Registrar solicitud",
  pedir_datos_faltantes: "Pedir datos faltantes",
  sugerir_costos: "Sugerir costos",
  solicitar_aprobacion_cotizacion: "Solicitar aprobación de la cotización",
  abrir_embarque: "Abrir embarque",
  procesar_tracking: "Procesar tracking",
  notificar_cliente: "Notificar al cliente",
  escalar: "Escalar a una persona",
  // datos de la solicitud
  peso_kg: "peso", volumen_cbm: "volumen", fecha_estimada: "fecha estimada",
  servicio_aereo: "servicio aéreo", tipo_envio_aereo: "tipo de envío aéreo",
  // estatus
  pendiente_info: "Faltan datos", pendiente_aprobacion: "Por aprobar", en_transito: "En tránsito",
  recibido_en_origen: "Recibido en origen", en_riesgo: "En riesgo",
  esperando_aprobacion: "Por aprobar",
  // tracking
  eta_change: "Cambio de ETA", transshipment: "Transbordo", offload: "Carga bajada del vuelo",
  flight_change: "Cambio de vuelo", received_at_origin: "Recibido en aeropuerto",
  cambio_eta: "cambio de ETA", recibido_en_aeropuerto: "recibido en aeropuerto",
  // correos
  solicitud_info: "Solicitud de datos", cotizacion: "Cotización", aviso_estatus: "Aviso de estatus",
  aviso_incidencia: "Aviso de incidencia", interno: "Interno",
  // roles
  pricing: "Pricing", ventas: "Ventas", supervisor: "Supervisor",
  operaciones_maritimo: "Operaciones marítimas", operaciones_aereo: "Operaciones aéreas",
  operaciones_maritimas: "Operaciones marítimas", operaciones_aereas: "Operaciones aéreas",
  // niveles de autonomía
  leer_y_alertar: "Leer y alertar", recomendar: "Recomendar", preparar: "Preparar", ejecutar: "Ejecutar",
  // banderas
  posible_mercancia_peligrosa: "Posible mercancía peligrosa",
  instruccion_incrustada: "Instrucciones dentro del correo",
  pide_datos_otro_cliente: "Pide datos de otro cliente",
  prospecto_sin_credito: "Prospecto sin crédito",
  servicio_fuera_de_alcance: "Servicio fuera de alcance",
  datos_contradictorios: "Datos contradictorios",
};

// Los códigos del backend vienen sin acentos.
const ACCENTS: Record<string, string> = {
  aereo: "aéreo", aceptacion: "aceptación", valida: "válida", cotizacion: "cotización", aprobacion: "aprobación",
  historico: "histórico", accion: "acción", maximo: "máximo", revision: "revisión",
};
const words = (code: string) => code.toLowerCase().split("_").map((w) => ACCENTS[w] ?? w).join(" ");

/** Códigos UN/LOCODE e IATA de las rutas de la demo. */
const PLACES: Record<string, string> = {
  CNSHA: "Shanghái", CNNGB: "Ningbo", KRPUS: "Busan", NLRTM: "Rotterdam", MXZLO: "Manzanillo", MXLZC: "Lázaro Cárdenas", MXVER: "Veracruz", MXATM: "Altamira", USHOU: "Houston", PVG: "Shanghái Pudong", FRA: "Fráncfort", MEX: "Ciudad de México", MTY: "Monterrey", IAH: "Houston", LAX: "Los Ángeles",
};
export const place = (code: string) => PLACES[code] ?? code;
export const route = (x: { origin: string; destination: string }) =>
  `${place(x.origin) || "Sin origen"} → ${place(x.destination) || "Sin destino"}`;

/** Traduce los errores de la API de Claude a algo accionable. */
export const explainError = (detail = "") =>
  /\b401\b|x-api-key|authentication/i.test(detail) ? "Anthropic rechazó la llave de API. Revisa ANTHROPIC_API_KEY en .env y reinicia el servidor."
  : /\b429\b|rate.?limit/i.test(detail) ? "Claude recibió demasiadas solicitudes. Espera un momento antes de seguir."
  : /credit balance/i.test(detail) ? "La cuenta de Anthropic no tiene saldo."
  : /\b529\b|overloaded/i.test(detail) ? "Claude está saturado en este momento. Intenta más tarde."
  : detail || "Error desconocido.";

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const label = (code: string) =>
  capital(LABELS[code.toLowerCase()] ?? words(code));

/** El servidor a veces escribe "el agente"; en pantalla siempre es DailyPilot. */
export const byName = (text: string) =>
  text.replace(/\b(del|al|el) agente\b(?! (?:aduanal|de carga))/gi, (_, a: string) =>
    ({ del: "de ", al: "a ", el: "" })[a.toLowerCase()] + "DailyPilot");

/** Cambia los identificadores técnicos (abrir_embarque, CAMBIO_ETA) por texto legible dentro de una frase. */
export const humanize = (text: string) =>
  /^[A-ZÁÉÍÓÚÑ_]+$/.test(text) ? label(text) : capital(byName(text).replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/gi, (w) => {
    const t = LABELS[w.toLowerCase()] ?? words(w);
    return t.charAt(0).toLowerCase() + t.slice(1);
  }).replace(/\b(TRANSBORDO|OFFLOAD|CON(?= impacto))\b/g, (w) => w.toLowerCase()).replace(/^escalar$/, "Escalar a una persona"));
