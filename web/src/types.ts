// Tipos de CONTRATO.md más los campos extra que documenta server/README.md.

/** Etiqueta de la demo (casos raros e incidencias). */
export type DemoTag = { label: string; tone: "bad" | "wait" | "info" };

export type Email = {
  id: string; thread_id: string; from: string; to: string; subject: string; body: string;
  received_at: string; processed?: boolean;
  /** false: la dirección no es contacto registrado de ningún cliente. */
  known_sender?: boolean;
  demo_tag?: DemoTag | null;
};

export type TrackingEvent = {
  id: string; shipment_id: string; event_type: string; received_at: string;
  details: Record<string, unknown>; processed?: boolean; available?: boolean;
  demo_tag?: DemoTag | null;
};

export type Inbox = { emails: Email[]; tracking: TrackingEvent[] };

export type SuggestedCosts = {
  cost_total_usd: number;
  suggested_sell_range_usd: [number, number];
  suggested_sell_usd: number;
  estimated_margin_pct: number;
  confidence?: "alta" | "media" | "baja";
  justification: string;
  sources?: string[];
  breakdown_usd?: Record<string, number>;
  valid_until?: string;
};

export type Quote = {
  id: string; client_id: string; source_email_id: string | null; mode: "maritimo" | "aereo";
  origin: string; destination: string; incoterm?: string; equipment?: string; chargeable_kg?: number;
  commodity?: string; status: string; missing_fields?: string[]; reminders_sent?: number;
  suggested_costs?: SuggestedCosts | null;
  approval?: { by: string; decision: "approve" | "reject"; final_sell_usd?: number; comment?: string; at: string } | null;
  created_at: string; flags?: string[]; shipment_id?: string;
};

export type Shipment = {
  id: string; quote_id: string; client_id: string; mode: "maritimo" | "aereo"; booking: string; bl_number: string;
  carrier: string; vessel?: string; voyage?: string; equipment?: string; origin: string; destination: string;
  etd: string; eta: string; promised_delivery_date: string; status: string; ops_executive: string;
};

export type OutboxEmail = {
  id: string; case_id: string; ref_id?: string; to: string; subject: string; body: string;
  kind: "solicitud_info" | "cotizacion" | "aviso_estatus" | "aviso_incidencia" | "interno";
  status: "borrador" | "esperando_aprobacion" | "enviado"; created_at: string;
};

type ApprovalBase = {
  id: string; case_id: string; ref_id: string; role: string; assigned_to?: string;
  status: "pendiente" | "aprobada" | "rechazada"; summary: string; created_at: string;
};
export type Approval = ApprovalBase & (
  | { kind: "costos_cotizacion"; payload: SuggestedCosts | null }
  | { kind: "aviso_cliente_incidencia"; payload: { draft_email: OutboxEmail | null } }
);

export type Escalation = {
  caso_id: string; roles: string[]; que_paso: string; que_reviso: string; por_que_no_actuo: string;
  opciones: string[]; que_necesita: string; vence?: string;
};

export type Metrics = {
  cotizaciones_enviadas: number; minutos_promedio_correo_a_cotizacion: number | null; referencia_hoy: string;
  cotizaciones_sin_captura_manual: number; escalamientos: number; aprobaciones_pendientes: number;
};

export type AppState = {
  quotes: Quote[]; shipments: Shipment[]; approvals: Approval[]; outbox: OutboxEmail[];
  metrics?: Metrics; escalations?: Escalation[]; paused?: boolean; sim_now?: string;
  running?: { case_id: string; since: string } | null; queued?: number;
  /** Todos los casos en curso: los subagentes trabajan en paralelo. */
  running_all?: { case_id: string; since: string; agent?: string }[];
  /** Simulación de llegadas: los correos entran solos y el backend los reparte. */
  arrivals?: { active: boolean; arrived?: number; pending?: number };
};

export type TimelineType =
  | "detectado" | "decidio" | "herramienta" | "hecho_solo" | "espera_aprobacion"
  | "aprobado" | "escalo" | "bloqueado" | "error";

export type TimelineEvent = {
  id: string; ts: string; case_id: string; type: TimelineType; title: string; detail?: string;
  actor?: string; ref_id?: string; data?: { regla?: string; nivel?: string; [k: string]: unknown };
};

/** Bitácora auditable: GET /audit-log (extra del backend). `ts` usa el reloj simulado. */
export type AuditEntry = {
  id: string; ts: string; caso_id: string; etapa: string; leyo: string; decidio: string;
  nivel: string; regla: string; hizo: string; resultado: string; aprobo?: string;
};

export type Health = { ok: boolean; mode: "live" | "replay"; model?: string; provider_label?: string };
