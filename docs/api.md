# API HTTP v1

Rutas implementadas sobre el mismo `TicketService` y repositorio D1 auditado, sin endpoints de SQL. Todos los tickets/actividad/proyecto exigen cookie de sesión o código Bearer y X-Taski-Member; ver [acceso](access.md). El [MCP](mcp.md) ya comparte este núcleo; la UI conectada se añade en B7.

El [OpenAPI 3.1](api/openapi.json) se genera desde los catorce contratos compartidos por HTTP y MCP. `npm run api:generate` lo actualiza y `api:check` detecta cambios sin versionar. Los campos/tipos de entrada, proyecciones y recibos están definidos en código; el núcleo valida de nuevo sus reglas y referencias.

| Método/ruta | Operación |
| --- | --- |
| GET /api/v1/project | Configuración, miembros/áreas/rótulos, configVersion y cursor actual. knownVersion coincidente omite project. Las áreas son solo las configuradas; la lista completa de tracks está en `/areas`. |
| GET /api/v1/tickets | 20 resúmenes por defecto, máximo 50. Filtros status, open, query, assigneeId, areaId, type, dueFrom y dueTo, orden opcional y cursor opaco. |
| POST /api/v1/tickets | Crear/asignar en una operación. Título + idempotencyKey obligatorios. |
| GET /api/v1/tickets/{key} | summary/work/full; work incluye descripción íntegra y cinco comentarios recientes. |
| PATCH /api/v1/tickets/{key} | expectedVersion + idempotencyKey y changes/descriptionPatch/comment, atómicos. |
| DELETE /api/v1/tickets/{key} | Quitar una tarea o feedback con sesión web, `expectedVersion` e `idempotencyKey`. |
| POST /api/v1/tickets/{key}/comments | Añadir body con versión y clave de reintento. |
| PUT /api/v1/tickets/{key}/pull-request | URL manual con versión y clave; no consulta GitHub. |
| GET /api/v1/activity | Cambios desde cursor; filtro ticketKey opcional. |
| GET /api/v1/summary | Resumen del proyecto por track, calculado en el servidor, con lo próximo y lo atrasado. `format=text` devuelve solo el texto con barras. |
| GET /api/v1/calendar | Tickets con fecha de entrega y fechas meta de tracks de un rango de días, más los atrasados. ETag y 304. |
| GET/POST /api/v1/calendar/feeds, DELETE /api/v1/calendar/feeds/{id} | [Enlaces de suscripción](#suscripción-al-calendario) de la persona con sesión web: listar, crear (la URL se devuelve una sola vez) y revocar. |
| GET /api/v1/calendar/feeds/{token}.ics o .json | Calendario suscrito, sin sesión: el enlace es la credencial. De 7 días atrás a 60 adelante. |
| GET /api/v1/horizon | Documentos de Horizonte con extracto; filtros `status` y `areaId`. |
| POST /api/v1/horizon | Crear un documento desde `markdown` o `blocks`. |
| GET /api/v1/horizon/{id} | Documento en Markdown; `format=blocks` lo devuelve por bloques. |
| PATCH /api/v1/horizon/{id} | Editar título, estado, track o contenido con `expectedVersion` e `idempotencyKey`. |
| DELETE /api/v1/horizon/{id} | Quitar un documento con sesión web. |
| GET /api/v1/areas | Todos los tracks: áreas configuradas y tracks creados en Taski, con estado, prioridad, fecha límite y versión. |
| PATCH /api/v1/areas/{areaId} | Cambiar nombre, prioridad y/o fecha límite con `expectedVersion` e `idempotencyKey`. Con `create: true`, `expectedVersion: 0`, un ID nuevo y `label`, crea el track. |
| POST /api/v1/areas/{areaId}/archive y /restore | Archivar o restaurar un track con sesión web. |
| DELETE /api/v1/areas/{areaId} | Eliminar un track con sesión web, moviendo sus tickets a `moveTo`. |

## Respuestas adecuadas por defecto

Las listas normales solo contienen key/title/status/assigneeId/highlighted/version, más `due` en los tickets que tienen [fecha de entrega](#fecha-de-entrega). `view=work` añade areaId/type/prUrl/createdBy para una UI que necesite esos metadatos, sin descripción o discusión. `order=recent` ordena por fecha de creación descendente y, en caso de empate, por número descendente. Combinado con `view=work` también devuelve `createdAt`. El orden predeterminado es por número ascendente. La consulta SQL tampoco lee las descripciones completas al listar. `omitted` indica el contenido que requiere otra lectura.

El detalle `work` devuelve campos de trabajo, descripción completa y comentarios recientes. `full` añade ID y fechas; no significa conversación sin límite. `commentsLimit` admite 0–50 y nextCommentsCursor recupera páginas anteriores. No se corta texto silenciosamente. Descripciones largas tienen un coste real que no desaparece cambiando de herramienta.

`omitted` enumera también los campos de ticket excluidos por cada vista: `work` señala id, createdAt y updatedAt. `summary` añade url, description, areaId, type, prUrl y createdBy. Un `commentsLimit` positivo permite recuperar comentarios incluso con `summary`, útil para páginas antiguas sin repetir una descripción conocida. El historial se consulta mediante actividad con ticketKey. Ver [semántica y costes verificados](mcp-intent.md), compartidos con MCP.

Las mutaciones devuelven key/URL/versión/campos afectados y commentId opcional, sin retransmitir el ticket entero. Si falta confirmación, no se devuelve un recibo inventado. Los errores tienen `{error:{code,message}}`; SQL, código de acceso y trazas internas no se envían.

## Cursores y contexto conocido

Guarda configVersion y consulta el proyecto con knownVersion para no repetir miembros/rótulos. Su activityCursor es el punto inicial de seguimiento, no el principio de todo el historial.

Una lista puede continuarse enviando solo cursor y limit. El cursor conserva filtros, vista y orden. assigneeId=~ significa sin asignar. `open=true` excluye los tickets terminados; por ejemplo, `type=feedback&open=true` lista el feedback pendiente. No admite `open=false` ni se combina con `status=done`. `query` busca un texto de 1–100 caracteres en el código o el título de todos los tickets, no solo en la página cargada; por ejemplo, `query=concilia` encuentra "Conciliar transferencias". Ignora mayúsculas en letras sin tilde y trata `%` y `_` como texto. Se combina con los demás filtros y el cursor lo conserva. `dueFrom` y `dueTo` (`YYYY-MM-DD`, ambos días incluidos) dejan solo los tickets con fecha de entrega en ese rango, y `order=due` los ordena por fecha y hora de entrega, de la más próxima a la más lejana; por ejemplo, `dueFrom=2026-11-30&dueTo=2026-12-06&order=due` lista la semana. Cambiar filtros u orden con un cursor o editar la lista entre páginas provoca INVALID_CURSOR. Reinicia la consulta en ese caso. Se usa una fila extra interna para saber si existe continuación.

La actividad entrega eventos concretos, nextCursor y hasMore; consumir todas las páginas antes de avanzar el punto conocido. Puede acotarse a ticketKey. Los comentarios anteriores tienen un cursor ligado a ticket/versión; si se edita el ticket, se pide una lectura reciente de nuevo. Cursores malformados o futuros se rechazan. Un epoch incompatible produce CURSOR_EXPIRED con indicación de resincronizar configuración, listas y contenido necesario antes de continuar actividad. No hay TTL de actividad en esta versión; conservarlo todo evita descartar cambios silenciosamente.

Las lecturas usan D1 primario en esta configuración, sin read replication. La comprobación antes/después de una página detecta revisiones concurrentes; la lectura de comentarios se acota a la versión del ticket leído. La puesta en marcha con réplicas requeriría probar consistencia/bookmarks.

## Escrituras y límites

Ver [reglas](ticket-rules.md), [auditoría](audit.md) y [reintentos](retries.md). Los cuerpos exigen JSON y se limitan a 1 MiB, además de límites de cada campo. No se permite inyectar key/actor/identidad por el cuerpo de una ruta de ticket. Los IDs de miembros y áreas son referencias, no nombres visibles.

Ejemplo de actualización (en un cliente que ya configuró su acceso):

```json
{"expectedVersion":1,"idempotencyKey":"avance-001","changes":{"status":"in_review"},"comment":"Listo para revisar"}
```

Un conflicto 409 exige releer/reconciliar; un reintento de transporte usa la misma clave y los mismos parámetros. No hacer reintentos ciegos con otra versión o clave. Las rutas no tienen CORS abierto; una UI futura usará el mismo origen o un proxy de desarrollo acotado.

Para eliminar `DEMO-003`, envía `DELETE /api/v1/tickets/DEMO-003` desde una sesión web con el cuerpo `{"expectedVersion":2,"idempotencyKey":"borrar-demo-003-v2"}`. El recibo devuelve `changed: ["deleted"]`. El ticket desaparece de las listas y su detalle y adjuntos pasan a responder 404. La actividad general del proyecto conserva el historial y registra el borrado. Repite la misma petición si se pierde el recibo durante el envío.

## Fecha de entrega

`due` es opcional en tareas y feedback. Admite `YYYY-MM-DD` (todo el día) o `YYYY-MM-DDTHH:MM` (a una hora de 00:00 a 23:59), en la hora local de la instalación según su [`timezone`](configuration.md#campos-del-esquema-1). No es un instante UTC y no lleva zona ni segundos. Se envía al crear o en `changes` al editar; `null` la quita. Ejemplo con datos ficticios para entregar el viernes a las 10:00:

```json
{"expectedVersion":2,"idempotencyKey":"entrega-demo-007","changes":{"due":"2026-12-04T10:00"}}
```

Una fecha inexistente (como `2027-02-29`), una hora como `24:00` o un valor con zona (`2026-12-04T10:00Z`) devuelven `INVALID_INPUT`. El cambio queda en la actividad con el valor anterior y el nuevo. El detalle siempre incluye `due`; las listas lo incluyen solo en los tickets con fecha. Ver el [plan del calendario](calendario.md).

## Calendario

`GET /api/v1/calendar?from=2026-11-30&to=2026-12-06` devuelve en una sola lectura lo que vence en esos días (ambos incluidos, hasta 92):

- `today` y `timezone`: el día de hoy en la instalación. Lo decide el servidor, no el navegador.
- `tracks`: los tracks visibles con su `tone` (0–7, según el orden de los tracks), estado y fecha meta.
- `items`: ordenados por día; dentro de cada día, primero las fechas meta (`kind: "track"`), después los tickets de todo el día y después los que tienen hora. Cada ticket (`kind: "ticket"`) trae `key`, `title`, `status`, `type`, `areaId`, `assigneeId`, `due`, `date`, `time` y `version`. Incluye los terminados.
- `overdue`: tickets sin terminar cuyo día ya pasó, aunque estén fuera del rango, del más antiguo al más reciente (hasta 50).
- `truncated`: `true` si el rango tenía más de 500 tickets o había más de 50 atrasados.

`areaId` limita la respuesta a un track. Los tracks archivados y sus tickets solo aparecen con `includeArchived=true`; los eliminados nunca aparecen. Un rango invertido o mayor de 92 días devuelve `INVALID_INPUT` y un track desconocido, `UNKNOWN_AREA`.

La respuesta lleva un `ETag`. Envíalo en `If-None-Match` y el servidor responde `304 Not Modified`, sin cuerpo, mientras no cambien los tickets, los tracks, la configuración, el día de hoy ni los parámetros. Los agentes leen lo mismo con `list_tickets` (`dueFrom`, `dueTo`, `order=due`) y `list_areas`.

## Suscripción al calendario

Apple Calendar, Google Calendar y otras apps no pueden iniciar sesión, así que se suscriben con un enlace secreto. Solo una persona con sesión web crea, lista o revoca sus enlaces; un agente recibe `403 ACCESS_DENIED`.

- `POST /api/v1/calendar/feeds` con `{"label":"iPhone"}` (1–60 caracteres, opcional) devuelve `201` con `feed` (`id`, `label`, `createdAt`, `lastUsedAt`) y el enlace en tres formas: `url` (`…/api/v1/calendar/feeds/<token>.ics`), `webcal` (la misma con `webcal://`, para Apple Calendar) y `json`. **Es la única vez que se devuelve**: Taski guarda solo el SHA-256 del token. Cada persona tiene hasta 10 enlaces activos.
- `GET /api/v1/calendar/feeds` lista los enlaces activos de esa persona por nombre, sin URL. `DELETE /api/v1/calendar/feeds/<id>` revoca uno; repetirlo no cambia nada.
- `GET …/feeds/<token>.ics` devuelve iCalendar (RFC 5545) y `…/feeds/<token>.json`, el mismo contenido que [`GET /api/v1/calendar`](#calendario). La ventana va de 7 días antes a 60 días después de hoy, con los tracks activos. Responde `ETag` y `304`. Un token desconocido, revocado o creado con otro código del equipo responde `404`, igual que uno mal formado.

En el ICS, una entrega con hora es un evento de 30 minutos convertido a UTC desde la zona de la instalación (`2026-12-04T10:00` en `America/Caracas` → `DTSTART:20261204T140000Z`); una entrega de todo el día y una fecha meta son eventos de fecha (`DTSTART;VALUE=DATE:20261204`). Cada evento tiene un `UID` estable (`DEMO-012@<host>` o `track-pagos@<host>`), `SEQUENCE` con la versión, el enlace al ticket o al track, y el nombre del track en `CATEGORIES`. Las tareas terminadas llevan ✓ y las fechas meta, `◆ Pagos · fecha meta`.

El enlace da acceso de lectura a títulos y fechas sin código: quien lo tenga lo ve. Revócalo si se filtra. Cambiar el código del equipo revoca todos los enlaces a la vez, igual que las sesiones.


## Imágenes adjuntas

Los [endpoints de adjuntos](attachments.md#api) permiten listar, subir y retirar imágenes, y descargar el original con el acceso de equipo habitual. Las subidas usan un cuerpo binario y un identificador idempotente por selección.

## Referencia manual a un PR

Envía `changes.prUrl` en `PATCH /api/v1/tickets/{key}` para vincular o sustituir. Usa `null` para retirar. Puedes enviar `changes.status` en la misma operación. La ruta PUT de PR también vincula o sustituye. Ambas rutas usan la misma regla y registran el antes y después.

Ejemplo de `changes` con datos ficticios:

```json
{"prUrl":"https://github.com/example/demo/pull/42","status":"in_review"}
```

La regla admite HTTPS sin credenciales, parámetros ni fragmentos. Recorta espacios exteriores, normaliza esquema y host a minúsculas y omite el puerto 443. Conserva la ruta y los puertos HTTPS explícitos distintos de 443. La validación es local y se aplica también a `update_ticket` y `link_pull_request` por MCP. Los enlaces ya guardados se leen tal como están hasta que se edita el campo.

## Tracks: prioridad y fecha

Un track es un área con un plan: prioridad 1 (alta), 2 (media) o 3 (baja) y una fecha límite opcional `YYYY-MM-DD`. El área puede venir de la configuración o [crearse en Taski](#crear-y-renombrar-tracks). El plan, los nombres y los tracks creados se guardan en D1. `GET /api/v1/areas` es la lista completa: primero las áreas configuradas, en su orden, y después los tracks creados en Taski, por orden de creación. Un área configurada que nunca se editó devuelve prioridad 2, `targetDate: null` y versión 0.

`PATCH /api/v1/areas/{areaId}` recibe `expectedVersion`, `idempotencyKey` y al menos `priority`, `targetDate` o `label`. `targetDate: null` quita la fecha. Ejemplo con datos ficticios para un track sin plan:

```json
{"expectedVersion":0,"idempotencyKey":"plan-web-001","priority":1,"targetDate":"2026-12-05"}
```

El recibo devuelve `areaId`, la nueva versión y los campos cambiados. Una versión desactualizada devuelve `VERSION_CONFLICT`. Un track que no existe devuelve `UNKNOWN_AREA`. Una fecha inexistente, como `2026-02-30`, devuelve `INVALID_INPUT`. Enviar los mismos valores devuelve `EMPTY_UPDATE`. Personas y agentes pueden editar el plan, y cada cambio queda auditado.

### Crear y renombrar tracks

Personas y agentes crean un track sin editar la configuración ni volver a desplegar. Envía `PATCH /api/v1/areas/{areaId}` con un ID nuevo, `create: true`, `expectedVersion: 0` y `label`. Ejemplo con datos ficticios:

```json
{"create":true,"expectedVersion":0,"idempotencyKey":"crear-pagos-001","label":"Pagos","priority":1}
```

El recibo es `{"areaId":"pagos","version":1,"changed":["created","label","priority"]}`. Reglas:

- El ID sigue la regla de la configuración: empieza con una minúscula y usa hasta 48 minúsculas, dígitos, `_` o `-`. Un ID con otro formato devuelve `INVALID_INPUT`. El nombre tiene de 1 a 64 caracteres.
- Prioridad (2 por omisión) y `targetDate` son opcionales.
- Si el ID ya existe, devuelve `AREA_EXISTS` (409). Esto incluye los tracks eliminados, cuyo ID queda reservado para conservar el historial. También un área configurada, aunque nunca se haya editado. Sin `create: true`, un ID desconocido devuelve `UNKNOWN_AREA`: un `label` solo crea cuando se pide de forma explícita, y nunca renombra por accidente. Con `create: true`, `expectedVersion` debe ser 0 y `label` es obligatorio (`INVALID_INPUT`).
- Se admiten hasta 50 tracks creados en Taski (`AREA_LIMIT`).
- Reintentar con la misma clave devuelve el mismo recibo. Si dos peticiones crean el mismo ID a la vez, una recibe `AREA_EXISTS`.

Para renombrar cualquier track, envía `label` con su versión actual, por ejemplo `{"expectedVersion":1,"idempotencyKey":"renombrar-pagos-001","label":"Cobros"}`. En un área configurada, el nombre guardado sustituye al de la configuración. `GET /api/v1/project` sigue devolviendo las áreas de la configuración, con su `configVersion`; usa `/areas` para mostrar los tracks.

Un track creado en Taski funciona como uno configurado: admite tickets, filtros por `areaId`, documentos de Horizonte y aparece en el resumen. Se puede archivar, restaurar y eliminar igual, con sesión web. Crear y renombrar se registran en `area_activity`, como el resto de cambios.

### Archivar y eliminar tracks

Cada track tiene un `state`: `active` o `archived`. Los eliminados no aparecen en la lista. Las dos acciones exigen una sesión web, como el borrado de tickets, y se envían con `expectedVersion` e `idempotencyKey`. El track predeterminado no se puede archivar ni eliminar (`DEFAULT_AREA`).

- **Archivar** (`POST /api/v1/areas/{areaId}/archive`): el track sale del resumen, de sus totales y del texto para Telegram, y aparece en `archived` de `GET /api/v1/summary`. Sus tickets no se mueven y se pueden seguir editando. Crear un ticket nuevo en él, o moverlo ahí, devuelve `AREA_ARCHIVED`. `POST …/restore` lo devuelve a `active`.
- **Eliminar** (`DELETE /api/v1/areas/{areaId}` con `moveTo`): sirve para tracks creados por error. En la misma transacción, todas sus tareas y su feedback pasan a `moveTo`, que debe ser otro track activo; cada ticket registra el cambio de área en su actividad. Después el track deja de existir para la API (`UNKNOWN_AREA`). Ejemplo con datos ficticios:

```json
{"expectedVersion":2,"idempotencyKey":"eliminar-web-001","moveTo":"general"}
```

Si el track viene de la configuración, el área sigue en ella; para retirarla también de ahí, edita la configuración después. El ID de un track creado en Taski queda reservado y no se puede volver a crear.

## Resumen del proyecto

`GET /api/v1/summary` responde "¿cómo vamos?" en una sola lectura. Los conteos salen de D1 con todas las filas, no de las páginas de la lista, y omiten los tickets eliminados.

- `tracks`: ordenados por prioridad, después por fecha límite (sin fecha al final) y después por el orden de `GET /api/v1/areas` (áreas configuradas y luego tracks creados en Taski). Cada track trae:
  - `done`, `inReview`, `remaining`, `total` y `percent` (terminadas / total). Solo cuentan las tareas.
  - `daysLeft` y `health`: `late` si la fecha pasó y quedan tareas, `risk` si quedan siete días o menos y falta al menos el 25%, `ok` si tiene fecha y no cumple lo anterior, y `none` si no tiene fecha.
  - `next`: la tarea en curso más antigua; si no hay, una pendiente resaltada; si no, la pendiente más antigua.
- `totals`: suma de todos los tracks.
- `feedbackOpen`: feedback que no está terminado.
- `closedLast7Days`: tareas que pasaron a `done` en los últimos siete días y siguen terminadas, con las cinco más recientes.
- `upcoming`: tickets sin terminar de los tracks activos con [fecha de entrega](#fecha-de-entrega) entre hoy y los próximos 13 días, del más próximo al más lejano, hasta diez. Cada uno trae `key`, `title`, `areaId`, `status` y `due`.
- `overdue`: tickets sin terminar de los tracks activos cuyo día ya pasó, del más antiguo al más reciente, hasta diez.
- `today` y `timezone`: la fecha usada para los cálculos, según la [zona horaria de la instalación](configuration.md#campos-del-esquema-1).

`GET /api/v1/summary?format=text` devuelve solo `today` y `text`, en el estilo de los mensajes de Telegram del equipo:

- la primera línea lleva el total;
- después, una barra de diez caracteres por track con `% · terminadas/total`, y `⚠️` con la fecha si el track está vencido o en riesgo;
- un track sin tareas muestra `—`;
- al final, `▶` el siguiente paso del track más urgente y `•` dos más.

Es texto plano: se pega tal cual. Ejemplo con datos ficticios:

```text
📋 Proyecto demo · vie 27 nov  ▓▓▓▓▓▓▓░░░ 69 % · 18/26
Accesos y llaves  ▓▓▓▓▓▓▓▓░░ 83 % · 5/6 · ⚠️ venció 25 nov
Pagos  ▓▓▓▓▓▓░░░░ 58 % · 7/12 · ⚠️ vence 1 dic
Limpieza  ▓▓▓▓▓▓▓▓░░ 75 % · 6/8
Comunicación  —

▶ Accesos y llaves: Entregar copias de llaves a la unidad 4B
• Pagos: Conciliar transferencias de noviembre
• Limpieza: Confirmar turno del fin de semana
```

## Horizonte

Documentos por bloques para planes, ideas e investigaciones. Ver el [plan](horizonte.md).

Crea un documento con `POST /api/v1/horizon`:
- `idempotencyKey` es obligatorio;
- el contenido va en `markdown` o en `blocks`, nunca los dos;
- `title`, `status` (`idea` por defecto) y `areaId` son opcionales;
- un `# Título` al inicio del Markdown fija el título si no envías `title`.

Ejemplo con datos ficticios:

```json
{"idempotencyKey":"idea-escaneo-001","areaId":"web","markdown":"# Escanear facturas\n\nGenerar el pedido desde una foto.\n\n- [ ] Probar con un comercio"}
```

`PATCH /api/v1/horizon/{id}` acepta los mismos campos más `expectedVersion`. Solo se registran los campos que cambian. Una versión desactualizada devuelve `VERSION_CONFLICT`, los mismos valores devuelven `EMPTY_UPDATE` y un track que no existe o fue eliminado devuelve `UNKNOWN_AREA`.

Cada bloque tiene:
- `id` único (letras, dígitos, `_` o `-`);
- `type`;
- `text`, con hasta 20000 caracteres y una sola línea salvo en `p`, `quote`, `code` y `table`;
- `indent` de 0 a 3, solo en listas y tareas;
- `done`, solo en tareas.

Un documento admite hasta 1000 bloques. `DELETE` exige una sesión web, como el borrado de tickets. La actividad guarda el actor, la hora y los campos cambiados; del contenido registra solo el número de bloques antes y después.
