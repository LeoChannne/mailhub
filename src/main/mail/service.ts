import { withClient, withMailbox } from './pool'
import { parseDetail, extractSnippet } from './parse'
import type {
  MailAddress,
  Mailbox,
  MessageDetail,
  MessageListResult,
  MessageSummary,
  SpecialUse,
} from '../../shared/types'
import type { FetchMessageObject, MessageStructureObject } from 'imapflow'

const SNIPPET_BYTES = 4096

function toAddresses(list: { name?: string; address?: string }[] | undefined): MailAddress[] {
  if (!list) return []
  return list
    .filter((a) => Boolean(a.address))
    .map((a) => ({ name: a.name ?? '', address: a.address as string }))
}

/** IMAP special-use 标志映射到界面固定分类。 */
function mapSpecialUse(flag: string | undefined, path: string): SpecialUse {
  switch ((flag ?? '').toLowerCase()) {
    case '\\inbox':
      return 'inbox'
    case '\\sent':
      return 'sent'
    case '\\drafts':
      return 'drafts'
    case '\\trash':
      return 'trash'
    case '\\junk':
      return 'junk'
    case '\\archive':
    case '\\all':
      return 'archive'
    case '\\flagged':
      return 'flagged'
    default:
      break
  }
  // 部分国内厂商不返回 special-use，只能按常见命名兜底
  const name = path.toLowerCase()
  if (name === 'inbox') return 'inbox'
  if (/sent|已发送|发件/.test(name)) return 'sent'
  if (/draft|草稿/.test(name)) return 'drafts'
  if (/trash|deleted|已删除|垃圾箱/.test(name)) return 'trash'
  if (/junk|spam|垃圾邮件|广告/.test(name)) return 'junk'
  if (/archive|归档/.test(name)) return 'archive'
  return ''
}

const ORDER: Record<SpecialUse, number> = {
  inbox: 0,
  flagged: 1,
  sent: 2,
  drafts: 3,
  archive: 4,
  junk: 5,
  trash: 6,
  '': 10,
}

function isSelectable(entry: { flags: Set<string> }): boolean {
  return !entry.flags.has('\\Noselect') && !entry.flags.has('\\NonExistent')
}

function hasAttachmentNode(node: MessageStructureObject | undefined): boolean {
  if (!node) return false
  const disposition = (node.disposition ?? '').toLowerCase()
  if (disposition === 'attachment') return true
  if (disposition === 'inline' && node.dispositionParameters?.filename) return true
  return (node.childNodes ?? []).some(hasAttachmentNode)
}

function toIsoDate(value: Date | string | undefined): string | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** 列出账号下所有可选邮箱；带未读数与总数。 */
export async function listMailboxes(accountId: string): Promise<Mailbox[]> {
  return withClient(accountId, async (client) => {
    const entries = await client.list({
      statusQuery: { messages: true, unseen: true },
    })
    const out: Mailbox[] = []
    for (const entry of entries) {
      if (!isSelectable(entry)) continue
      const specialUse = mapSpecialUse(entry.specialUse, entry.path)
      out.push({
        accountId,
        path: entry.path,
        name: entry.name || entry.path,
        specialUse,
        total: entry.status?.messages ?? 0,
        unread: entry.status?.unseen ?? 0,
        order: ORDER[specialUse],
      })
    }
    out.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'zh-CN'))
    return out
  })
}

function toSummary(accountId: string, mailbox: string, msg: FetchMessageObject): MessageSummary {
  const flags = msg.flags ?? new Set<string>()
  return {
    accountId,
    mailbox,
    uid: Number(msg.uid),
    seq: msg.seq,
    subject: msg.envelope?.subject ?? '',
    from: toAddresses(msg.envelope?.from),
    to: toAddresses(msg.envelope?.to),
    date: toIsoDate(msg.envelope?.date ?? msg.internalDate),
    unread: !flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    answered: flags.has('\\Answered'),
    hasAttachment: hasAttachmentNode(msg.bodyStructure),
    size: msg.size ?? 0,
    snippet: '',
  }
}

async function fetchSummaries(
  accountId: string,
  mailbox: string,
  range: string,
  withSnippet: boolean,
): Promise<MessageSummary[]> {
  return withMailbox(accountId, mailbox, true, async (client) => {
    const messages: MessageSummary[] = []
    for await (const msg of client.fetch(
      range,
      {
        uid: true,
        flags: true,
        envelope: true,
        size: true,
        internalDate: true,
        bodyStructure: true,
        source: withSnippet ? { start: 0, maxLength: SNIPPET_BYTES } : false,
      },
      { uid: true },
    )) {
      const summary = toSummary(accountId, mailbox, msg)
      if (withSnippet && msg.source) summary.snippet = await extractSnippet(msg.source)
      messages.push(summary)
    }
    return messages
  })
}

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

/** 邮件列表：按 UID 倒序分页；search 传入时走服务端搜索。 */
export async function listMessages(
  accountId: string,
  mailbox: string,
  options: { limit?: number; beforeUid?: number; search?: string } = {},
): Promise<MessageListResult> {
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
  const keyword = options.search?.trim()

  if (keyword) {
    const uids = await withMailbox(accountId, mailbox, true, (client) =>
      client.search({ or: [{ subject: keyword }, { from: keyword }, { to: keyword }, { text: keyword }] }, { uid: true }),
    )
    const matched = uids === false ? [] : uids
    const head = matched.filter((uid) => options.beforeUid === undefined || uid < options.beforeUid)
    head.sort((a, b) => b - a)
    const page = head.slice(0, limit)
    if (page.length === 0) return { messages: [], total: head.length, hasMore: false }
    const messages = await fetchSummaries(accountId, mailbox, page.join(','), true)
    messages.sort((a, b) => b.uid - a.uid)
    return { messages, total: head.length, hasMore: head.length > page.length }
  }

  // 先只取 UID 列表（便宜），再对当前页取信封与正文预览
  const all = await withMailbox(accountId, mailbox, true, (client) =>
    client.search({ all: true }, { uid: true }),
  )
  const uids = all === false ? [] : all
  const total = uids.length
  if (total === 0) return { messages: [], total: 0, hasMore: false }
  uids.sort((a, b) => b - a)
  const beforeUid = options.beforeUid
  const filtered = beforeUid === undefined ? uids : uids.filter((uid) => uid < beforeUid)
  const page = filtered.slice(0, limit)
  const hasMore = filtered.length > page.length
  if (page.length === 0) return { messages: [], total, hasMore: false }
  const messages = await fetchSummaries(accountId, mailbox, page.join(','), true)
  messages.sort((a, b) => b.uid - a.uid)
  return { messages, total, hasMore }
}

/** 邮件详情：取完整原文解析正文与附件元信息。 */
export async function getMessage(accountId: string, mailbox: string, uid: number): Promise<MessageDetail> {
  return withMailbox(accountId, mailbox, true, async (client) => {
    const msg = await client.fetchOne(
      String(uid),
      { uid: true, flags: true, envelope: true, size: true, internalDate: true, source: true },
      { uid: true },
    )
    if (!msg || !msg.source) throw new Error('邮件不存在或已被删除')
    const detail = await parseDetail(msg.source, toSummary(accountId, mailbox, msg))
    return detail
  })
}

/** 读取单封邮件原文（附件下载与正文渲染用）。 */
export async function getRawMessage(accountId: string, mailbox: string, uid: number): Promise<Buffer> {
  return withMailbox(accountId, mailbox, true, async (client) => {
    const msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true })
    if (!msg || !msg.source) throw new Error('邮件不存在或已被删除')
    return msg.source
  })
}

/** 修改标记；patch 里为 true 的加标记，false 的移除。 */
export async function setFlags(
  accountId: string,
  mailbox: string,
  uids: number[],
  patch: { unread?: boolean; flagged?: boolean; answered?: boolean },
): Promise<void> {
  if (uids.length === 0) return
  const range = uids.join(',')
  await withMailbox(accountId, mailbox, false, async (client) => {
    const add: string[] = []
    const remove: string[] = []
    const seen = patch.unread === undefined ? undefined : !patch.unread
    if (seen === true) add.push('\\Seen')
    if (seen === false) remove.push('\\Seen')
    if (patch.flagged === true) add.push('\\Flagged')
    if (patch.flagged === false) remove.push('\\Flagged')
    if (patch.answered === true) add.push('\\Answered')
    if (patch.answered === false) remove.push('\\Answered')
    if (add.length > 0) await client.messageFlagsAdd(range, add, { uid: true })
    if (remove.length > 0) await client.messageFlagsRemove(range, remove, { uid: true })
  })
}

export async function moveMessages(
  accountId: string,
  mailbox: string,
  uids: number[],
  target: string,
): Promise<void> {
  if (uids.length === 0) return
  await withMailbox(accountId, mailbox, false, async (client) => {
    const ok = await client.messageMove(uids.join(','), target, { uid: true })
    if (ok === false) throw new Error('移动邮件失败')
  })
}

/** 删除：默认移入废纸篓；已在废纸篓或找不到废纸篓时永久删除。 */
export async function deleteMessages(accountId: string, mailbox: string, uids: number[]): Promise<void> {
  if (uids.length === 0) return
  const boxes = await listMailboxes(accountId)
  const trash = boxes.find((b) => b.specialUse === 'trash')
  const current = boxes.find((b) => b.path === mailbox)
  const inTrash = current?.specialUse === 'trash'
  if (trash && !inTrash && trash.path !== mailbox) {
    await moveMessages(accountId, mailbox, uids, trash.path)
    return
  }
  await withMailbox(accountId, mailbox, false, async (client) => {
    const ok = await client.messageDelete(uids.join(','), { uid: true })
    if (ok === false) throw new Error('删除邮件失败')
  })
}

/** 跨邮箱搜索：在给定邮箱范围内按关键字搜主题/发件人/正文。 */
export async function searchMessages(
  accountId: string,
  keyword: string,
  mailboxes: string[],
): Promise<MessageSummary[]> {
  const trimmed = keyword.trim()
  if (!trimmed) return []
  const targets = mailboxes.length > 0 ? mailboxes : ['INBOX']
  const out: MessageSummary[] = []
  for (const box of targets) {
    try {
      const result = await listMessages(accountId, box, { limit: MAX_LIMIT, search: trimmed })
      out.push(...result.messages)
    } catch (err) {
      // 单个邮箱搜不到或不可选时跳过，不影响其他邮箱
      console.warn('[search] 跳过邮箱', box, err instanceof Error ? err.message : err)
    }
  }
  out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  return out
}
/** 发信成功后把原文追加到已发送箱；找不到已发送箱时静默跳过。 */
export async function appendSentCopy(accountId: string, raw: Buffer): Promise<void> {
  const boxes = await listMailboxes(accountId)
  const sent = boxes.find((b) => b.specialUse === 'sent')
  if (!sent) return
  await withMailbox(accountId, sent.path, false, async (client) => {
    await client.append(sent.path, raw, ['\\Seen'])
  })
}
