import { maxTicketAttachments } from "../../contracts/attachments.ts";
import type { Attachment, AttachmentContentType, ImageContentType } from "../../contracts/attachments.ts";
import type { Actor } from "../../domain/ticket.ts";

export const reservationLifetime = 60 * 60 * 1000;

interface AttachmentRow {
  id: string;
  name: string;
  content_type: AttachmentContentType;
  byte_size: number;
  digest: string;
  uploader_id: string;
  reserved_at: number;
  uploaded_at: string | null;
  removed_at: string | null;
}

export function auditActor({ memberId, name, kind, channel, client, identityAssurance }: Actor) {
  return JSON.stringify({ memberId, name, kind, channel, client, identityAssurance });
}

export function attachmentMetadata(row: AttachmentRow, actor: Actor): Attachment {
  return {
    id: row.id,
    name: row.name,
    contentType: row.content_type,
    size: row.byte_size,
    createdAt: row.uploaded_at!,
    createdBy: row.uploader_id,
    canRemove: row.uploader_id === actor.memberId,
  };
}

export class D1Attachments {
  private readonly db: D1Database;
  constructor(db: D1Database) { this.db = db; }

  find(ticketId: string, id: string) {
    return this.db.prepare("SELECT * FROM ticket_attachments WHERE ticket_id=? AND id=?")
      .bind(ticketId, id).first<AttachmentRow>();
  }

  async list(ticketId: string, actor: Actor): Promise<Attachment[]> {
    const { results } = await this.db.prepare(`SELECT * FROM ticket_attachments
      WHERE ticket_id=? AND removed_at IS NULL AND uploaded_at IS NOT NULL ORDER BY uploaded_at, id`)
      .bind(ticketId).all<AttachmentRow>();
    return results.map((row) => attachmentMetadata(row, actor));
  }

  async reserve(ticketId: string, id: string, image: { name: string; contentType: AttachmentContentType; size: number; digest: string },
    actor: Actor, now: number) {
    const { name, contentType, size, digest } = image;
    return this.db.prepare(`INSERT INTO ticket_attachments(ticket_id,id,name,content_type,byte_size,digest,uploader_id,uploader,reserved_at)
      SELECT ?,?,?,?,?,?,?,?,?
      WHERE (SELECT count(*) FROM ticket_attachments
        WHERE ticket_id=? AND removed_at IS NULL AND (uploaded_at IS NOT NULL OR reserved_at>?)) < ?
      ON CONFLICT(ticket_id,id) DO NOTHING`)
      .bind(ticketId, id, name, contentType, size, digest, actor.memberId, auditActor(actor), now,
        ticketId, now - reservationLifetime, maxTicketAttachments).run();
  }

  async publish(ticketId: string, id: string, now: number) {
    await this.db.prepare(`UPDATE ticket_attachments SET uploaded_at=?
      WHERE ticket_id=? AND id=? AND removed_at IS NULL AND uploaded_at IS NULL AND reserved_at>?`)
      .bind(new Date(now).toISOString(), ticketId, id, now - reservationLifetime).run();
    return this.find(ticketId, id);
  }

  async remove(ticketId: string, id: string, actor: Actor) {
    await this.db.prepare(`UPDATE ticket_attachments SET removed_at=?, removed_by=?
      WHERE ticket_id=? AND id=? AND removed_at IS NULL AND uploader_id=?`)
      .bind(new Date().toISOString(), auditActor(actor), ticketId, id, actor.memberId).run();
  }

  /** Stores an upload link by the hash of its token. Expired links are cleared on the way. */
  async createLink(link: UploadLink, tokenHash: string, now: number) {
    await this.db.batch([
      this.db.prepare("DELETE FROM attachment_upload_links WHERE expires_at<=?").bind(now),
      this.db.prepare(`INSERT INTO attachment_upload_links(token_hash,ticket_id,ticket_key,attachment_id,name,content_type,actor,code_fingerprint,expires_at,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(tokenHash, link.ticketId, link.ticketKey, link.attachmentId, link.name, link.contentType,
        JSON.stringify(link.actor), link.codeFingerprint, link.expiresAt, now),
    ]);
  }

  /** A live link for the token hash, or null when it is unknown, expired or from a rotated team code. */
  async findLink(tokenHash: string, codeFingerprint: string, now: number): Promise<UploadLink | null> {
    const row = await this.db.prepare(`SELECT * FROM attachment_upload_links WHERE token_hash=? AND code_fingerprint=? AND expires_at>?`)
      .bind(tokenHash, codeFingerprint, now).first<UploadLinkRow>();
    if (!row) return null;
    return { ticketId: row.ticket_id, ticketKey: row.ticket_key, attachmentId: row.attachment_id, name: row.name,
      contentType: row.content_type, actor: JSON.parse(row.actor) as Actor, codeFingerprint: row.code_fingerprint, expiresAt: row.expires_at };
  }
}

export interface UploadLink {
  ticketId: string;
  ticketKey: string;
  attachmentId: string;
  name: string;
  contentType: ImageContentType;
  actor: Actor;
  codeFingerprint: string;
  expiresAt: number;
}

interface UploadLinkRow {
  ticket_id: string;
  ticket_key: string;
  attachment_id: string;
  name: string;
  content_type: ImageContentType;
  actor: string;
  code_fingerprint: string;
  expires_at: number;
}
