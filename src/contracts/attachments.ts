export const attachmentContentTypes = ["image/jpeg", "image/png", "image/webp", "audio/webm", "audio/mp4", "audio/ogg"] as const;
export type AttachmentContentType = typeof attachmentContentTypes[number];
/** Types an agent can attach through an MCP upload link. */
export const imageContentTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageContentType = typeof imageContentTypes[number];
/** Lifetime of an MCP upload link. */
export const uploadLinkLifetime = 15 * 60 * 1000;
export const maxAttachmentBytes = 5 * 1024 * 1024;
export const maxTicketAttachments = 10;

export interface Attachment {
  id: string;
  name: string;
  contentType: AttachmentContentType;
  size: number;
  createdAt: string;
  createdBy: string;
  canRemove: boolean;
}

export interface AttachmentList {
  enabled: boolean;
  items: Attachment[];
}
