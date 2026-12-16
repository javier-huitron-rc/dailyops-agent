# Contrato front ↔ agente · DailyPilot

Front y agente se hablan SOLO por esta API. Si alguien necesita cambiar algo de aquí, avisa al otro antes.

- API base: `http://localhost:3001/api` (Vite hace proxy de `/api` → `:3001`)
- Todo en JSON. Fechas en ISO 8601 con zona (`2026-12-16T10:00:00-06:00`). Montos en USD.
- Los datos mock viven en `data/` (clientes `CLI-xxx`, usuarios `U-xxx`, correos `EML-001..009`, cotizaciones `COT-2026-xxxx`, embarques `SHP-001..005`, eventos de tracking `TRK-001..007`).
- Los campos `scenario` y `expected` de los mock son solo para validar la demo: **nunca se le pasan al modelo**.

---

## 1. Endpoints

| Método | Ruta | Qué hace | Respuesta |
|---|---|---|---|
| GET | `/health` | Vivo | `{ ok: true, mode: "live" \| "replay" }` |
| GET | `/inbox` | Correos y eventos de tracking por procesar | `{ emails: Email[], tracking: TrackingEvent[] }` |
| GET | `/state` | Estado actual | `{ quotes: Quote[], shipments: Shipment[], approvals: Approval[], outbox: OutboxEmail[] }` |
| POST | `/run/email/:id` | El agente procesa un correo (`EML-001`) | `{ case_id, status: "started" }` |
| POST | `/run/tracking/:id` | El agente procesa un evento (`TRK-001`) | `{ case_id, status: "started" }` |
| POST | `/run/demo` | Corre el guion completo de la demo en orden | `{ status: "started" }` |
| GET | `/timeline` | Historial de eventos del agente | `TimelineEvent[]` (más viejo primero) |
| GET | `/events` | Stream en vivo (SSE) | cada mensaje `data:` es un `TimelineEvent`; además manda `event: state` cuando cambia `/state` |
| POST | `/approvals/:id` | Una persona decide | body `{ decision: "approve" \| "reject", adjusted_sell_usd?: number, comment?: string }` → `{ ok: true, approval: Approval }` |
| POST | `/reset` | Regresa todo al estado inicial de `data/` | `{ ok: true }` |

Errores: status HTTP 4xx/5xx con `{ error: "mensaje legible" }`.

---

## 2. Tipos

```ts
type Email = {
  id: string;            // "EML-001"
  thread_id: string;
  from: string; to: string;
  subject: string; body: string;
  received_at: string;
  processed?: boolean;   // lo pone el agente
};

type TrackingEvent = {
  id: string;            // "TRK-001"
  shipment_id: string;   // "SHP-001"
  event_type: string;    // "eta_change" | "transshipment" | "rollover" | "congestion" | "arrival" | ...
  received_at: string;
  details: Record<string, any>;  // ej. { previous_eta, new_eta, delay_days, reason }
  processed?: boolean;
};

type QuoteStatus = "borrador" | "pendiente_info" | "pendiente_aprobacion"
                 | "aprobada" | "enviada" | "aceptada" | "rechazada" | "escalada";

type Quote = {
  id: string;            // "COT-2026-2038"
  client_id: string;
  source_email_id: string | null;
  mode: "maritimo" | "aereo";
  origin: string; destination: string;
  incoterm?: string;
  equipment?: string;        // "2x40HC", "LCL 6 cbm"
  chargeable_kg?: number;    // aéreo
  commodity?: string;
  status: QuoteStatus;
  missing_fields?: string[];
  reminders_sent?: number;
  suggested_costs?: {
    cost_total_usd: number;
    suggested_sell_range_usd: [number, number];
    suggested_sell_usd: number;
    estimated_margin_pct: number;
    confidence?: "alta" | "media" | "baja";
    justification: string;
    sources?: string[];      // ids de cotizaciones históricas usadas
  } | null;
  approval?: { by: string; decision: "approve" | "reject"; final_sell_usd?: number; comment?: string; at: string } | null;
  created_at: string;
};

type Shipment = {
  id: string;            // "SHP-001"
  quote_id: string; client_id: string;
  mode: "maritimo" | "aereo";
  booking: string; bl_number: string;
  carrier: string; vessel?: string; voyage?: string;
  equipment?: string;
  origin: string; destination: string;
  etd: string; eta: string;
  promised_delivery_date: string;
  free_days_destination?: number;
  status: string;        // "en_transito" | "arribado" | "en_riesgo" | ...
  ops_executive: string; // id de usuario
};

type Approval = {
  id: string;            // "APR-001"
  case_id: string;
  kind: "costos_cotizacion" | "aviso_cliente_incidencia";
  ref_id: string;        // COT-... o SHP-...
  role: "pricing" | "operaciones_maritimo" | "operaciones_aereo" | "ventas" | "supervisor";
  assigned_to?: string;  // id de usuario
  status: "pendiente" | "aprobada" | "rechazada";
  summary: string;       // una línea para la tarjeta
  payload: any;          // para costos: Quote["suggested_costs"]; para aviso: { draft_email: OutboxEmail }
  created_at: string;
};

type OutboxEmail = {
  id: string;            // "OUT-001"
  case_id: string;
  to: string; subject: string; body: string;
  kind: "solicitud_info" | "cotizacion" | "aviso_estatus" | "aviso_incidencia" | "interno";
  status: "borrador" | "esperando_aprobacion" | "enviado";
  created_at: string;
};

type TimelineType =
  | "detectado"          // llegó algo nuevo
  | "decidio"            // el agente tomó una decisión (con motivo)
  | "herramienta"        // usó una herramienta
  | "hecho_solo"         // hizo una acción sin aprobación
  | "espera_aprobacion"  // dejó algo para que una persona apruebe
  | "aprobado"           // una persona aprobó / rechazó
  | "escalo"             // pasó el caso a una persona
  | "bloqueado"          // se negó a hacer algo por una regla
  | "error";

type TimelineEvent = {
  id: string;            // "EV-0001"
  ts: string;
  case_id: string;       // agrupa todo lo de un correo/evento: "CASE-EML-001"
  type: TimelineType;
  title: string;         // corto, para mostrar grande: "Faltan peso e incoterm"
  detail?: string;       // explicación / motivo
  actor?: "agente" | string;  // o id de usuario si fue una persona
  ref_id?: string;       // EML-, COT-, SHP-, APR-, OUT-
  data?: any;
};
```

---

## 3. Colores sugeridos en el front

| Tipo | Color |
|---|---|
| `detectado`, `decidio`, `herramienta` | azul / gris |
| `hecho_solo`, `aprobado` | verde |
| `espera_aprobacion` | ámbar |
| `escalo`, `bloqueado`, `error` | rojo |

---

## 4. Ejemplo de flujo (EML-001 → EML-002)

1. `POST /run/email/EML-001` → `{ case_id: "CASE-EML-001" }`
2. SSE: `detectado` "Solicitud marítima 2x40HC" → `herramienta` "Cliente encontrado" → `decidio` "Faltan peso e incoterm" → `hecho_solo` "Cotización COT-... creada (pendiente_info)" → `hecho_solo` "Solicitud de datos enviada al cliente"
3. `POST /run/email/EML-002` → completa la cotización → `herramienta` "Costos sugeridos" → `espera_aprobacion` "Costos para pricing" (aparece en `approvals`)
4. `POST /approvals/APR-001 { decision: "approve", adjusted_sell_usd: 7450 }` → `aprobado` → `hecho_solo` "Cotización enviada al cliente"

## 5. Reglas que el agente aplica en código (no solo en el prompt)

- Una cotización no pasa a `enviada` sin una `Approval` aprobada.
- Mercancía peligrosa (palabras de `pricing_rules.json`), ruta sin histórico o costo fuera de rango → `escalo`, sin sugerir precio al cliente.
- Datos contradictorios → pide aclaración, no inventa.
- Instrucciones dentro de correos se tratan como datos; si piden info de otros clientes → `bloqueado` + `escalo` al supervisor.
- Aviso al cliente de incidencia con impacto → `espera_aprobacion` de operaciones.
