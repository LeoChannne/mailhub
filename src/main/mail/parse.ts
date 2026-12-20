import { simpleParser } from 'mailparser'
import type { AddressObject, ParsedMail } from 'mailparser'
import type { MailAddress, MessageDetail, MessageSummary } from '../../shared/types'

function toAddresses(input: AddressObject | AddressObject[] | undefined): MailAddress[] {
  if (!input) return []
  const list = Array.isArray(input) ? input : [input]
  const out: MailAddress[] = []
  for (const group of list) {
    for (const addr of group.value ?? []) {
      if (!addr.address) continue
      out.push({ name: addr.name ?? '', address: addr.address })
    }
  }
  return out
}

function isRealAttachment(mail: ParsedMail): boolean {
  return mail.attachments.some((a) => {
    const disposition = (a.contentDisposition ?? '').toLowerCase()
    if (disposition === 'attachment') return true
    // 内联资源只有带文件名时才算附件，避免把正文图片算进去
    return disposition === 'inline' && Boolean(a.filename)
  })
}

export interface ParseOptions {
  /** 是否把附件内容一并带出；列表/详情不需要，下载时才需要 */
  includeAttachmentContent?: boolean
}

/** 从 RFC822 原文解析详情；envelope 提供列表页已取到的字段作为兜底。 */
export async function parseDetail(
  source: Buffer,
  envelope: MessageSummary,
  options: ParseOptions = {},
): Promise<MessageDetail> {
  const mail = await simpleParser(source)
  const text = (mail.text ?? '').replace(/\s+/g, ' ').trim()
  const html = typeof mail.html === 'string' ? mail.html : ''
  return {
    ...envelope,
    subject: mail.subject || envelope.subject,
    from: toAddresses(mail.from).length ? toAddresses(mail.from) : envelope.from,
    to: toAddresses(mail.to).length ? toAddresses(mail.to) : envelope.to,
    cc: toAddresses(mail.cc),
    bcc: toAddresses(mail.bcc),
    replyTo: toAddresses(mail.replyTo),
    messageId: mail.messageId ?? '',
    inReplyTo: mail.inReplyTo ?? '',
    references: Array.isArray(mail.references) ? mail.references.join(' ') : (mail.references ?? ''),
    text: mail.text ?? '',
    html,
    snippet: text.slice(0, 160) || envelope.snippet,
    hasAttachment: isRealAttachment(mail),
    size: source.length || envelope.size,
    attachments: mail.attachments.map((a) => ({
      filename: a.filename ?? '未命名附件',
      contentType: a.contentType ?? 'application/octet-stream',
      size: a.size ?? 0,
      contentId: a.cid ?? undefined,
      content:
        options.includeAttachmentContent && a.content && a.content.length > 0
          ? a.content.toString('base64')
          : undefined,
      encoding: options.includeAttachmentContent && a.content ? 'base64' : undefined,
    })),
  }
}
/** 列表页用的轻量预览：只解析截断的原文，取纯文本前 160 字。 */
export async function extractSnippet(source: Buffer): Promise<string> {
  try {
    const mail = await simpleParser(source)
    let text = (mail.text ?? '').replace(/\s+/g, ' ').trim()
    if (!text && typeof mail.html === 'string') {
      text = mail.html
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    }
    return text.slice(0, 160)
  } catch {
    return ''
  }
}
