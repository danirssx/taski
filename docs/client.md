# Cliente TypeScript

`src/client/index.ts` es un cliente sin React, DOM, Cloudflare o dependencias de terceros. Usa tipos públicos en `src/contracts/api.ts` y un transporte fetch opcional. Su tsconfig separado compila sin tipos de navegador/Node/plataforma, además del check de fronteras. La web, Node o un Worker pueden aportar fetch. Los clientes en otros lenguajes pueden usar el contrato HTTP/OpenAPI directamente.

```ts
import { TaskiClient } from "./src/client/index.ts";

const client = new TaskiClient({ baseUrl: "http://127.0.0.1:8787" });
// En navegador usa la cookie HttpOnly de una sesión ya iniciada.
const project = await client.getProject();
const page = await client.listTickets();
const ticket = await client.getTicket(page.items[0]!.key); // work por defecto
```

Para agentes o scripts, construye el cliente con `code`, `memberId` y `clientName` desde el entorno local, nunca desde archivos compartidos. No incluye código en URL, errores o serialización del cliente. `fetch` inyectable permite pruebas y hosts sin fetch global. El cliente no almacena código en localStorage.

Métodos: getProject, listTickets, getTicket, createTicket, updateTicket, addComment, listActivity y linkPullRequest; más accessOptions/login/changeMember/logout para sesiones web. login envía el código y no lo retiene; la cookie queda a cargo del navegador. Node no mantiene cookie jar automáticamente: para scripts se recomienda acceso por cabeceras o un transporte que lo gestione explícitamente.

`listHorizon`, `getHorizon` (bloques), `getHorizonMarkdown`, `createHorizon`, `updateHorizon` y `deleteHorizon` trabajan con [Horizonte](api.md#horizonte). `client.getSummary()` devuelve el [resumen del proyecto](api.md#resumen-del-proyecto) y `client.getSummaryText()` su texto con barras. `client.listAreas()` devuelve todos los [tracks](api.md#tracks-prioridad-y-fecha) y `client.updateArea(areaId, { expectedVersion, idempotencyKey, priority, targetDate, label })` cambia su plan o su nombre. Con un ID nuevo, `create: true`, `expectedVersion: 0` y `label`, [crea el track](api.md#crear-y-renombrar-tracks), por ejemplo `client.updateArea("pagos", { create: true, expectedVersion: 0, idempotencyKey: "crear-pagos-001", label: "Pagos" })`.

`createTicket` y `updateTicket` aceptan `due` ([fecha de entrega](api.md#fecha-de-entrega)) y `listTickets({ dueFrom, dueTo, order: "due" })` lista un rango de días. `client.getCalendar({ from, to }, etag)` lee el [calendario](api.md#calendario): devuelve `{ notModified: false, etag, calendar }` o, si envías el último `etag` y nada cambió, `{ notModified: true, etag }` sin volver a descargarlo. Con una sesión web, `listCalendarFeeds()`, `createCalendarFeed("iPhone")` y `revokeCalendarFeed(id)` gestionan los [enlaces de suscripción](api.md#suscripción-al-calendario); con el código de un agente responden `ACCESS_DENIED`.

```ts
const week = await client.getCalendar({ from: "2026-11-30", to: "2026-12-06" });
const again = await client.getCalendar({ from: "2026-11-30", to: "2026-12-06" }, week.etag ?? undefined);
if (!again.notModified) console.log(again.calendar.items.length);
```

Desde una sesión web, `client.deleteTicket(key, { expectedVersion, idempotencyKey })` quita una tarea o feedback de las vistas activas y devuelve su recibo.

Para [imágenes adjuntas](attachments.md), usa `listAttachments`, `uploadAttachment`, `attachmentUrl` y `removeAttachment`. El cuerpo de `uploadAttachment` es un `Uint8Array`. Si inyectas un transporte `fetch`, proporciona también `fetchBytes` para las subidas y transmite los bytes directamente. El transporte nativo admite ambos formatos.

Las vistas son genéricas: getTicket(key) tiene los campos de trabajo, getTicket(key,{view:"full"}) añade identidad/fechas y summary los reduce. listTickets({view:"work"}) añade metadatos de UI. Consulta `omitted`, nextCursor y nextCommentsCursor; las páginas pueden continuarse solo con el cursor y el límite. getProject(knownVersion) evita retransmitir el catálogo de miembros cuando no cambió.

## Cambiar estado y dejar avance

```ts
await client.updateTicket(ticket.ticket.key, {
  expectedVersion: ticket.ticket.version,
  idempotencyKey: "avance-001",
  changes: { status: "in_review" },
  comment: "Listo para revisar",
});
```

No hay reintentos automáticos ni incremento ciego de versiones. TaskiClientError conserva code/status; ante VERSION_CONFLICT relee y reconcilia. Ante pérdida de transporte conserva la misma clave y parámetros para consultar/reintentar el resultado, según [garantías de reintento](retries.md). [OpenAPI](api/openapi.json) describe entradas, salidas y seguridad; el servidor valida los datos y no se confía en los tipos del consumidor.

Las pruebas ejecutan el recorrido real contra Worker/D1 emulado, incluida asignación, comentario, PR y revisión; también comprueban que un error no dispara escrituras repetidas. La API comparte casos de uso con el [MCP de B6-01](mcp.md).
