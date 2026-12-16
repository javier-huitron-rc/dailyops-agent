# Agent Story · DailyPilot

Hackathon de Agentes de IA · Racing Cargo · Reto 06 · Equipo 2: Javier Huitrón, Javier Quiroga, Enrique Posada, Axel López

> Este archivo es el contenido en texto; la versión con diseño es el Word "Agent Story - DailyPilot.docx".

---

## Hoja 1 de 2: el problema

### Nombre del agente

DailyPilot

### Equipo

Equipo 2: Javier Huitrón, Javier Quiroga, Enrique Posada, Axel López

### Propósito

**Qué resuelve:** hoy, cuando llega por correo una solicitud de cotización marítima o aérea, Zeniix extrae los datos, pero una persona tiene que completar lo que falta, pedirle al cliente la información pendiente, buscar costos en cotizaciones anteriores y armar la cotización a mano. Con el embarque abierto, otra persona revisa los avisos de tracking, actualiza fechas y avisa al cliente de cada cambio. El agente lleva todo ese flujo, del correo al seguimiento del embarque:

- **Cotización:** recibe el correo, crea y registra la cotización, pide solo lo que falta y sugiere costos con base en el histórico del cliente, la ruta y la tendencia del tipo de movimiento. Una persona revisa y aprueba los costos antes de que salgan al cliente.
- **Apertura:** cuando el cliente acepta, abre el embarque en Zeniix.
- **Track and trace:** trabaja como el operativo de seguimiento. En marítimo y aéreo toma los cambios del tracking automático (fechas de salida o llegada, transbordos o cambios de vuelo, incidencias de la naviera o la aerolínea), actualiza el embarque, avisa al cliente y escala a una persona cuando el cambio tiene impacto, por ejemplo un retraso que afecta la entrega o que puede generar cargos.

**Para quién trabaja:** para RC, en concreto pricing, ventas y operación marítima y aérea. Dejan de capturar datos y vigilar avisos, y se enfocan en validar precios, cerrar ventas y resolver incidencias reales. De rebote, el cliente recibe su cotización más rápido y se entera de los cambios sin preguntar.

**Quién pagaría por él:** RC. Cotizar más rápido gana ventas que hoy se pierden por tardar, y automatizar el seguimiento permite llevar más embarques con el mismo equipo y avisar antes de que una incidencia se vuelva queja o costo.

### Usuario

Ejecutivos de ventas, analistas de pricing y ejecutivos de operaciones marítimas y aéreas de RC.

### Proceso actual

1. Un cliente o prospecto manda por correo una solicitud de cotización. Ventas la atiende cuando puede, captura a mano en Zeniix (o corrige lo que Zeniix extrajo) y pide lo que falta, muchas veces en varias vueltas de correo.
2. Pasa la solicitud a pricing, que busca costos en cotizaciones anteriores y con navieras o aerolíneas y arma la propuesta.
3. Pricing la regresa a ventas, que la envía al cliente. Si acepta, se cierra la cotización y se crea el embarque.
4. Operaciones alimenta el embarque con archivos y fechas, revisa los avisos de tracking, actualiza fechas y costos, da estatus al cliente y notifica incidencias hasta cerrar.

### Resultado esperado

Una solicitud por correo se convierte en una cotización completa, con costos sugeridos y justificados, lista para que una persona la apruebe, sin captura manual. Si el cliente acepta, el embarque se abre solo. Durante el viaje, el agente mantiene fechas y estatus al día, avisa al cliente de cada cambio y solo le pasa a operaciones las incidencias con impacto real.

### Disparador

- Llega un correo de solicitud de cotización marítima o aérea.
- El cliente responde con la información que faltaba.
- El cliente acepta la cotización.
- El tracking automático reporta un cambio en un embarque marítimo o aéreo (fecha, transbordo o cambio de vuelo, incidencia de la naviera o la aerolínea).

### Reglas y excepciones

**Puede variar:** el formato del correo, el idioma, qué datos trae y cuáles faltan, la ruta, el tipo de mercancía, la naviera o aerolínea, el modo de transporte y los costos según histórico y tendencia.

**No se negocia:**

- Ningún precio sale al cliente sin aprobación de pricing.
- El agente no inventa datos que el cliente no dio.
- No comparte costos internos, márgenes ni información de otros clientes.
- No acepta mercancía peligrosa o restringida sin revisión humana.
- Todo queda registrado en Zeniix.

### Sistemas que toca

**Consulta:** correo (Microsoft 365), Zeniix (clientes, cotizaciones anteriores, costos por ruta, tarifas, embarques) y el tracking automático marítimo y aéreo.

**Actúa en:** Zeniix (crea y actualiza cotizaciones y embarques, registra eventos y bitácora) y correo (pide información faltante, envía la cotización aprobada y avisos de estatus al cliente).

---

## Hoja 2 de 2: los límites

### Autonomía

**Nivel máximo:** Ejecutar, solo en lo reversible y de bajo riesgo (registrar, pedir datos, actualizar tracking, avisar estatus). En costos se queda en Preparar: deja la propuesta lista y una persona aprueba.

| Nivel | Qué hace el agente |
|---|---|
| Leer y alertar | Consulta información y avisa cuando algo se sale de lo normal. No cambia nada. |
| Recomendar | Propone qué hacer. Una persona decide. |
| Preparar | Deja el trabajo listo. Una persona aprueba. |
| Ejecutar | Hace la acción por su cuenta sin pedir aprobación humana. |

### Datos

**Necesarios:** correo de la solicitud; origen y destino; incoterm; modo de transporte (marítimo o aéreo); peso, volumen y dimensiones; en aéreo, número de bultos, dimensiones por bulto y peso cobrable; tipo de mercancía; fecha estimada; datos de contacto del cliente; histórico de cotizaciones y costos del cliente y de la ruta; tarifas vigentes; eventos de tracking del embarque.

**Condicionales:** hoja de seguridad o clasificación si la mercancía es peligrosa; valor de la mercancía si piden seguro; condiciones de crédito si el cliente es nuevo.

**Fuera de alcance:** datos bancarios y pagos; márgenes y costos de otros clientes para mostrar al cliente; información personal que no sirve para cotizar u operar.

### Accesos

- **Leer:** correos entrantes de solicitud y aceptación de clientes, avisos automáticos de tracking de navieras y aerolíneas, e histórico de cotizaciones, tarifas y datos de clientes en Zeniix.
- **Modificar:** cotizaciones y embarques que el agente creó o tiene asignados (datos, fechas, estatus, bitácora).
- **Compartir:** correos al cliente para solicitar datos faltantes o enviar actualizaciones informativas de tracking, y alertas internas a pricing, ventas u operación cuando se requiere aprobación o escalamiento. No puede enviar cotizaciones finales sin aprobación humana.
- **Ejecutar:** crear cotizaciones, abrir embarques cuando el cliente acepta y notificar a internos.

### Decisiones

**El agente sin aprobación:** crear y registrar la cotización; detectar y pedir lo que falta; sugerir costos; abrir el embarque cuando el cliente acepta por escrito; actualizar fechas y estatus por tracking; avisar al cliente cambios sin impacto.

**Con aprobación:** costos y precio final de la cotización; avisos al cliente de incidencias con impacto (retrasos que afectan la entrega o generan cargos).

**Solo una persona:** precios fuera del rango del histórico o debajo del margen mínimo; mercancía peligrosa o restringida; negociar con el cliente, la naviera o la aerolínea; aceptar cargos extra como demoras o almacenaje; cancelar cotizaciones o embarques.

### Escalamiento

| Cuándo escala | A quién |
|---|---|
| No hay histórico de esa ruta o el costo sugerido se sale del rango normal | Pricing |
| El cliente no responde lo que falta después del segundo recordatorio, o pide algo fuera de lo normal | Ejecutivo de ventas |
| Mercancía peligrosa, restringida o datos contradictorios | Pricing y ventas |
| Incidencia que afecta la entrega o puede generar cargos | Ejecutivo de operaciones |
| Cualquier caso en que no sepa qué hacer | Ejecutivo de ventas o de operaciones, según la etapa |

### Registro y responsable

**Qué deja registrado:** en la bitácora de Zeniix, cada correo recibido y enviado, qué datos extrajo y cuáles pidió, los costos sugeridos y de dónde salieron, quién aprobó y qué cambió, cada evento de tracking y cada escalamiento con su motivo.

**Responsable:** el ejecutivo de ventas dueño de la cuenta hasta que se abre el embarque; después, el ejecutivo de operaciones asignado. Pricing responde por los costos que aprueba.

### Criterios de aceptación

- **Métrica:** tiempo desde que llega el correo hasta que la cotización aprobada sale al cliente.
- **Meta:** de hasta 3 días hoy a menos de 15 minutos + el tiempo de aprobación de pricing.
- **Apoyo:** % de cotizaciones sin captura manual (meta: 80% o más).

### Cuando se equivoca

**Cómo se nota:** pricing ajusta mucho el costo sugerido, el cliente corrige un dato, o la fecha del embarque no coincide con la de la naviera o la aerolínea. Cada ajuste queda registrado y se compara contra lo sugerido.

**Quién lo corrige:** pricing en costos, ventas en datos de la cotización, operaciones en el embarque. Las correcciones alimentan el histórico para que la siguiente sugerencia salga mejor.
