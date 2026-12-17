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
 * sends the bytes with its own HTTP client. get_attachment returns the image as MCP image content, so the next agent
 * that picks up the ticket sees the screenshot.
 */
export const attachmentToolNames = ["create_image_upload", "list_attachments", "get_attachment"] as const;
export type AttachmentToolName = typeof attachmentToolNames[number];

const string = { type: "string", minLength: 1 };
const integer = { type: "integer", minimum: 0 };
const metadata = object({ id: string, name: string, contentType: string, size: integer, createdAt: string, createdBy: string, canRemove: { type: "boolean" } },
  ["id", "name", "contentType", "size", "createdAt", "createdBy", "canRemove"]);

export const attachmentDefinitions = [
  { name: "create_image_upload", readOnly: false,
    description: `Attach a screenshot to a ticket in two steps. 1) Call this with the ticket key and the file name; it returns uploadUrl, valid ${uploadLinkLifetime / 60000} minutes. 2) Send the file bytes with an HTTP PUT to uploadUrl (no auth headers), e.g. the returned command with your local path. PNG, JPEG or WebP, up to ${maxAttachmentBytes / 1048576} MiB, ${maxTicketAttachments} per ticket. Repeating the PUT is safe.`,
    inputSchema: object({ key: string, filename: { ...string, maxLength: 180 }, contentType: { enum: [...imageContentTypes] } }, ["key", "filename"]),
    outputSchema: object({ key: string, attachmentId: string, uploadUrl: string, method: { const: "PUT" }, expiresAt: string, maxBytes: integer, command: string },
      ["key", "attachmentId", "uploadUrl", "method", "expiresAt", "maxBytes", "command"]) },
  { name: "list_attachments", readOnly: true,
    description: "List a ticket's images and voice notes (metadata only). Use get_attachment to see one.",
    inputSchema: object({ key: string }, ["key"]),
    outputSchema: object({ key: string, enabled: { type: "boolean" }, items: { type: "array", items: metadata } }, ["key", "enabled", "items"]) },
  { name: "get_attachment", readOnly: true,
    description: "Return one attachment of a ticket: images come back as image content you can look at, voice notes as audio.",
    inputSchema: object({ key: string, id: { type: "string", pattern: "^[0-9a-f]{32}$" } }, ["key", "id"]),
    outputSchema: object({ key: string, attachment: metadata }, ["key", "attachment"]) },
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
    switch (name) {
      case "create_image_upload": return { structured: await this.createUpload(input, actor), content: [] };
      case "list_attachments": return { structured: await this.list(input, actor), content: [] };
      case "get_attachment": return this.get(input, actor);
      default: throw new TaskiError("NOT_FOUND");
    }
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
    return { key: ticket.key, attachmentId: id, uploadUrl, method: "PUT" as const, expiresAt: new Date(expiresAt).toISOString(),
      maxBytes: maxAttachmentBytes, command: `curl --fail-with-body -X PUT --data-binary @<path> '${uploadUrl}'` };
  }

  async list(input: unknown, actor: Actor) {
    const args = record(input, ["key"]);
    const ticket = await this.tickets.get(text(args.key, "key", 200));
    return { key: ticket.key, enabled: !!this.bucket, items: this.bucket ? await this.db.list(ticket.id, actor) : [] };
  }

  async get(input: unknown, actor: Actor): Promise<AttachmentToolResult> {
    const args = record(input, ["key", "id"]);
    const bucket = this.enabled();
    const ticket = await this.tickets.get(text(args.key, "key", 200));
    const id = text(args.id, "id", 32);
    if (!attachmentId.test(id)) throw new TaskiError("INVALID_INPUT", "Invalid attachment identifier");
    const attachment = (await this.db.list(ticket.id, actor)).find((item) => item.id === id);
    if (!attachment) throw new TaskiError("NOT_FOUND");
    const object = await bucket.get(`ticket-images/${ticket.id}/${id}`);
    if (!object) throw new TaskiError("NOT_FOUND");
    const data = base64(new Uint8Array(await object.arrayBuffer()));
    const type = attachment.contentType.startsWith("image/") ? "image" as const : "audio" as const;
    return { structured: { key: ticket.key, attachment }, content: [{ type, data, mimeType: attachment.contentType }] };
  }
}
