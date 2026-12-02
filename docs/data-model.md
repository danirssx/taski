# Persistencia e identificadores de B3

La migración `0002_tickets.sql` crea tickets, comentarios, actividad y recibos idempotentes, además de la identidad de la instalación. No incluye datos reales ni crea tickets por defecto. Aplicar con `npm run db:migrate`; el esquema de bootstrap de B1 sigue vigente.

`tickets.number` es un INTEGER PRIMARY KEY AUTOINCREMENT, asignado por SQLite/D1. El código generado combina el prefijo fijado para la instalación y ese número; nunca usa COUNT(*) ni un contador en memoria. `id` es otro identificador estable generado por la aplicación. La URL almacena su base original y código: renombrar, reasignar o convertir feedback no los cambia. Las transacciones fallidas no publican un código confirmado.

La migración `0008_ticket_deletion.sql` añade `tickets.deleted_at`. La operación de borrado marca esa fecha, avanza la versión y añade el evento y el recibo en un mismo batch. Las lecturas de tickets omiten filas eliminadas, incluidos accesos por ID o alias. Las filas y sus códigos se conservan para que la actividad siga siendo consultable.

La migración `0009_area_plans.sql` crea `area_plans` y `area_activity`. `area_plans` guarda por área configurada la prioridad (1–3), la fecha límite opcional, la versión y la última persona o agente que la cambió. En esa migración no guardaba rótulos; la 0012 los añade para crear y renombrar tracks. Un área sin fila equivale a prioridad 2, sin fecha y versión 0. Los triggers exigen versión 1 al insertar y versión+1 al actualizar, e impiden borrar planes.

La migración `0011_track_states.sql` añade `area_plans.state` (`active`, `archived` o `deleted`). Archivar o eliminar avanza la versión del plan y queda en `area_activity`. Al eliminar, el mismo batch inserta un evento por ticket y mueve los tickets activos al track elegido; los tickets ya eliminados no se modifican.

La migración `0012_track_labels.sql` añade `area_plans.label`, de 1 a 64 caracteres o `NULL`. Una fila cuyo `area_id` no está en la configuración y tiene `label` es un track creado en Taski. En un área configurada, un `label` no nulo sustituye al rótulo de la configuración. Una fila sin `label` de un área que ya no está en la configuración se ignora, como antes. Los tracks creados se ordenan por su primer evento en `area_activity`. Sus filas tampoco se borran: un track eliminado conserva su ID para mantener el historial. Ver [crear y renombrar tracks](api.md#crear-y-renombrar-tracks).

La migración `0013_ticket_due.sql` añade `tickets.due`, la [fecha de entrega](api.md#fecha-de-entrega) en la hora local de la instalación: `YYYY-MM-DD` o `YYYY-MM-DDTHH:MM`, o `NULL`. Un `CHECK` rechaza fechas inexistentes, horas fuera de 00:00–23:59 y otras longitudes, también si se escribe fuera de la aplicación. El índice parcial `tickets_due` cubre los tickets visibles con fecha; como el texto se ordena igual que las fechas, el calendario selecciona días completos comparando cadenas.

La migración `0014_calendar_feeds.sql` crea `calendar_feeds` para los [enlaces de suscripción](api.md#suscripción-al-calendario): `member_id`, `label`, `token_hash` (SHA-256 del token, único; el token no se guarda), `code_fingerprint` (huella del código del equipo vigente al crearlo), `created_at`, `last_used_at` (se actualiza como mucho una vez por hora) y `revoked_at`. Un enlace vale solo si no está revocado y su huella coincide con el código actual.

La migración `0010_horizon.sql` crea `horizon_docs` y `horizon_activity` para [Horizonte](horizonte.md). Cada documento guarda su título, estado, track opcional y bloques en un array JSON, con versión y borrado lógico. Los triggers exigen versión 1 al crear y versión+1 al editar, impiden borrar filas y hacen la actividad solo de alta.

La instalación vincula project.id/prefix al primer uso. Reutilizar la base con otro ID/prefijo produce conflicto, sin reescribir tickets. Un proyecto distinto usa otra base. Los rótulos y nombres siguen en configuración; los registros guardan IDs de referencia y snapshots de actor para mantener la atribución histórica.

Los índices cubren estado/fecha, responsable/estado, tipo, área, comentarios por versión y actividad por secuencia. Comentarios y actividad son append-only; no se habilitan edición/retirada en esta versión. Cada versión de ticket tiene un único evento. `mutation_receipts` reserva claves por actor/operación y conserva el resultado confirmado para reintentos. Sus garantías se implementan y prueban en los siguientes issues B3-02–04.

El guard de UPDATE exige version+1 y conserva identidad/código/URL/creador/fecha inicial. No constituye por sí solo una auditoría de escrituras administrativas externas: las mutaciones de aplicación se agrupan con comentarios y eventos en un batch D1 atómico. La API no expone acceso SQL.

Pruebas de esquema: creación concurrente con datos ficticios, códigos únicos, identidad conservada y rechazo de prefijos/borrado inválidos. Se ejecutan con D1 emulado mediante `npm test`, sin base remota.

## Rotación administrativa de prefijo

La migración `0004_ticket_key_aliases.sql` permite conservar las referencias al cambiar el prefijo de una instalación existente. Por ejemplo, si un administrador cambia `DEMO` a `STUDIO`, los enlaces antiguos como `/t/DEMO-001` abren el mismo ticket y la web pasa a `/t/STUDIO-001`. La API y MCP resuelven ambas claves. Los recibos de operaciones ya confirmadas se conservan, incluida su referencia original.

Aplica primero la migración y el Worker que consulta los aliases. Comprueba la identidad de la base antes de rotar. En una sola transacción D1 registra las claves antiguas en `ticket_key_aliases`, retira temporalmente `tickets_update_guard`, cambia el prefijo de los tickets y de `project_identity`, y restaura el mismo guard. Después publica el prefijo nuevo en la configuración, con `configVersion` incrementada. Durante el cambio, el guard de identidad puede devolver 409 hasta que coincidan base y configuración. Verifica lectura desde ambas claves, numeración, historial y creación bajo el prefijo nuevo.
