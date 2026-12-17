import { imageContentTypes, maxAttachmentBytes, maxTicketAttachments, uploadLinkLifetime } from "../../contracts/attachments.ts";
import type { ImageContentType } from "../../contracts/attachments.ts";
import { TaskiError, record, text } from "../../domain/ticket.ts";
import type { Actor } from "../../domain/ticket.ts";
import type { InstallationConfig } from "../../config/types.ts";
import type { TicketService } from "../../application/tickets.ts";
import { object } from "../api/contract.ts";
import { attachmentId, attachmentName } from "../http/attachments.ts";
import type { D1Attachments } from "../storage/d1-attachments.ts";
import { runtime } from "../worker/runtime.ts";

/**
 * Attachment tools exist only in MCP: the web and the HTTP API already move bytes directly. An agent cannot put a file
 * in a tool call without spelling it out as text, so create_image_upload hands it a short-lived link and the agent
 * sends the bytes with its own HTTP client. get_attachment lists them and returns one as MCP image content, so the
 * next agent that picks up the ticket sees the screenshot.
 */
export const attachmentToolNames = ["create_image_upload", "get_attachment"] as const;
export type AttachmentToolName = typeof attachmentToolNames[number];

const string = { type: "string", minLength: 1 };

export const attachmentDefinitions = [
  { name: "create_image_upload", readOnly: false,
    description: `Attach a PNG/JPEG/WebP (max ${maxAttachmentBytes / 1048576} MiB, ${maxTicketAttachments} per ticket): returns uploadUrl, valid ${uploadLinkLifetime / 60000} min; PUT the file bytes there without auth, as in command. Retrying the PUT is safe.`,
    inputSchema: object({ key: string, filename: { ...string, maxLength: 180 }, contentType: { enum: [...imageContentTypes] } }, ["key", "filename"]),
    outputSchema: object({ key: string, attachmentId: string, uploadUrl: string, expiresAt: string, command: string },
      ["key", "attachmentId", "uploadUrl", "expiresAt", "command"]) },
  { name: "get_attachment", readOnly: true,
    description: "Without id, list a ticket's images and voice notes. With id, also return that file as image (or audio) content to look at.",
    inputSchema: object({ key: string, id: { type: "string", pattern: "^[0-9a-f]{32}$" } }, ["key"]),
    outputSchema: object({ key: string, enabled: { type: "boolean" }, items: { type: "array", items: { type: "object" } } }, ["key", "enabled", "items"]) },
] as const;

const extensions: Record<string, ImageContentType> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export interface AttachmentToolResult {
  structured: Record<string, unknown>;
  content: ({ type: "image" | "audio"; data: string; mimeType: string })[];
}

export class AttachmentTools {
  readonly tickets: TicketService;
  readonly db: D1Attachments;
  readonly bucket: R2Bucket | undefined;
  readonly config: InstallationConfig;
  readonly fingerprint: () => Promise<string>;
  constructor(tickets: TicketService, db: D1Attachments, bucket: R2Bucket | undefined, config: InstallationConfig, fingerprint: () => Promise<string>) {
    this.tickets = tickets; this.db = db; this.bucket = bucket; this.config = config; this.fingerprint = fingerprint;
  }

  async execute(name: AttachmentToolName, input: unknown, actor: Actor): Promise<AttachmentToolResult> {
    if (name === "create_image_upload") return { structured: await this.createUpload(input, actor), content: [] };
    if (name === "get_attachment") return this.get(input, actor);
    throw new TaskiError("NOT_FOUND");
  }

  private enabled(): R2Bucket {
    if (!this.bucket) throw new TaskiError("ATTACHMENTS_DISABLED");
    return this.bucket;
  }

  async createUpload(input: unknown, actor: Actor) {
    const args = record(input, ["key", "filename", "contentType"]);
    this.enabled();
    const ticket = await this.tickets.get(text(args.key, "key", 200));
    const name = attachmentName(args.filename);
    const inferred = extensions[name.split(".").pop()?.toLowerCase() ?? ""];
    const contentType = args.contentType === undefined ? inferred : args.contentType;
    if (!imageContentTypes.some((type) => type === contentType)) {
      throw new TaskiError("UNSUPPORTED_IMAGE", "Use a .png, .jpg or .webp file name, or send contentType");
    }
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const now = Date.now(), expiresAt = now + uploadLinkLifetime;
    await this.db.createLink({ ticketId: ticket.id, ticketKey: ticket.key, attachmentId: id, name, contentType: contentType as ImageContentType,
      actor, codeFingerprint: await this.fingerprint(), expiresAt }, await runtime.hash(`upload:${token}`), now);
    const uploadUrl = `${this.config.project.baseUrl}/api/v1/uploads/${token}`;
    return { key: ticket.key, attachmentId: id, uploadUrl, expiresAt: new Date(expiresAt).toISOString(), command: `curl --fail-with-body -X PUT --data-binary @<path> '${uploadUrl}'` };
  }

  async get(input: unknown, actor: Actor): Promise<AttachmentToolResult> {
    const args = record(input, ["key", "id"]);
    const ticket = await this.tickets.get(text(args.key, "key", 200));
    const items = this.bucket ? await this.db.list(ticket.id, actor) : [];
    if (args.id === undefined) return { structured: { key: ticket.key, enabled: !!this.bucket, items }, content: [] };
    const bucket = this.enabled();
    const id = text(args.id, "id", 32);
    if (!attachmentId.test(id)) throw new TaskiError("INVALID_INPUT", "Invalid attachment identifier");
    const attachment = items.find((item) => item.id === id);
    if (!attachment) throw new TaskiError("NOT_FOUND");
    const object = await bucket.get(`ticket-images/${ticket.id}/${id}`);
    if (!object) throw new TaskiError("NOT_FOUND");
    const data = base64(new Uint8Array(await object.arrayBuffer()));
    const type = attachment.contentType.startsWith("image/") ? "image" as const : "audio" as const;
    return { structured: { key: ticket.key, enabled: true, items: [attachment] }, content: [{ type, data, mimeType: attachment.contentType }] };
  }
}
