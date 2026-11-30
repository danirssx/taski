# Acceso de equipo B4

El servidor valida un código compartido elegido por la instalación. Las personas seleccionan un miembro configurado; la identidad se registra como `self_selected`, no como cuenta individual verificada. No se incorporan OAuth ni invitaciones.

## Desarrollo local

1. Ejecuta `npm run db:migrate` para añadir las tablas de sesión/intentos.
2. Copia `.dev.vars.example` a `.dev.vars` y sustituye el código de ejemplo por el código local elegido.
3. Reinicia `npm run dev`. No hace falta código para `/health` o la vista de componentes; sí para crear una sesión y para las operaciones protegidas de los bloques siguientes.

`.dev.vars` está excluido de Git. En despliegue, TASKI_TEAM_ACCESS_CODE será un secreto del Worker. No se incluye en presets o variables VITE ni existe fallback de producción. Si no está configurado, el acceso responde CONFIGURATION_REQUIRED (503), sin revelar su valor. El ejemplo publicado es ficticio.

## Rutas disponibles

- GET `/api/v1/access`: nombre visible y miembros para el selector inicial, sin código, áreas o tickets. Esta información de presentación es pública para poder elegir persona antes de entrar.
- POST `/api/v1/session`, JSON `{code, memberId}`: valida código/miembro y devuelve cookie de sesión y miembro elegido.
- GET `/api/v1/session`: consulta la sesión elegida.
- PUT `/api/v1/session`, JSON `{memberId}` con cookie: cambia persona y rota/revoca la sesión anterior.
- DELETE `/api/v1/session`: revoca el token en servidor y elimina su cookie.

La cookie es HttpOnly, SameSite=Strict, Path=/ y Secure sobre HTTPS; en HTTP de loopback se permite desarrollo. Expira a los siete días. D1 conserva solo su hash y vencimiento; logout la revoca. Cambiar el código invalida sesiones anteriores. Miembros retirados de configuración no pueden seguir usando una sesión antigua.

Las escrituras de sesión exigen JSON y rechazan Origin distinto al del Worker. Hay límite simple de diez códigos fallidos por origen de red en una ventana de un minuto, con HTTP 429/Retry-After. Se almacena un bucket hash, no el código ni IP en texto. No pretende reemplazar identidad individual o un sistema avanzado de permisos.

El backend no registra el código en respuestas, actividad o errores. El bundle web de componentes no importa el adaptador de acceso. La API de tickets y el [MCP](mcp.md) usan esta frontera y el mismo núcleo.

## Cambiar el código en Cloudflare

1. En **Workers & Pages**, abre el Worker de tu instalación y entra a **Settings → Variables and Secrets**.
2. Edita el secreto `TASKI_TEAM_ACCESS_CODE`, introduce el código nuevo y publica el cambio. Si tu próximo despliegue usa `--secrets-file`, actualiza el mismo valor en el archivo privado de la instalación.
3. Entra a la web con el código nuevo y actualiza `TASKI_CODE` en las terminales que abren los clientes MCP. El cambio invalida las sesiones anteriores.

Desde una terminal autorizada también puedes usar `npm exec -- wrangler secret put TASKI_TEAM_ACCESS_CODE --config wrangler.deploy.local.jsonc`. Wrangler solicita el valor y despliega una versión con el secreto actualizado. Consulta la [guía de secretos de Cloudflare](https://developers.cloudflare.com/workers/configuration/secrets/).

## Agentes HTTP y MCP

La frontera común `TeamAccess.authenticate` acepta `Authorization: Bearer <código>` y `X-Taski-Member: <ID>`, más X-Taski-Client opcional (máximo 80 caracteres). Construye actor agent con canal http o mcp; una cookie de web construye person/web. El canal no otorga permisos y el actor nunca se toma del cuerpo del ticket. MCP exige cabeceras, sin convertir una cookie de persona en identidad de agente. Los adaptadores están disponibles en `/api/v1` y `/mcp`.

Cambiar el código invalida tanto sesiones antiguas como credenciales de agentes. No se coloca el código en URLs o argumentos de herramientas. Cliente y responsable del ticket siguen siendo datos separados del actor.

Si el mantenedor delega cerrar tickets concretos, puede configurar TASKI_AGENT_COMPLETION_GRANTS solo en servidor, con JSON como `{"reference":"encargo-001","members":{"alex":["DEMO-001"]}}`. Los miembros deben estar configurados y los códigos respetar el prefijo del proyecto; no se aceptan comodines ni grants por cabecera/cuerpo. El núcleo comprueba la lista al operar un ticket existente con destino `done` y la auditoría conserva la referencia de autorización, sin cambiar agentsCanComplete global. Esta opción no verifica identidad individual: cualquiera con el código compartido puede elegir una persona, tal como define el alcance inicial.

### Cierre por PR mergeado

Un agente también puede cerrar un ticket existente si su PR de GitHub está mergeado. Lo comprueba el servidor: el agente no puede declararlo. La regla se activa con dos valores del Worker, y si falta cualquiera de los dos todo sigue como antes:

- `TASKI_GITHUB_TOKEN` (secreto): un token de GitHub de solo lectura, con *Pull requests: Read* en los repositorios de la lista. Un *fine-grained token* limitado a esos repositorios es suficiente.
- `TASKI_MERGED_PR_COMPLETION`: JSON con los repositorios y las ramas base admitidas, por ejemplo `{"repos":["example-org/demo-app"],"baseBranches":["develop","main"]}`. Los repositorios van como `owner/repo` exacto (sin distinguir mayúsculas). Las ramas se comparan tal cual. No se aceptan comodines ni owners sin repositorio; si la lista es inválida, el cierre responde `CONFIGURATION_REQUIRED` y no cambia nada.

Al pedir `status: "done"`, el núcleo usa el `prUrl` del cambio o, si el cambio no lo trae, el del ticket. Solo admite `https://github.com/<owner>/<repo>/pull/<n>` de un repositorio de la lista; con cualquier otro no consulta GitHub. Después pide el PR a la API de GitHub, con un timeout de 5 s y sin seguir redirecciones, y acepta el cierre si `merged` es verdadero y la rama base está en la lista. Si algo falla, responde `REVIEW_REQUIRED` (HTTP 403, o `isError` en MCP) con el motivo en `message`, como «not merged (still open)», «merged into release, which is not in the server's base branch list» o «GitHub did not answer within 5 s», y no guarda cambios parciales. El token no aparece en respuestas, errores ni auditoría.

La auditoría guarda `actor.authorizationRef` como `github-pr:<owner>/<repo>#<n>` y, en `changes.completionAuthorization`, el PR, el repositorio, la rama base, el sha del merge, `mergedAt` y quién lo mergeó. El recibo incluye `completionAuthorization` en `changed`. No cambia `agentsCanComplete`, no afecta a las personas desde la web y crear un ticket directamente en `done` sigue exigiendo revisión. La [decisión](decisions/cierre-por-pr-mergeado.md) explica los límites: entre otros, Taski no comprueba que el PR corresponda a ese ticket.

Para activarlo en una instalación desplegada:

```sh
npm exec -- wrangler secret put TASKI_GITHUB_TOKEN --config wrangler.deploy.local.jsonc
npm exec -- wrangler secret put TASKI_MERGED_PR_COMPLETION --config wrangler.deploy.local.jsonc
```

Si tus despliegues usan `--secrets-file`, añade también ambos valores al archivo privado de secretos. En local, ponlos en `.dev.vars`.
