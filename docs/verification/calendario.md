# Calendario · Verificación C6

Cierre del [plan del calendario](../calendario.md) con datos ficticios sobre Worker/D1 efímero. El recorrido de navegador está en [`tests/ui/calendar.spec.mjs`](../../tests/ui/calendar.spec.mjs) y se ejecuta dentro de `npx playwright test`, en Chromium y WebKit.

## Recorrido

1. **Mes con datos**: una tarea con entrega hoy a las 10:00 aparece en la celda de hoy como «10:00 WEB · …». Una tarea de hace tres días aparece en **Atrasado · N** con el nombre de su track.
2. **Filtros**: ocultar Web quita sus tareas. El filtro sigue tras recargar, y **Mostrar todos** lo deshace.
3. **Teclado**:
   - ⌘K con "cal" abre el calendario;
   - → mueve el foco y la dirección (`fecha=`) al día siguiente;
   - `N` crea una tarea en ese día con hora 09:30 (`list_tickets` con `dueFrom`/`dueTo` la devuelve con `due` exacto);
   - `T` vuelve a hoy, `S` y `A` cambian de vista y **Atrás** vuelve a la semana.
4. **Arrastrar en la semana**:
   - la tarea de las 10:00 pasa a otro día y sigue a las 10:00;
   - el aviso dice «… pasó al …, 10:00» y **Deshacer** la devuelve.
5. **Conflicto**: otra edición cambia la tarea mientras la página conserva la versión anterior. Al arrastrarla, vuelve a su sitio, aparece «… cambió mientras lo movías» y se muestra el título nuevo. La fecha guardada no cambia.
6. **Alt + →** en el panel del día mueve la tarea un día.
7. **iPhone de 390 px en tema oscuro**:
   - la agenda es la vista inicial;
   - no hay scroll horizontal y los botones miden al menos 44 px;
   - **Fecha…** cambia la fecha con un toque y conserva la hora.
8. **Fecha meta**:
   - aparece con ◆ y borde discontinuo;
   - al arrastrarla se envía `update_area` con `expectedVersion` y `targetDate`;
   - un clic abre el track.

   Esta prueba simula la API para no cambiar los tracks que comparten otras pruebas.
9. **Suscribirse**:
   - crea un enlace `webcal://…/feeds/<token>.ics` que se muestra una vez;
   - **Abrir en Apple Calendar** y **Añadir a Google Calendar** apuntan a ese enlace;
   - el ICS responde 200;
   - **Revocar** lo quita de **Enlaces activos** y el enlace pasa a 404;
   - al cerrar, el foco vuelve a **Suscribirse**.

Cada prueba borra las tareas que creó, para no desplazar las listas que comprueban otras pruebas.

![Mes con una entrega de hoy, el panel del día y Atrasado](calendar-month.png)

![Agenda en un iPhone con tema oscuro](calendar-agenda-iphone.png)

El arrastre táctil (mantener pulsado y mover) no se automatiza: Playwright no genera esa secuencia de eventos táctiles en WebKit. Se comprueba a mano en un iPhone al desplegar.

## Cobertura del núcleo

| Prueba | Qué comprueba |
| --- | --- |
| `tests/calendar-rules.test.mjs` | Formato de `due` y bisiestos, semanas desde el lunes, cuadrícula de 42 días, rangos inválidos y de 92 días, orden de un día, borde de zona horaria de Caracas y tracks archivados o eliminados. |
| `tests/calendar.test.mjs` | Worker/D1 con `America/Caracas`: validación, auditoría y `CHECK` de `due`, calendario y atrasados, ETag/304, tracks archivados y eliminados, `list_tickets` por rango y el recorrido MCP crear → leer → reprogramar → quitar. |
| `tests/calendar-web.test.mjs` | Fechas de la web (meses que se recortan, rango de la agenda, textos) y teclas de la cuadrícula. |
| `tests/ics.test.mjs` | Escape de texto, plegado a 75 octetos sin partir caracteres, hora local → UTC con cambios de horario y serialización completa. |
| `tests/calendar-feeds.test.mjs` | Enlaces solo con sesión web, URL mostrada una vez y solo su hash guardado, ventana −7/+60, UTC y fechas, 304, JSON, 404 para enlaces desconocidos, revocados o de otro código, y límite de 10 por persona. |
| `tests/hosted-runtime.test.mjs` | El Worker alojado sirve `/calendario` y responde 404 en `/calendario/semana`. |

## Despliegue

1. Respaldar la base D1 de la instalación.
2. Aplicar las migraciones remotas `0013_ticket_due.sql` y `0014_calendar_feeds.sql` **antes** de publicar el Worker. El código nuevo lee `tickets.due` y `calendar_feeds`.
3. Añadir `"/calendario"` a `assets.run_worker_first` en la configuración privada y publicar.
4. Comprobar a mano:
   - en un iPhone, la agenda, la vista Mes y un arrastre con pulsación larga;
   - en Apple Calendar y en Google Calendar, una suscripción real;
   - una tarea con hora aparece a su hora local;
   - revocar el enlace deja de actualizarlo.

   Google puede tardar horas en refrescar un calendario suscrito.
