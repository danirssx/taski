# MCP sobre Worker/D1

B6-01 expone `/mcp` mediante Streamable HTTP autenticado. Usa los mismos contratos, `Operations`, `TicketService` y transacciones D1 que la [API HTTP](api.md). No importa el spike Python ni guarda tickets en memoria. Está comprobado localmente con el SDK MCP 2.4.0 y con [recorridos reales de Claude Code y Codex](verification/b6-agents.md); el despliegue corresponde a B11.

B6-02 añade [vistas, operaciones compuestas y recuperación incremental verificadas](mcp-intent.md), con llamadas/rondas observadas y recibos de estado + avance dentro del presupuesto proxy.

## Conectarse a una instalación

Cada persona configura en su cliente Streamable HTTP la URL `/mcp` de la instalación y las siguientes cabeceras. El equipo que aloja la instalación prepara una sola vez el Worker, la base D1 y el acceso. El despliegue de producción de Taski está previsto en B11.

| Cabecera | Valor |
| --- | --- |
| `Authorization` | `Bearer <código de la instalación>` |
| `X-Taski-Member` | ID configurado, por ejemplo `alex` en el preset demo. |
| `X-Taski-Client` | Nombre del cliente, opcional, máximo 80 caracteres. |

El código se exige también para descubrir el catálogo. Las cookies web no autentican MCP. Todas las operaciones construyen un actor `agent/mcp` con identidad declarada; el responsable del ticket puede ser otra persona. La política normal permite dejar el trabajo en `in_review` y rechaza `done` sin delegación de servidor.

## Levantar una instalación local

1. Instala las dependencias con `npm ci` y aplica las migraciones con `npm run db:migrate`.
2. Crea `.dev.vars` desde `.dev.vars.example` y elige un código local, según [acceso de equipo](access.md).
3. Arranca `npm run dev`. El preset demo utiliza `http://127.0.0.1:8787/mcp`.
4. Configura en el cliente la URL local y las cabeceras de la tabla. Conserva el código fuera de Git.

El Host debe coincidir con el hostname de `project.baseUrl`; el puerto no interviene en esa comprobación. Con el preset demo usa `127.0.0.1`, no un alias `localhost`. Se rechaza un Origin presente que no coincida con el origen solicitado. No hay CORS abierto, OAuth ni servidor stdio. Un dominio distinto requiere configurar su instalación; no basta con cambiar la URL del cliente.

## Diagnóstico de red y Cloudflare

- Si aparece `nodename nor servname provided, or not known`, comprueba que el dominio resuelve desde el entorno donde se ejecuta el agente. Por ejemplo, ejecuta `nslookup taski.example.com` con el dominio de tu instalación y revisa DNS, conexión y proxy de ese entorno. Conserva la URL HTTPS y el hostname original.
- Si la respuesta dice `Error 1010`, Cloudflare rechazó la firma del cliente antes de que Taski procesara la llamada. En clientes Python que usan `urllib.request`, añade una cabecera descriptiva como `"User-Agent": "taski-agent/1.0"` y vuelve a probar la conexión. Usa el SDK MCP o la configuración nativa de Codex o Claude Code cuando estén disponibles. Consulta la [guía de Cloudflare sobre el error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/).
- Si llega una respuesta JSON de Taski con `AUTH_REQUIRED` o `AUTH_FAILED`, revisa `Authorization`, el código vigente y las variables disponibles en el proceso. `UNKNOWN_MEMBER` indica un ID de miembro no configurado. Un 403 de Taski puede indicar un origen o Host no admitido, o una operación que necesita autorización de cierre. Revisa el cuerpo del error para distinguirlo de una respuesta de Cloudflare.

Al compartir un error, conserva el código HTTP, el tipo de respuesta y el identificador de Cloudflare si aparece. Excluye el código del equipo, las cabeceras de autorización y los contenidos privados de tickets.

## Descubrir y leer con el SDK

Desde la raíz, con `TASKI_CLIENT_CODE` y `TASKI_CLIENT_MEMBER` definidos en un entorno privado y el Worker activo:

```sh
node --input-type=module <<'JS'
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const code = process.env.TASKI_CLIENT_CODE;
const member = process.env.TASKI_CLIENT_MEMBER;
if (!code || !member) throw new Error("Define TASKI_CLIENT_CODE y TASKI_CLIENT_MEMBER");
const client = new Client({ name: "taski-example", version: "1.0.0" }, {
  versionNegotiation: { mode: "legacy" },
});
try {
  await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:8787/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${code}`, "x-taski-member": member } },
  }));
  const catalog = await client.listTools();
  console.log(catalog.tools.map((tool) => tool.name));
  const result = await client.callTool({ name: "get_project", arguments: {} });
  if (result.isError) throw new Error(JSON.stringify(result.content));
  console.log({ configVersion: result.structuredContent.configVersion });
} finally {
  await client.close();
}
JS
```

Éxito esperado: ocho nombres en el orden de la tabla y `configVersion: 1` en el preset demo. El ejemplo solo lee. Las pruebas también ejecutan el recorrido con el protocolo `2026-07-28` fijado mediante `versionNegotiation: { mode: { pin: "2026-07-28" } }`. La compatibilidad legacy es sin sesión de transporte: cada petición se autentica, mientras D1 conserva datos y recibos entre peticiones.

## Catorce herramientas

Los esquemas de entrada/salida se publican en `tools/list`, desde el [contrato compartido](../src/adapters/api/contract.ts). Las entradas rechazan campos desconocidos. Todo campo de valor fijo declara también su tipo (por ejemplo, `create` es `{"type":"boolean","const":true}`), para que los clientes que tipan los argumentos desde el esquema no lo envíen como texto. Las ocho lecturas llevan `readOnlyHint: true`; las mutaciones requieren clave idempotente, y editar un ticket, un track o un documento de Horizonte requiere `expectedVersion`.

| Herramienta | Entrada y resultado |
| --- | --- |
| `get_project` | `knownVersion` opcional; configuración y cursor actual. Si coincide, omite `project` con `notModified: true`. Sus áreas son solo las configuradas; los tracks salen de `list_areas`. |
| `list_tickets` | Filtros, `limit` y cursor. 20 resúmenes por defecto, máximo 50. Usa `order: "recent"` para ordenar por fecha de creación y `query` para buscar por código o título en todo el proyecto. `dueFrom` y `dueTo` (`YYYY-MM-DD`, días incluidos) leen el calendario y `order: "due"` lo ordena por fecha de entrega. `view: "work"` añade metadatos de UI y, con el orden `recent`, la fecha de creación. |
| `get_ticket` | `key`; `view: "work"` incluye descripción completa y cinco comentarios recientes. `full` añade identidad/fechas; los comentarios anteriores se paginan. |
| `create_ticket` | `title`, `idempotencyKey` y campos opcionales; permite crear y asignar juntos, y fijar la fecha de entrega `due`. Devuelve recibo. |
| `update_ticket` | `key`, versión, clave y `changes`, `descriptionPatch` y/o `comment`; escritura atómica y recibo. `changes.due` reprograma y `null` quita la fecha. |
| `add_comment` | `key`, versión, clave y `body`; recibo con `commentId`. |
| `list_activity` | Cursor, límite y `ticketKey` opcional; cambios concretos, `nextCursor` y `hasMore`. |
| `link_pull_request` | `key`, versión, clave y `url`; referencia manual auditada. Para retirar o combinar con estado usa `update_ticket` con `changes.prUrl`. Ver [regla compartida](api.md#referencia-manual-a-un-pr). |
| `list_areas` | Sin argumentos. La lista completa de tracks: áreas configuradas y tracks creados en Taski, con nombre actual, `state` (`active` o `archived`), prioridad 1–3, `targetDate` y versión. Un área configurada sin plan devuelve prioridad 2, sin fecha y versión 0. |
| `get_summary` | `format` opcional. Recap por track con progreso, estado, días restantes y siguiente paso; totales, feedback abierto, tareas cerradas en siete días y tickets sin terminar próximos (`upcoming`, 14 días) y atrasados (`overdue`). `format: "text"` devuelve solo el texto con barras. Ver [resumen en la API](api.md#resumen-del-proyecto). |
| `list_horizon` | `status` y `areaId` opcionales. Documentos de [Horizonte](horizonte.md) con extracto, número de bloques y tareas hechas. |
| `get_horizon` | `id`; devuelve el documento en Markdown, o en bloques con `format: "blocks"`. |
| `save_horizon` | Sin `id` crea; con `id` y `expectedVersion` edita. Contenido en `markdown` o `blocks`; un `# Título` inicial fija el título. Ver [Horizonte en la API](api.md#horizonte). |
| `update_area` | `areaId`, versión, clave y `priority`, `targetDate` (`YYYY-MM-DD` o `null`) y/o `label`. Con `create: true`, un `areaId` nuevo, `expectedVersion: 0` y `label`, crea el track; si el ID existe, `AREA_EXISTS`. Cambio auditado; recibo con `areaId`, versión y campos cambiados. Ver [crear y renombrar tracks](api.md#crear-y-renombrar-tracks). |

Ejemplos de argumentos ficticios, para un ticket cuya versión actual sea 1:

```json
{"key":"DEMO-001","view":"work","commentsLimit":5}
```

```json
{"key":"DEMO-001","expectedVersion":1,"idempotencyKey":"avance-001","changes":{"status":"in_review"},"comment":"Listo para revisar"}
```

Para un track sin plan (versión 0), prioridad alta y fecha límite:

```json
{"areaId":"web","expectedVersion":0,"idempotencyKey":"plan-web-001","priority":1,"targetDate":"2026-12-05"}
```

Para crear un track que no aparece en `list_areas`, con un ID en minúsculas:

```json
{"areaId":"pagos","create":true,"expectedVersion":0,"idempotencyKey":"crear-pagos-001","label":"Pagos"}
```

Un agente puede crear y renombrar tracks, con auditoría. Archivar, restaurar y eliminar siguen siendo acciones de una persona en la web.

Calendario: `due` es `YYYY-MM-DD` (todo el día) o `YYYY-MM-DDTHH:MM` en la hora local de la instalación (`timezone`), no UTC. Para leer la semana, `list_tickets` con:

```json
{"dueFrom":"2026-11-30","dueTo":"2026-12-06","order":"due"}
```

Para mover una tarea al viernes a las 10:00, `update_ticket` con `{"key":"DEMO-012","expectedVersion":3,"idempotencyKey":"mover-demo-012","changes":{"due":"2026-12-04T10:00"}}`; con `"due":null` sale del calendario. Ver el [plan del calendario](calendario.md#agentes-y-mcp).

Consulta en la [API](api.md) las vistas, cursores, campos omitidos y recuperación incremental compartidos. Los límites de texto y las [reglas del núcleo](ticket-rules.md) también se aplican aquí. El cuerpo MCP admite hasta 1 MiB; no se trunca contenido para reducir su coste.

## Capturas en los tickets

Dos herramientas más, solo de MCP, dejan a un agente adjuntar capturas y verlas: la web y la API ya mueven los bytes directamente ([imágenes y notas de voz](attachments.md)). Un agente no puede meter un archivo en los argumentos de una herramienta sin escribirlo entero como texto. Por eso la subida tiene dos pasos: la herramienta da un enlace y el agente sube el archivo con su propio cliente HTTP.

| Herramienta | Entrada y resultado |
| --- | --- |
| `create_image_upload` | `key`, `filename` y `contentType` opcional (si falta, se deduce de `.png`, `.jpg` o `.webp`). Devuelve `uploadUrl`, `attachmentId`, `expiresAt` (15 minutos) y un `command` de ejemplo con `curl`. El enlace sirve para un solo ticket, un solo adjunto, ese nombre y ese tipo. |
| `get_attachment` | `key`; lista las imágenes y notas de voz confirmadas del ticket. Con `id` devuelve además ese archivo como contenido `image` de MCP, que el agente puede ver, o la nota de voz como `audio`. |

El `PUT` al enlace no lleva el código del equipo ni cabeceras: el enlace es la credencial, igual que un enlace de [calendario](calendario.md). Solo se guarda el hash del token. Al rotar el código del equipo los enlaces dejan de valer; un enlace vencido, desconocido o de un ticket eliminado responde 404. Los bytes deben coincidir con el tipo del enlace (415 si no). Repetir el mismo `PUT` es seguro, y enviar otros bytes por el mismo enlace da conflicto. El adjunto queda auditado a nombre del agente que pidió el enlace y aparece en la web como cualquier otra imagen.

Ejemplo con datos ficticios:

```json
{"key":"DEMO-001","filename":"captura-footer.png"}
```

```sh
curl --fail-with-body -X PUT --data-binary @captura-footer.png 'https://taski.example.com/api/v1/uploads/<token>'
```

## Resultados y errores

Una operación correcta devuelve `{content: [], structuredContent: resultado}`: el JSON completo se transporta una sola vez. El cliente debe consumir `structuredContent`. La [especificación MCP](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content) recomienda duplicarlo en texto para compatibilidad con clientes antiguos; esta implementación evita esa duplicación explícitamente. Codex CLI 0.167.2 y Claude Code 2.1.327 hicieron visible el resultado al agente en los [recorridos comprobados](verification/b6-agents.md). Un host que solo muestre `content` no es compatible; otras versiones requieren su propia verificación.

Un fallo de negocio devuelve `isError: true` y un bloque de texto JSON con `{error:{code,message}}`, sin recibo de éxito. `VERSION_CONFLICT` exige releer y reconciliar; `IDEMPOTENCY_CONFLICT` indica reutilización de clave con otros parámetros; `REVIEW_REQUIRED` impide cerrar sin autorización. Los fallos internos devuelven `INTERNAL_ERROR` sin SQL o trazas. Consulta las [garantías de reintento](retries.md): ante transporte incierto conserva clave y argumentos, sin incrementar ciegamente la versión.

El SDK responde los errores de protocolo/esquema según MCP. Antes del transporte, el acceso puede responder HTTP 401, 403, 429 o 503; un miembro desconocido responde 400. JSON malformado, tipo de contenido incorrecto y cuerpo demasiado grande responden 400, 415 y 413 respectivamente. Todas las respuestas MCP llevan `Cache-Control: no-store`.

## Evidencia y reproducción

`npm run check` ejecuta descubrimiento, las catorce herramientas y las dos de capturas con SDK cliente/servidor 2.4.0 sobre Worker/D1 emulado, en modo legacy y `2026-07-28`. Comprueba lectura cruzada HTTP/MCP, asignación, comentarios, PR, revisión, esquemas inválidos, límites, reintentos, conflictos y rollback de un fallo de auditoría. El Host rechazado se prueba directamente en la frontera porque el harness reescribe esa cabecera.

Para medir catálogo y respuestas recibidos por el SDK, instala también el entorno Python del [experimento B0](../experiments/b0/README.md) y ejecuta:

```sh
npm run mcp:measure -- --check
```

Sin argumentos imprime una medición nueva. `--write` actualiza el [informe versionado](benchmarks/b6-mcp-results.json); revisa su diff. `TASKI_PROXY_PYTHON` permite elegir otro ejecutable con las dependencias fijadas. El runner crea un D1 efímero con 20 tickets ficticios, fija el epoch de esa base para reproducir los cursores y nunca conecta con una instalación existente.

| Artefacto medido | Tokens proxy | Bytes UTF-8 | Presupuesto proxy |
| --- | --- | --- | --- |
| `tools/list` completo + instrucciones | 5142 | 20350 | 5200 |
| Resultado de listar 20 resúmenes | 808 | 2616 | 1600 |
| Recibo de crear/asignar | 65 | 206 | 200 |

El presupuesto del catálogo subió de 4000 a 4500 tokens al añadir Horizonte (tres herramientas). Sus esquemas de salida usan objetos anidados sueltos para no crecer más. Crear y renombrar tracks amplía `update_area` con `label` y `create: true` en lugar de añadir una herramienta. Subió de 4500 a 4800 con el [calendario](calendario.md): `due` en `create_ticket` y `update_ticket` lleva una descripción del formato para que los agentes no envíen UTC, y `list_tickets` y `get_summary` ganan `dueFrom`, `dueTo`, `order: "due"`, `upcoming` y `overdue`. No se añadió ninguna herramienta. Subió de 4800 a 5200 con las [capturas en los tickets](#capturas-en-los-tickets): dos herramientas, porque `get_attachment` lista y devuelve en una sola, con descripciones cortas y la lista de adjuntos como objetos sueltos.

Se usa JSON canónico con claves ordenadas y `tiktoken==0.14.0/o200k_base`, incluyendo los envelopes `content`/`structuredContent` del resultado SDK. Se excluyen IDs JSON-RPC y cabeceras HTTP. El catálogo es el recibido de `tools/list`, con anotaciones y esquemas de salida, no una proyección del contrato B0. El informe incluye tamaños por herramienta; eso no demuestra qué definiciones carga un host con descubrimiento diferido.

Comprobado con Node 26.3.0, npm 11.16.0 y Python 3.14.8 en macOS ARM64. CI reproduce el informe con el Node fijado del proyecto. Las cifras son proxy de estos fixtures en legacy, no consumo del modelo, latencia o comparación con Linear. Consulta también las [mediciones de B6-02](mcp-intent.md). Los [informes de B6-03](verification/b6-agents.md) registran uso y descubrimiento expuestos por cada cliente, con sus límites; el gate comparativo de B6-04 conserva su evaluación propia según el [protocolo de benchmark](benchmarks/protocol.md).
