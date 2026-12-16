# DailyPilot · backend (server/)

API del agente según `CONTRATO.md`. Express + TypeScript + Claude (tool use). Todo con datos mock de `data/`.

## Correr

```bash
npm install
cp .env.example .env        # pon tu ANTHROPIC_API_KEY (opcional: sin llave corre en modo replay)
npm run dev:api             # solo la API en http://localhost:3001
npm run dev                 # API + web
npm test                    # pruebas deterministas (no usan la API de Claude)
npm run demo                # la demo completa en consola (replay); `npm run demo -- live` con Claude
```

## Cómo está armado

```
server/
  index.ts          API Express + SSE (rutas del contrato)
  api/dto.ts        traduce el modelo interno a los tipos del contrato
  agent/loop.ts     ciclo: evento → subagente (modelo o replay) → tools → red de seguridad
  agent/agentes.ts  SUBAGENTES: Agente Cotizador (correos) y Agente de Seguimiento (tracking), con prompt, herramientas y dueño
  agent/guion.ts    modo replay: lo que haría el LLM en cada evento, escrito a mano
  tools/index.ts    herramientas que Claude puede usar (cada una pasa por el motor de reglas)
  rules/engine.ts   MOTOR DE REGLAS: EJECUTAR / REQUIERE_APROBACION / BLOQUEAR (código, no prompt)
  domain/pricing.ts costos, peso cobrable, comparables, rango ±15 %, margen
  domain/detect.ts  mercancía peligrosa, instrucciones incrustadas, otros clientes, impacto de tracking
  domain/actions.ts outbox, aprobaciones, escalamientos, revisión periódica
  store.ts          estado en memoria (Zeniix simulado) + bus de eventos
  test/             pruebas contra data/resultados_esperados.json
data/               mock: clientes, tarifas, histórico (52), correos EML-001..009, tracking TRK-001..005
```

**Modos:** `live` usa un modelo con las tools: Claude (con `ANTHROPIC_API_KEY`) o un modelo local gratis con Ollama (con `ANTHROPIC_BASE_URL=http://localhost:11434`, ver `.env.example`); `replay` ejecuta un guion fijo por las mismas tools y reglas (sirve para desarrollar el front sin llave y como respaldo en la demo). `GET /api/health` dice cuál está activo.

**Red de seguridad:** si el LLM no escala algo que debía (banderas críticas, costo fuera de rango, bloqueo de una regla, incidencia con impacto), el código lo escala solo.

## Notas para el front (sobre el contrato)

- IDs reales de los mock: correos `EML-001..009`, tracking `TRK-001..005`, embarques `SHP-001`, `SHP-002` (ya en curso) y `SHP-003+` (se crean al aceptar), usuarios `U-...`.
- `EML-009` llega precargado (ya con 2 recordatorios). `TRK-001..003` dependen de embarques que se crean durante la demo: `GET /api/inbox` trae `available: true` cuando ya se pueden correr.
- Orden de la demo (lo que hace `POST /api/run/demo`): EML-001 → EML-002 → aprobar → EML-007 → EML-003 → TRK-001 → EML-004 → EML-005 → aprobar → EML-006 → TRK-002 → TRK-003 → TRK-004 → TRK-005 → EML-008 → reloj +24 h.
- Reglas aéreas (confirmadas con el equipo de aéreo): cualquier retraso aéreo se notifica al momento y escala a operaciones con 12 h para investigar (`escalations[].vence`); offload, split y cambio de destino siempre escalan; la cotización aérea vale hasta el día siguiente; comparables por ruta + rango de peso + servicio (STD/FLASH/NFO); factor volumétrico 6000 en carga y 5000 en paquetería; recargos sobre el peso cobrable.
- `TimelineEvent.data` trae `nivel` (autonomía) y `regla` (qué regla aplicó) para mostrarlos en la tarjeta.
- Campos extra (no rompen el contrato): `Quote.flags`, `Quote.shipment_id`, `Quote.air_service`, `Quote.air_shipment_type`, `suggested_costs.breakdown_usd` y `valid_until`, `TrackingEvent.available`, y en `/state`: `metrics`, `escalations`, `paused`, `sim_now`. SSE también manda `event: reset`.
- **Subagentes:** el código enruta cada evento: correos → Agente Cotizador (`AGT-COT`, dueño Gerencia Comercial); tracking → Agente de Seguimiento (`AGT-SEG`, dueño Gerencia de Operaciones). Cada uno solo ve sus herramientas; si pide otra, el motor la bloquea con la regla `FUERA_DE_PERMISOS`. `TimelineEvent.actor` y la bitácora (`agente`) dicen cuál actuó; `/health` trae `agents` y `/state.running.agent` el que trabaja ahora.
- **Cierre de caso:** al terminar cada evento el agente emite un `TimelineEvent` `decidio` con título `"Resumen del agente"` y `data.cierre: true` (en live y en replay). Es la señal de "terminé".
- **Agente ocupado:** `/state` trae `running` (`{ case_id, since }` o `null`) y `queued` (eventos en cola, incluido el que corre). Llega por SSE en `event: state`.
- **Encabezado:** `GET /api/health` trae `provider_label` listo para mostrar: "Modo guion", "Con qwen3:8b (local)" o "Con Claude (…)".
- **Errores del modelo:** si Ollama está cerrado o falta el modelo, el evento `error` trae un mensaje accionable en `detail`.
- Endpoints extra: `POST /api/run/clock { hours }` (revisión periódica), `POST /api/pause { quote_id?, paused }`, `GET /api/audit-log` (bitácora), `GET /api/ping-claude`.
