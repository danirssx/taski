# Cierre por PR mergeado

Decisión del 29 de noviembre de 2026, pedida por el mantenedor: cuando el PR de un ticket se mergea a la rama base del equipo, el agente puede marcar el ticket como `done`. Si el PR no se ha mergeado, el ticket se queda en `in_review`.

## Contexto

La [política de B0](b0.md#política-de-finalización-de-agentes) mantiene `agentsCanComplete: false`: un agente deja el trabajo en revisión y una persona lo cierra. Hasta ahora había dos excepciones. Una es el valor global, que cambia la regla para todos los tickets. La otra es `TASKI_AGENT_COMPLETION_GRANTS`, una lista fija de tickets concretos. Ninguna encaja con «cerrar cuando el PR está mergeado».

B0 también decidió no inferir el estado del PR en GitHub. Esta decisión es una excepción acotada: Taski solo consulta GitHub cuando un agente pide `done`. No sincroniza estados, no recibe webhooks y no cambia tickets por su cuenta.

## Decisión

Un actor `agent` puede pasar un ticket existente a `done` cuando se cumple todo esto:

1. El ticket, o el mismo cambio, tiene un `prUrl` con la forma `https://github.com/<owner>/<repo>/pull/<n>`.
2. `owner/repo` figura, con su nombre exacto, en la lista del servidor (`TASKI_MERGED_PR_COMPLETION`).
3. El servidor consulta la API REST de GitHub con su propio token (`TASKI_GITHUB_TOKEN`) y confirma tres cosas: que el PR pertenece a ese repositorio, que está `merged` y que se mergeó a una rama de la lista.

La comprobación vive en el núcleo como el puerto `MergedPullRequestVerifier` de `TicketService`, y se aplica igual por HTTP y por MCP. El adaptador `src/adapters/github/merged-pull-requests.ts` la implementa contra GitHub. Usa la misma vía que los grants: el núcleo solo pide la comprobación cuando ni la política global ni un grant autorizan el cierre. La autorización queda en `authorizationRef` del actor auditado, igual que la referencia de un grant.

## Alternativas descartadas

- **Activar `agentsCanComplete`.** Permitiría cerrar cualquier ticket sin pruebas.
- **Grants por ticket.** Exigen editar el secreto antes de cada cierre.
- **Confiar en un campo del cliente** (por ejemplo, «merged: true»). Un agente podría afirmarlo sin que fuera cierto.
- **Webhook de GitHub que cierre tickets.** Hace falta una ruta pública, un secreto de firma y una correspondencia entre PRs y tickets. Queda fuera del alcance de v0.1.
- **Un código de error nuevo (`PR_NOT_MERGED`).** Se mantiene `REVIEW_REQUIRED` (HTTP 403), que los clientes ya tratan como «déjalo en revisión». El motivo concreto va en `message`.

## Seguridad

- El token solo existe como secreto del Worker. No se lee de cabeceras ni del cuerpo, y no aparece en respuestas, errores ni auditoría. Basta con un token de solo lectura de pull requests para los repositorios de la lista.
- La regla está apagada si falta el token o la lista. Una lista inválida, o con comodines (`*` o un owner sin repositorio), responde `CONFIGURATION_REQUIRED` al intentar el cierre y no cambia nada.
- Fallo cerrado. Timeout de 5 s, sin seguir redirecciones (un repositorio renombrado se rechaza) y sin reintentos. Una respuesta distinta de 200 o incompleta, o la falta del sha de merge o de quién lo mergeó, rechaza el cierre con su motivo.
- La comprobación se hace después de todas las validaciones locales y antes del commit. Un rechazo no guarda cambios, comentario ni recibo, así que el mismo reintento puede repetirse más tarde.
- No cambia nada para las personas: desde la web siguen cerrando como siempre, y sus cierres nunca consultan GitHub.

## Límites conocidos

- Taski no comprueba que el PR corresponda al ticket. Un agente con el código compartido podría enlazar cualquier PR mergeado de un repositorio de la lista y cerrar otro ticket. La auditoría deja rastro del PR usado, y la identidad sigue siendo declarada, como en el resto de la v0.1.
- Crear un ticket directamente en `done` sigue exigiendo revisión, igual que con los grants.
