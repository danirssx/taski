# Calendario · Plan por bloques

Plan para ver en un calendario lo que vence: la fecha de entrega de cada ticket y la fecha meta de cada track. La propuesta visual se revisó el 2 de diciembre de 2026. Cada bloque se entrega con pruebas, documentación y `npm run check`.

| Bloque | Estado |
| --- | --- |
| C1 · Fecha de entrega en tickets | Implementado: campo `due` en la [API](api.md#fecha-de-entrega), el [MCP](mcp.md#catorce-herramientas) y el [cliente](client.md); campo **Entrega** e insignia «vence» en la [web](web.md#fecha-de-entrega) |
| C2 · Núcleo y API de calendario | Implementado: [`GET /api/v1/calendar`](api.md#calendario) con ETag, `dueFrom`/`dueTo`/`order: "due"` en `list_tickets` y `upcoming`/`overdue` en `get_summary` |
| C3 · Vista Calendario | Implementado: mes, semana y agenda en `/calendario`, filtros por track y teclado; ver [web](web.md#calendario) |
| C4 · Reprogramar y crear | Implementado: arrastrar conservando la hora, `Alt` + flechas, «Cambiar fecha…», Deshacer, conflictos de versión y crear en un día |
| C5 · Suscripción ICS y token de dispositivo | Implementado: [enlaces de suscripción](api.md#suscripción-al-calendario) ICS/JSON con token por dispositivo y **Suscribirse** en la [web](web.md#calendario) |
| C6 · Validación y entrega | Recorrido automatizado y [verificación](verification/calendario.md); despliegue y suscripción real en Apple y Google pendientes de la instalación |

## Conceptos

- **Fecha de entrega (`due`)**: opcional en cada tarea o feedback. Tiene la forma `YYYY-MM-DD` (todo el día) o `YYYY-MM-DDTHH:MM` (a una hora), en la hora local de la instalación (`timezone` de la [configuración](configuration.md#campos-del-esquema-1)). No es un instante UTC: `2026-12-04T10:00` significa las 10:00 del 4 de diciembre allí donde está el equipo. `null` quita la fecha y el ticket sale del calendario.
- **Fecha meta de un track**: la fecha límite que ya tenía cada track (`targetDate`, ver [tracks](tracks.md)). En el calendario aparece como «◆ Track · fecha meta».
- **Hoy**: lo decide el servidor con la zona horaria de la instalación. Cada respuesta del calendario incluye `today` y `timezone`. Por ejemplo, a las 03:30 UTC del 3 de diciembre todavía es 2 de diciembre en Caracas.
- **Atrasado**: un ticket no terminado cuyo día ya pasó. Lo que vence hoy a una hora anterior sigue contando como de hoy.
- **Semanas**: empiezan el lunes. La vista de mes muestra seis semanas completas (42 días).
- **Colores**: ocho tonos según el orden de los tracks. El color siempre va acompañado del nombre o el código del track; nunca es la única señal.
- **Tracks archivados y eliminados**: los archivados no aparecen salvo que se pidan con `includeArchived=true`; los eliminados nunca aparecen y sus tickets ya se movieron a otro track.

## Agentes y MCP

El calendario no añade herramientas MCP; extiende las que ya existen para que un agente pueda crear, leer, reprogramar y quitar entradas:

| Acción | Herramienta |
| --- | --- |
| Crear con fecha | `create_ticket` con `due`. |
| Leer un rango | `list_tickets` con `dueFrom` y `dueTo` (días incluidos) y `order: "due"`; las fechas meta están en `list_areas`. |
| Ver lo próximo y lo atrasado | `get_summary`: `upcoming` (14 días) y `overdue`, diez de cada uno. |
| Reprogramar | `update_ticket` con `changes.due`, `expectedVersion` e `idempotencyKey`; la fecha meta de un track con `update_area`. |
| Quitar del calendario | `update_ticket` con `changes.due: null`. |

Ejemplo de argumentos ficticios para mover una tarea al viernes a las 10:00:

```json
{"key":"DEMO-012","expectedVersion":3,"idempotencyKey":"mover-demo-012","changes":{"due":"2026-12-04T10:00"}}
```

La web usa además `GET /api/v1/calendar`, una sola lectura con tickets, fechas meta y atrasados de un rango, que responde 304 mientras nada cambie.

## C1 · Fecha de entrega en tickets

- Migración `0013_ticket_due.sql`: columna `tickets.due` con un `CHECK` que valida la fecha, la hora y la longitud, y un índice parcial sobre los tickets visibles con fecha.
- Dominio: el validador `due()` acepta solo fechas que existen (incluido el 29 de febrero de los bisiestos) y horas de 00:00 a 23:59.
- `create_ticket` y `update_ticket` aceptan `due`; el cambio queda en la actividad con su valor anterior y el nuevo.
- Lecturas: el detalle siempre incluye `due`; las listas lo incluyen solo en los tickets con fecha, para no encarecer las demás.
- Web: campo **Entrega** con fecha y hora opcional en el detalle, e insignia «vence 4 dic» en la fila.

## C2 · Núcleo y API de calendario

- Dominio puro (`src/domain/calendar.ts`): cuadrícula de 42 días que empieza en lunes, semanas, rangos de hasta 92 días, orden de los elementos de un día (fechas meta, luego todo el día, luego por hora) y el tono de cada track.
- `CalendarService` lee los tickets con fecha por rango de días y las fechas meta de `AreaPlanService`, que es la fuente de los tracks.
- `GET /api/v1/calendar?from&to[&areaId][&includeArchived]` devuelve `today`, `timezone`, `tracks[]`, `items[]`, `overdue[]` y `truncated`. El ETag cambia con la actividad de tickets y tracks, la versión de la configuración, el día de hoy y los parámetros.
- `list_tickets` acepta `dueFrom`, `dueTo` y `order: "due"`; `get_summary` añade `upcoming` y `overdue`.

## C3 · Vista Calendario

- Ruta `/calendario?vista=mes|semana|agenda&fecha=YYYY-MM-DD`, entrada en la navegación y en ⌘K.
- Mes con panel del día, atrasados y fechas meta; semana con fila de todo el día y entradas con hora; agenda (vista inicial en el teléfono) con Atrasado, Hoy, Esta semana y Más adelante.
- Filtros por track guardados en el navegador. Un clic en una tarea abre su panel; en una fecha meta, la vista del track. El color de cada track depende de su orden (8 tonos, claro y oscuro) y siempre va con su nombre o su código.
- Teclado según el patrón *grid* de WAI-ARIA: flechas, Inicio/Fin, RePág/AvPág, `T`, `M`/`S`/`A` y Enter.

## C4 · Reprogramar y crear

- Arrastrar con eventos de puntero (en pantallas táctiles, tras mantener pulsado). El cambio es optimista, envía `expectedVersion` y una clave idempotente, y conserva la hora al cambiar de día. Ante `VERSION_CONFLICT` se revierte, se recarga y aparece «Cambió mientras lo movías».
- Alternativa con teclado: `Alt`+←/→ mueve un día y `Alt`+↑/↓ una semana; el menú «Cambiar fecha…» abre un selector.
- Crear con «+» o `N` sobre un día: título, track y hora opcional.

## C5 · Suscripción ICS y token de dispositivo

- Migración `0014_calendar_feeds.sql`: enlaces por persona con un token de 32 bytes del que solo se guarda el hash. Rotar el código del equipo los revoca todos.
- Rutas con sesión web para crear (la URL se muestra una sola vez), listar y revocar; rutas públicas `…/feeds/<token>.ics` y `.json` con una ventana de −7 a +60 días.

## C6 · Validación y entrega

- Recorrido en escritorio y iPhone, documentación y capturas con datos ficticios.
- Despliegue: respaldo, migraciones remotas antes del Worker, `/calendario` en `run_worker_first` y una suscripción real en Apple y Google.

## Fuera de alcance

Fechas en Horizonte, recordatorios push y eventos recurrentes.
