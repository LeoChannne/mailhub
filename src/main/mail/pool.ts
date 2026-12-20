import { ImapFlow } from 'imapflow'
import type { Account } from '../../shared/types'
import { getAccount, getPassword } from '../store'
import { getAccessToken } from './token'

/** 单个账号只保持一条 IMAP 连接，空闲 2 分钟后自动断开。 */
const IDLE_MS = 2 * 60 * 1000

/** 上报给服务器的客户端标识；163/QQ 等厂商会据此放行 IMAP 登录。 */
export const CLIENT_INFO = {
  name: 'MailHub',
  version: '0.1.0',
  vendor: 'MailHub',
  os: 'Windows',
}

interface Entry {
  client: ImapFlow
  /** 连接建立完成的信号；并发调用共用同一个 */
  ready: Promise<void>
  timer: NodeJS.Timeout | null
  /** 串行化同一账号上的操作 */
  chain: Promise<unknown>
}

const entries = new Map<string, Entry>()

async function build(account: Account): Promise<ImapFlow> {
  // OAuth2 账号（微软 / Google）走 XOAUTH2：令牌由 token 模块负责刷新，连接建立后不再需要密码
  const auth: { user: string; pass?: string; accessToken?: string } =
    account.authType === 'oauth2'
      ? { user: account.email, accessToken: (await getAccessToken(account.id)).accessToken }
      : { user: account.email, pass: getPassword(account.id) }
  return new ImapFlow({
    host: account.imap.host,
    port: account.imap.port,
    secure: account.imap.secure,
    auth,
    logger: false,
    clientInfo: CLIENT_INFO,
    // 163/QQ 等厂商对登录 IP 敏感，超时给宽一些
    connectionTimeout: 30000,
    greetingTimeout: 20000,
    socketTimeout: 120000,
    tls: { rejectUnauthorized: true },
  })
}

function drop(accountId: string): void {
  const entry = entries.get(accountId)
  if (!entry) return
  entries.delete(accountId)
  if (entry.timer) clearTimeout(entry.timer)
  try {
    void entry.client.logout().catch(() => undefined)
  } catch {
    /* 连接可能已断 */
  }
}

const pending = new Map<string, Promise<Entry>>()

async function create(accountId: string): Promise<Entry> {
  const account = getAccount(accountId)
  if (!account) throw new Error('账号不存在或已删除')
  const client = await build(account)
  const ready = client.connect().then(() => undefined)
  const entry: Entry = { client, ready, timer: null, chain: Promise.resolve() }
  entries.set(accountId, entry)
  client.on('error', (err) => {
    console.error('[imap] 连接错误', account.email, err.message)
    drop(accountId)
  })
  client.on('close', () => {
    const current = entries.get(accountId)
    if (current && current.client === client) entries.delete(accountId)
  })
  ready.catch((err) => {
    console.error('[imap] 登录失败', account.email, err instanceof Error ? err.message : err)
    drop(accountId)
  })
  return entry
}

/** 取已有连接，没有就新建；并发调用共用同一次建连，避免重复登录。 */
function acquire(accountId: string): Promise<Entry> {
  const existing = entries.get(accountId)
  if (existing) return Promise.resolve(existing)
  const inflight = pending.get(accountId)
  if (inflight) return inflight
  const task = create(accountId).finally(() => {
    pending.delete(accountId)
  })
  pending.set(accountId, task)
  return task
}

async function run<T>(accountId: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const entry = await acquire(accountId)
  if (entry.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
  const attempt = async (): Promise<T> => {
    await entry.ready
    return fn(entry.client)
  }
  const task = entry.chain.then(attempt, attempt)
  entry.chain = task.then(
    () => undefined,
    () => undefined,
  )
  try {
    return await task
  } catch (err) {
    // 连接已不可用时丢弃，下次调用重新建立
    if (!entry.client.usable) drop(accountId)
    throw err
  } finally {
    if (entries.get(accountId) === entry) {
      entry.timer = setTimeout(() => drop(accountId), IDLE_MS)
      entry.timer.unref?.()
    }
  }
}

/** 在指定邮箱上执行操作；自动处理开箱/切箱与锁释放。 */
export async function withMailbox<T>(
  accountId: string,
  mailbox: string,
  readonly: boolean,
  fn: (client: ImapFlow) => Promise<T>,
): Promise<T> {
  return run(accountId, async (client) => {
    const lock = await client.getMailboxLock(mailbox, { readOnly: readonly })
    try {
      return await fn(client)
    } finally {
      lock.release()
    }
  })
}

export async function withClient<T>(accountId: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  return run(accountId, fn)
}

/** 账号被删除时主动断开它的连接。 */
export function closeAccount(accountId: string): void {
  drop(accountId)
}

export async function closeAll(): Promise<void> {
  for (const id of [...entries.keys()]) drop(id)
}
