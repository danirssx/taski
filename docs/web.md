# Lista conectada B7-01

B7-01 está integrado: lista y captura conectadas al cliente HTTP, con sesión por cookie. B6-04 conserva por separado su benchmark pendiente; la web no afirma ventajas comparativas. B7-02 incorpora panel editable y navegación por enlaces.

## Arranque local

Configura `.dev.vars` siguiendo [acceso](access.md), aplica `npm run db:migrate` y arranca `npm run dev` en un terminal. En otro ejecuta `npm run app` y abre `http://127.0.0.1:5174`. Selecciona persona e introduce el código de tu instalación. Solo la cookie HttpOnly conserva la sesión; el código no se guarda en localStorage ni en el bundle.

El servidor Vite local reenvía `/api` al Worker de 8787. Reescribe únicamente el Origin exacto de su interfaz local; conserva otros orígenes para que el Worker los rechace. Es una composición de desarrollo: no configura CORS público ni despliega assets. El Worker sigue sirviendo API/MCP y salud; `dist/app` contiene el nuevo bundle y `dist/web` conserva el preview de componentes.

## Resumen

En escritorio, Taski abre en **Resumen**: un recap para ver en segundos cómo va el proyecto. Quien tiene Feedback como vista inicial y el teléfono siguen abriendo en Feedback; Resumen está en la navegación. Al recargar, la pestaña conserva la vista que elegiste.

- **Lo que toca ahora** reúne los tracks vencidos o en riesgo con lo que falta y su siguiente paso, las tareas que esperan revisión y el feedback sin marcar como hecho. Cada aviso abre su track, Por revisar o Feedback.
- **Cifras**: avance total, tareas cerradas en los últimos 7 días, tracks vencidos o en riesgo y próxima entrega.
- **Tracks**: cada track con prioridad, fecha límite, días restantes, barra de progreso (terminado, por revisar y por hacer) y estado: Vencido, En riesgo, En camino o Sin fecha. **Prioridad** o **Fecha límite** cambia el orden y la elección se guarda en el navegador. El nombre abre las tareas del track y **Siguiente** abre la tarea en el panel.
- **Así sale en Telegram** muestra el texto con barras. **Copiar para Telegram** lo copia como texto plano, con el mismo formato de barras (`▓▓▓░░░░░░░ 30 % · 3/10`) y marcadores (`⚠️`, `▶`) que los avisos del equipo.
- **Cerrado en los últimos 7 días** lista las últimas tareas terminadas.

### Tracks

La barra lateral lista los tracks por prioridad y fecha, con una mini barra y su porcentaje. Pulsa un track, o su número del 1 al 9 en el teclado, para abrir su vista. Las teclas no actúan mientras escribes en un campo ni con un diálogo abierto. En el teléfono, abre los tracks desde Resumen.

La vista de un track tiene su propia dirección, por ejemplo `/track/web`, que se puede recargar o compartir con el equipo. Incluye:

- una fila de chips para saltar a otro track y **← Resumen** para volver;
- el estado con una frase, por ejemplo "En riesgo · quedan 3 por hacer y 4 días", y el nombre, la prioridad y la fecha editables;
- la barra grande con terminadas, por revisar, por hacer y total;
- la captura en una línea: la tarea se crea en ese track;
- las tareas del track por estado, con Terminado plegado.

### Archivar o eliminar un track

El menú **⋯** de cada track tiene dos acciones. Está en el Resumen, en la vista del track y en el encabezado de su área en **Por área**.

- **Archivar track**: el track sale del Resumen, de la barra lateral, de ⌘K y de los selectores, pero **sus tickets siguen dentro**. El aviso ofrece **Deshacer**. Los archivados aparecen al final de Tracks, en **Tracks archivados**, para abrirlos o restaurarlos. En **Todo el equipo**, sus tickets quedan plegados bajo el nombre del track con la etiqueta Archivado.
- **Eliminar track…**: para tracks creados por error. Elige a qué track mover sus tareas y su feedback y pulsa **Eliminar y mover**; así no se pierde ningún ticket. Eliminar no se puede deshacer desde la web.

Solo una persona puede archivar o eliminar, y el track predeterminado no tiene este menú. Ver [la API](api.md#archivar-y-eliminar-tracks).

### Crear y renombrar un track

Pulsa **Nuevo track** debajo de la lista de tracks de la barra lateral, o junto al título Tracks del Resumen (así también en el teléfono). Escribe el nombre: el ID se genera a partir de él y se puede editar antes de crear. Por ejemplo, "Pagos de diciembre" propone `pagos-de-diciembre`. El ID aparece en el enlace del track y no cambia después. Si ya existe un track con ese ID, también uno eliminado, Taski pide elegir otro. Al crear, se abre la vista del nuevo track.

Para renombrar un track, ábrelo, pulsa **Editar** y cambia **Nombre** junto con la prioridad y la fecha. Los tracks que crea un agente por MCP aparecen al cambiar de vista, pulsar **Actualizar** en el Resumen o recargar la página, sin cambiar la configuración ni volver a desplegar: la web lee la lista de tracks de la [API](api.md#crear-y-renombrar-tracks).

### Ir a…

Pulsa ⌘K en Mac o Ctrl+K en otros sistemas, o **Buscar o ir a…** en la barra lateral (el icono de búsqueda en el teléfono). Escribe parte del nombre de un track, un código como `DEMO-018` o palabras del título. Los tracks se filtran al instante y sin importar tildes. Las tareas y el feedback se buscan en todo el proyecto. Muévete con ↑ y ↓ y pulsa Enter para abrir; Escape cierra y devuelve el foco a donde estabas. Por ejemplo, ⌘K, "pag" y Enter abre el track Pagos.

Al abrir una tarea, el panel usa su enlace `/t/…`; al cerrarlo con Escape vuelves al track. **Atrás** del navegador vuelve al track anterior. Por ejemplo, pulsa `2`, escribe "Conciliar transferencias" en la captura y pulsa Enter: la tarea queda en ese track y su barra se actualiza.

Las cifras salen del [resumen del servidor](api.md#resumen-del-proyecto) y no dependen de las páginas cargadas. **Actualizar** vuelve a consultarlo; también se actualiza al guardar o eliminar desde el panel. Por ejemplo, marca un track como P1 con fecha en tres días y deja una de sus cuatro tareas pendientes: aparecerá En riesgo en **Lo que toca ahora**.

## Horizonte

**Horizonte**, en la navegación, guarda lo que el proyecto hará más adelante: ideas, investigaciones y auditorías que todavía no son tareas. Ver el [plan](horizonte.md).

- **Crear**: escribe un título, elige una plantilla (En blanco, Idea o Investigación) y pulsa **Crear**.
- **Importar Markdown**: pega una nota o elige un archivo `.md`, por ejemplo del vault. Un `# Título` al principio se usa como título. Las tablas, las listas anidadas y las tareas se conservan.
- **Lista**: los documentos se agrupan por estado (Explorando, Planificado, Idea y Archivado, que aparece plegado). Cada tarjeta muestra un extracto, el track, las tareas hechas y quién editó por última vez. **Track** filtra la lista.

Un documento tiene dirección propia, `/horizonte/<id>`, que se puede recargar o compartir. Se abre en **Leer**, con negritas, enlaces y tablas, salvo que esté vacío; entonces abre en **Editar**. En Editar:

- escribe `/` en una línea para elegir el tipo de bloque;
- o usa los atajos `#`, `##`, `###`, `-`, `1.`, `[]`, `>`, ```` ``` ```` y `---`;
- Enter crea el bloque siguiente;
- Backspace al principio de un bloque lo convierte en texto o lo une al anterior;
- Tab y Mayús+Tab cambian la sangría de las listas;
- en código y tablas, Enter añade una línea.

Los cambios se guardan solos con la versión que abriste; el estado de guardado aparece arriba. Si se pierde la respuesta, Taski reintenta el mismo cambio. Si otra persona o un agente guardó antes, conservas tu texto y eliges **Guardar mi versión encima** o **Descartar mis cambios**. **Copiar Markdown** copia el documento entero y **Eliminar** lo quita tras confirmar; el historial se conserva. Los documentos también aparecen en [Ir a…](#ir-a) al buscar por título.

## Calendario

**Calendario**, en la navegación o al escribir "cal" en [Ir a…](#ir-a), muestra las tareas con [fecha de entrega](#fecha-de-entrega) y las fechas meta de los tracks. Su dirección es `/calendario?vista=mes|semana|agenda&fecha=YYYY-MM-DD`; se puede recargar y compartir, y **Atrás** vuelve a la vista anterior. "Hoy" es el de la [zona horaria de la instalación](configuration.md#campos-del-esquema-1), no el del dispositivo. Ver el [plan](calendario.md).

- **Mes** (inicial en escritorio): seis semanas desde el lunes. Cada día muestra hasta tres entradas con su hora, el código del track (por ejemplo `WEB`) y el título; las fechas meta llevan ◆ y borde discontinuo, las atrasadas van en rojo y las terminadas, tachadas. A la derecha, el día seleccionado con el track de cada entrada, **Atrasado · N** y **Fechas meta de tracks**.
- **Semana**: una fila **Todo el día** y debajo las entradas con hora, en orden.
- **Agenda** (inicial en el teléfono): **Atrasado**, **Hoy**, **Esta semana** y **Más adelante**, con el botón **Nueva tarea** abajo a la derecha.
- **Tracks visibles**: cada track tiene un color fijo según su orden, siempre junto a su nombre. Pulsar un track lo oculta; la elección se guarda en este navegador. **Mostrar todos** la deshace.

Un clic en una tarea abre su panel; en una fecha meta, la vista del track. Para cambiar una fecha:

- **Arrastra** la entrada a otro día; en pantallas táctiles, mantenla pulsada un momento antes de moverla. Conserva la hora: una entrega del jueves a las 10:00 pasa al viernes a las 10:00. El aviso «… pasó al viernes 4 dic, 10:00» ofrece **Deshacer**.
- Con el teclado, enfoca la entrada en el panel del día y pulsa **Alt + ←/→** para moverla un día o **Alt + ↑/↓** para una semana.
- **Cambiar fecha…** abre un selector de fecha y hora, con **Quitar fecha**. En la agenda el botón se llama **Fecha…**.

Cada cambio usa la versión que se ve en pantalla. Si otra persona o un agente cambió la tarea mientras la movías, vuelve a su sitio, el calendario se recarga y el aviso dice «… cambió mientras lo movías».

**Nueva tarea** (o **Nueva tarea el 4 dic** en el panel del día) pide título, track y una hora opcional, y crea la tarea en el día seleccionado. Solo ofrece tracks activos; si alguien archivó el track mientras tanto, pide elegir otro.

**Suscribirse** abre **Ver Taski en tu calendario**. Escribe un nombre como "iPhone" y pulsa **Crear enlace**: el enlace nuevo aparece **una sola vez**, con **Copiar**, **Abrir en Apple Calendar** y **Añadir a Google Calendar**. El calendario del dispositivo recibe tus tareas con fecha y las fechas meta de 7 días atrás a 60 adelante, y las actualiza solo. **Enlaces activos** muestra cada enlace por nombre con su último uso; **Revocar** lo corta de inmediato. Cambiar el código del equipo los revoca todos. Ver la [API de suscripción](api.md#suscripción-al-calendario).

Atajos con el foco fuera de un campo de texto: `T` hoy, `M`, `S` y `A` cambian de vista, las flechas recorren los días (Inicio y Fin van al principio y al final de la semana; RePág y AvPág, al mes anterior y al siguiente), Enter lleva al panel del día y `N` crea una tarea en el día enfocado. El calendario se vuelve a consultar al volver a la pestaña; si nada cambió, el servidor responde 304 y no se descarga de nuevo.

## Espacio de trabajo

La app conectada sigue la [dirección visual v3](design-direction.md). La navegación usa una barra lateral en escritorio y pestañas en móvil. La búsqueda y el filtro comparten una barra y la captura de tareas se hace en una línea. Por defecto, las áreas de la instalación aparecen como secciones con su cantidad de entradas cargadas y cada fila muestra su estado. **Agrupar por** permite cambiar a secciones por estado. **Terminado** empieza plegado en ambas vistas. El detalle abre a la derecha en escritorio y ocupa la pantalla en móvil.

En **Por área**, el encabezado de cada área muestra su prioridad (P1 alta, P2 media, P3 baja) y la fecha en que debe estar listo el track. Pulsa **Editar**, elige la prioridad y la fecha **Listo antes de** y pulsa **Guardar**. Deja la fecha vacía para quitarla. Por ejemplo, marca Web como P1 con fecha 5 de diciembre y el encabezado mostrará "P1 · Listo antes del 5 dic". Si otra persona cambió el track mientras editabas, Taski muestra los valores actuales y pide guardar de nuevo. Si se pierde la respuesta, **Reintentar** envía el mismo cambio. Consulta los [tracks en la API](api.md#tracks-prioridad-y-fecha).

Usa **Lista** o **Tarjetas** en la barra del espacio de trabajo. Por ejemplo, filtra por Web y elige **Por estado** para revisar esa área por etapa. Las tarjetas muestran dos columnas cuando hay espacio y una en móvil o con el panel abierto en un espacio estrecho. Puedes abrir un ticket desde toda su fila o tarjeta. El enlace al PR sigue abriendo el PR. La presentación y el agrupamiento se guardan en el navegador y cambiar cualquiera conserva la búsqueda, el filtro y el detalle abierto.

## Uso y límites

Las vistas consultan la API en páginas de 20 entradas y muestran las más recientes primero dentro de cada grupo. La fecha es la de creación. **Cargar más** permanece disponible al pie mientras el servidor tenga otra página. Cada área o estado muestra hasta diez entradas al inicio. **Ver más** amplía ese grupo entre los tickets ya cargados. Por ejemplo, filtra por Web, pulsa **Cargar más** para traer otra página y luego **Ver más de Web** para desplegarla. Cambiar filtros descarta páginas anteriores. Si otra persona guarda un cambio justo mientras se lee la primera página, Taski la vuelve a pedir en lugar de mostrar un error. La búsqueda por código o título se limita a las páginas cargadas y muestra todas sus coincidencias. Para buscar en todo el proyecto, usa [Ir a…](#ir-a). **Actualizar lista** vuelve a consultar el servidor.

Escribe un título y pulsa **Añadir** o Enter para crear. La lista se actualiza y se abre el detalle recuperado del servidor después del recibo de creación. El panel permite editar los campos principales, con descripción completa y cinco comentarios recientes. No se representa una escritura como guardada antes de confirmar la respuesta.

Ante una respuesta perdida, se conserva texto y solicitud, bloqueando la modificación del título hasta reintentar con la misma clave de idempotencia. Un error HTTP explícito de validación permite corregir el texto. Una sesión vencida vuelve al acceso. Salir revoca la cookie en servidor. Los datos compartidos proceden de la API, sin base de tickets en localStorage. La selección de persona sigue siendo identidad declarada, según B4.

## Comprobaciones

`npm run check` comprueba cliente, tipos y bundles de preview y aplicación. `npm run test:ui` incluye pruebas de filtros y recuperación de una respuesta de creación perdida usando respuestas HTTP controladas en navegador; además ejecuta un recorrido real navegador → proxy Vite → Worker/D1 efímero con 24 tareas ficticias. Verifica código incorrecto/correcto, cookie HttpOnly, paginación, filtros, recarga, revocación de sesión y una respuesta perdida después de confirmar una creación en D1: el reintento y la lectura paginada posterior confirman una sola tarea. La [guía de Cloudflare](deployment/cloudflare.md) registra el ensayo remoto.

Playwright inicia el [servidor de fixtures](../scripts/serve-browser-fixture.mjs) en 8787 y ambos Vite; esos puertos deben estar libres. El harness usa almacenamiento temporal y exige el preset demo; no abre la D1 de desarrollo ni modifica `.dev.vars`. Al terminar se cierran los servidores.

## Conectar MCP desde el encabezado

Entra a Taski y pulsa **Conectar MCP** debajo de la navegación. La guía muestra el endpoint de la instalación y el ID del miembro que seleccionaste. Elige **Codex**, **Claude Code** o **Gemini CLI** y copia la configuración al archivo indicado. Gemini usa `httpUrl` y requiere abrir el proyecto como carpeta de confianza.

Carga el código compartido en `TASKI_CODE` en la terminal que abre el cliente. La guía incluye un comando para Bash o Zsh que lee el código sin mostrarlo. Las configuraciones usan la referencia a esa variable. Para comprobar, pide al cliente que ejecute `get_project` y te diga el nombre del proyecto. Después puedes pedirle que liste tus tickets pendientes.

Consulta los recorridos y el diagnóstico de [Codex](mcp/codex.md) y [Claude Code](mcp/claude-code.md).

## Panel y enlaces B7-02

El enlace `/t/DEMO-003` es un ejemplo ficticio: abre el detalle después de entrar y funciona al recargar con Vite. Copiar enlace usa el origen de la web. Abrir otra tarea y Atrás recupera el borrador de cada tarea; Escape cierra y vuelve a la lista. Los borradores viven solo en memoria de la pestaña, se eliminan al salir y la recarga avisa si quedan cambios. Confirmar salir de la página descarta esos borradores.

Para quitar una tarea o feedback, abre su detalle y pulsa **Eliminar** junto a **Copiar enlace**. Confirma tras revisar el título. La lista se actualiza y el enlace, los comentarios y los adjuntos dejan de estar disponibles en el detalle. Taski conserva el registro de auditoría.

Título, descripción, responsable, estado y área se guardan con la versión consultada; solo se envían los campos editados. Los errores conservan el texto y los reintentos inciertos mantienen la misma solicitud. Un conflicto exige consultar la versión actual y revisar antes de volver a guardar; los campos que no editaste reciben los cambios del servidor. Actualizar detalle pide confirmación antes de descartar un borrador. En escritorio el panel permite seguir usando la lista; en móvil conserva el diálogo completo con Escape y control del foco.

### Fecha de entrega

En el detalle de una tarea, **Entrega** tiene una fecha y una hora opcional. Sin hora, vence todo el día; con hora, a esa hora local de la instalación. **Quitar fecha** la borra y la tarea sale del calendario. Se guarda con **Guardar cambios**, con la misma versión y los mismos conflictos que los demás campos: si otra persona cambió la tarea, **Consultar versión actual y conservar borrador** mantiene la fecha que elegiste. Por ejemplo, elige el 4 de diciembre a las 10:00 y guarda: la fila muestra «vence 4 dic, 10:00». Si el día ya pasó y la tarea no está terminada, la fila dice «venció» en rojo. Ver el [plan del calendario](calendario.md).

## Conversación y auditoría B7-03

El panel permite comentar y consultar comentarios anteriores de cinco en cinco. La actividad se pagina de diez en diez e identifica persona/agente, canal, fecha y valores antes/después. Actualizar actividad vuelve a consultar el historial; no hay push. Resaltar/quitar resaltado guarda un cambio auditado y no altera el estado de la tarea. La lista muestra subrayado e icono de resaltado con etiqueta accesible.

Los comentarios no enviados se conservan al cambiar de tarea dentro de la pestaña y se avisa al salir de la página. Los reintentos inciertos conservan la solicitud. Si otra persona cambió la versión, se consulta la actual sin enviar automáticamente el comentario: el texto permanece para revisar y reenviar. Las ediciones pendientes conservan por separado sus campos y versiones.

Mientras se confirma un comentario o un resaltado, el panel pausa **Guardar cambios** y **Convertir en tarea**. Por ejemplo, después de comentar un feedback, puedes convertirlo en cuanto se habilite el botón.

## Temas y dispositivos B7-04

El selector Tema ofrece Claro/Oscuro/Sistema y conserva la elección. La [matriz de verificación](verification/b7-accessibility.md) distingue motores automatizados de Safari/iPhone físico confirmado por el equipo. Los controles móviles principales tienen altura mínima de 44 píxeles; panel, foco, etiquetas y mensajes no dependen solo del color.


## Compartir feedback B8-01

En móvil se abre Feedback al entrar. También es la vista inicial de quienes tienen esa preferencia en la configuración, incluso desde escritorio. Las demás vistas siguen disponibles para todo el equipo.

1. En **Feedback**, pulsa **Nuevo feedback** en el teléfono para abrir el editor. Escribe una frase en **¿Qué quieres compartir?**, usa **Añadir detalles** si necesitas contexto y pulsa **Enviar feedback**. El aporte se guarda en el área predeterminada del proyecto y se abre su detalle. En escritorio el editor está a la vista.
2. Usa **Copiar enlace** para enviárselo a otra persona del equipo. La conversación está debajo del aporte. Para responder, escribe en **Comentario** y pulsa **Enviar comentario**.
3. Abre **Gestionar feedback** para cambiar el área, resaltar, revisar actividad o **Convertir en tarea**. La conversión conserva el área guardada, el enlace, el autor, la conversación y el historial.

Cada aporte tiene una casilla **Hecho**. Márcala cuando el feedback esté atendido y desmárcala para reabrirlo. El cambio guarda el estado Terminado o Pendiente con la versión consultada y queda en la actividad con la persona que lo hizo. La casilla cambia solo cuando el servidor confirma. Si la respuesta se pierde, vuelve a pulsarla: el reintento usa la misma solicitud. Los agentes no pueden marcar feedback como hecho, igual que con las tareas.

Usa **Abiertos**, **Hechos** o **Todos** encima de la lista. Abiertos es la opción inicial y la elección se guarda en el navegador. Por ejemplo, marca un aporte en Abiertos, pasa a Hechos para verlo tachado y desmárcalo allí si necesitas reabrirlo.

La lista de Feedback muestra los aportes más recientes primero. **Ver más** amplía la lista y **Cargar más** trae la siguiente página cuando está disponible. Los filtros, grupos y tarjetas se usan desde las vistas de trabajo.

En móvil, toca tu nombre en el encabezado para cambiar el tema o salir. **Conectar MCP** queda debajo de las pestañas. Si cierras el editor de Feedback, el borrador permanece mientras sigas en la misma sesión y pestaña.

La interfaz usa el tipo y el autor que devuelve la API. Feedback y tareas comparten los mismos permisos. La prueba de navegador cubre captura móvil, apertura desde otra sesión, comentario y conversión con Worker/D1 efímero.

[Captura móvil con datos ficticios](verification/b8-feedback-mobile.png) y [detalle en escritorio](verification/b8-feedback-desktop.png).

Para pruebas en dispositivos y con participantes, arranca la [demo temporal en la red local](verification/b7-accessibility.md#repetir-en-un-iphone-físico) y sigue el [recorrido de feedback](verification/b8-feedback.md).

Al crear Feedback puedes pulsar **Adjuntar imagen** o **Grabar audio**. Detén la grabación para escucharla antes de enviar y usa **Quitar** si deseas descartarla. Si la subida falla después de crear el feedback, reintenta desde el mismo formulario.

## Adjuntar imágenes

Con el [almacenamiento de adjuntos](attachments.md) habilitado, abre un feedback o una tarea guardados y pulsa **Adjuntar imagen**. Selecciona un JPEG, PNG o WebP de hasta 5 MiB y pulsa **Subir imagen**. Desde el detalle puedes abrir el original o retirar las imágenes que subiste.

## Enlace manual a un PR B9-01

Pega un enlace HTTPS en **Enlace al PR** y pulsa **Guardar cambios**. Puedes cambiar de estado en la misma edición. La fila y el detalle muestran el enlace confirmado. Para sustituirlo, edita el campo. Para retirarlo, déjalo vacío y guarda. La actividad muestra el valor anterior, el nuevo y el autor.

Taski almacena una referencia manual. El estado de la tarea se edita desde Taski y los checks y el merge se consultan desde el enlace en GitHub.
