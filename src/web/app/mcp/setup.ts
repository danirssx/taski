export type McpClient = "codex" | "claude" | "gemini";

export function mcpEndpoint(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "") + "/mcp";
}

export function mcpConfiguration(client: McpClient, endpoint: string, memberId: string): string {
  if (client === "codex") {
    return [
      "[mcp_servers.taski]",
      "url = " + JSON.stringify(endpoint),
      'bearer_token_env_var = "TASKI_CODE"',
      'http_headers = { "X-Taski-Member" = ' + JSON.stringify(memberId) + ', "X-Taski-Client" = "codex" }',
    ].join("\n");
  }

  const headers = {
    Authorization: 'Bearer ${TASKI_CODE}',
    "X-Taski-Member": memberId,
    "X-Taski-Client": client === "gemini" ? "gemini" : "claude-code",
  };
  return JSON.stringify({ mcpServers: { taski: client === "gemini"
    ? { httpUrl: endpoint, headers }
    : { type: "http", url: endpoint, headers } } }, null, 2);
}
