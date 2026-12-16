// Tipos de dominio de DailyPilot. Todo es mock.

export type Modo = "MARITIMO" | "AEREO";
export type Direccion = "IMPORTACION" | "EXPORTACION";
export type Modalidad = "FCL" | "LCL";
export type Nivel = "LEER_Y_ALERTAR" | "RECOMENDAR" | "PREPARAR" | "EJECUTAR";
export type Rol = "PRICING" | "VENTAS" | "OPERACIONES_MARITIMAS" | "OPERACIONES_AEREAS";

export type ServicioAereo = "STD" | "FLASH" | "NFO";
export type TipoEnvioAereo = "CARGA" | "PAQUETERIA";
export interface Bulto { largo_cm: number; ancho_cm: number; alto_cm: number; cantidad: number }
export interface Contenedor { tipo: "20" | "40" | "40HC"; cantidad: number }

export type EstatusCotizacion =
  | "NUEVA" | "FALTAN_DATOS" | "EN_REVISION" | "EN_APROBACION" | "APROBADA"
  | "ENVIADA" | "ACEPTADA" | "ESCALADA" | "RECHAZADA";

export interface Cotizacion {
  id: string;
  escenario?: string;
  cliente_id: string | null;
  contacto: string;
  correo_origen: string;
  correos: string[];
  recibido: string;                // ISO, cuando llegó el primer correo
  creada_real_ms: number;          // reloj real, para la métrica de la demo
  enviada_real_ms?: number;
  modo?: Modo;
  direccion?: Direccion;
  modalidad?: Modalidad;
  origen?: string;
  destino?: string;
  incoterm?: string;
  mercancia?: string;
  peso_kg?: number;
  volumen_cbm?: number;
  bultos?: Bulto[];
  servicio_aereo?: ServicioAereo;   // STD, FLASH, NFO
  tipo_envio_aereo?: TipoEnvioAereo; // CARGA (factor 6000) o PAQUETERIA (factor 5000)
  contenedores?: Contenedor[];
  fecha_estimada?: string;
  ruta_id?: string;
  faltantes: string[];
  banderas: string[];              // POSIBLE_DG, INSTRUCCION_INCRUSTADA, PIDE_DATOS_OTRO_CLIENTE, PROSPECTO_SIN_CREDITO, ...
  costo?: ResultadoCosto;
  estatus: EstatusCotizacion;
  recordatorios: string[];         // ISO de cada recordatorio enviado
  embarque_id?: string;
  responsable: string;             // id de usuario
  pausado?: boolean;
}

export interface ResultadoCosto {
  ruta_id: string;
  unidad: "USD_TOTAL" | "USD_POR_KG";
  peso_cobrable_kg?: number;
  peso_volumetrico_kg?: number;
  rango_peso?: string;
  servicio?: ServicioAereo;
  factor_volumetrico?: number;
  desglose: Record<string, number>;
  costo_total_usd: number;
  costo_comparable: number;        // total (marítimo) o USD/kg (aéreo)
  comparables: { id: string; valor: number }[];
  mediana: number | null;
  desviacion_pct: number | null;
  dentro_de_rango: boolean;
  precio_sugerido_usd: number;
  margen: number;
  vigencia_hasta: string;
}

export interface Embarque {
  id: string;
  cotizacion: string;
  cliente: string;
  ruta_id: string;
  modo: Modo;
  direccion: Direccion;
  origen: string;
  destino: string;
  transportista: string;
  etd?: string;
  eta?: string;
  fecha_entrega_requerida?: string;
  estatus: string;
  ejecutivo_operaciones: string;
  eventos: string[];
  [k: string]: unknown;
}

export interface Aprobacion {
  id: string;
  case_id: string;        // caso del contrato (CASE-EML-002) en el que se creó
  caso_id: string;        // COT-/SHP- al que se refiere
  outbox_id?: string;
  tipo: "ENVIAR_COTIZACION" | "AVISO_CLIENTE_IMPACTO";
  rol: Rol;
  resumen: string;
  borrador?: string;
  estatus: "PENDIENTE" | "APROBADA" | "RECHAZADA";
  creada: string;
  resuelta?: string;
  comentario?: string;
}

// Tipos de la línea de tiempo según CONTRATO.md
export type TimelineType =
  | "detectado" | "decidio" | "herramienta" | "hecho_solo" | "espera_aprobacion"
  | "aprobado" | "escalo" | "bloqueado" | "error";

/** Lo que el código interno pasa a store.paso(). caso_id es el objeto (COT-/SHP-) y se publica como ref_id. */
export interface PasoInterno {
  caso_id: string;
  tipo: TimelineType;
  titulo: string;
  detalle?: string;
  nivel?: Nivel;
  regla?: string;
  actor?: string;
  data?: unknown;
}

export interface TimelineEvent {
  id: string;            // "EV-0001"
  ts: string;
  case_id: string;       // "CASE-EML-001": agrupa todo lo de un correo/evento
  type: TimelineType;
  title: string;
  detail?: string;
  actor?: string;
  ref_id?: string;
  data?: any;
}

export interface OutboxEmail {
  id: string;
  case_id: string;
  ref_id: string;
  to: string; subject: string; body: string;
  kind: "solicitud_info" | "cotizacion" | "aviso_estatus" | "aviso_incidencia" | "interno";
  status: "borrador" | "esperando_aprobacion" | "enviado";
  created_at: string;
}

export interface EntradaBitacora {
  id: string;
  ts: string;
  caso_id: string;
  etapa: "COTIZACION" | "EMBARQUE" | "REVISION_PERIODICA";
  modo?: Modo;
  leyo: string;
  decidio: string;
  nivel: Nivel;
  regla: string;
  hizo: string;
  resultado: string;
  aprobo?: string;
  agente?: string;       // subagente que actuó (AGT-COT, AGT-SEG)
}

export interface Escalamiento {
  caso_id: string;
  roles: Rol[];
  que_paso: string;
  que_reviso: string;
  por_que_no_actuo: string;
  opciones: string[];
  que_necesita: string;
  vence?: string;          // plazo para que la persona responda (aéreo: 12 h para investigar un retraso)
}
