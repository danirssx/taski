# Documentación de Taski

Estado: núcleo persistente, acceso de equipo, API y cliente TypeScript disponibles localmente. El MCP tiene recorridos verificados con SDK, Claude Code y Codex en las versiones registradas. Faltan el benchmark comparativo, la web conectada y el despliegue.

## Disponible ahora

- [Inicio y verificación local](../README.md)
- [Desarrollo, comandos y estructura TypeScript](development.md)
- [Configuración, presets e identidad estable](configuration.md)
- [Modelo persistente de tickets e identificadores](data-model.md)
- [Reglas y casos de uso de tickets](ticket-rules.md)
- [Auditoría y atomicidad D1](audit.md)
- [Concurrencia y reintentos idempotentes](retries.md)
- [Código de equipo y sesiones](access.md)
- [API HTTP versionada y contrato OpenAPI](api.md)
- [Cliente TypeScript y ejemplos independientes](client.md)
- [MCP autenticado: herramientas, conexión SDK y medición reproducible](mcp.md)
- [Vistas MCP, operaciones compuestas y recuperación incremental](mcp-intent.md)
- [Conectar y verificar Codex CLI](mcp/codex.md)
- [Conectar y verificar Claude Code](mcp/claude-code.md)
- [Evidencia de sesiones nuevas y retomadas con agentes reales](verification/b6-agents.md)
- [Preparar y evaluar la comparación B6-04, todavía sin muestras de rendimiento](benchmarks/b6-comparison.md)
- [Componentes visuales, temas y vista de ejemplo](ui.md)
- [Arrancar Worker y D1 locales](getting-started.md)
- [Instalar Taski en otro proyecto](another-project.md)
- [Personalizar marca e interfaz](customization.md)
- [Imágenes adjuntas y configuración de R2](attachments.md)
- [Preparar el Worker, D1 y la web para Cloudflare](deployment/cloudflare.md)
- [Solución de problemas de arranque](troubleshooting.md)
- [Evidencia y validación reproducible del onboarding B1](verification/b1-onboarding.md)
- [Contribuir por fork y PR](../CONTRIBUTING.md)
- [Alcance del producto](product-scope.md)
- [Arquitectura y dataflow propuestos](architecture.md)
- [Roadmap](roadmap.md)
- [Calidad documental y guías por construir](documentation.md)
- [Referencias de diseño](design-references.md)
- [Dirección visual v3 aceptada](design-direction.md)
- [Decisiones de B0 y criterios por bloque](decisions/b0.md)
- [Auditoría histórica de Linear y límites de evidencia](benchmarks/linear-baseline.md)
- [Ejecutar el spike local con fixtures](../experiments/b0/README.md)
- [Contrato de ocho herramientas y ejemplos](benchmarks/contract.md)
- [Protocolo comparativo, presupuestos y gate de B6](benchmarks/protocol.md)
- [Q2 · Imágenes, voz, sticky notes, WhatsApp y guía MCP en la web](q2.md)
- [Horizonte · documentos para lo que viene](horizonte.md) y su [verificación](verification/horizonte.md)
- [Resumen y tracks · plan por bloques](tracks.md) y su [verificación](verification/tracks.md)
- [Calendario · plan por bloques](calendario.md) y su [verificación](verification/calendario.md)

## Se entrega con cada bloque funcional

Instalación local de la app, referencia de configuración, API/OpenAPI, configuración de Claude Code/Codex, despliegue Cloudflare, otra instalación independiente, rebranding, UI alternativa, actualización de versión y recuperación de datos. Sus instrucciones se probarán contra la implementación antes de presentarlas como disponibles.

- [Lista y captura conectadas B7-01, en revisión](web.md)
