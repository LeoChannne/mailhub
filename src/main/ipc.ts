import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImapFlow } from 'imapflow'
import { createTransport } from 'nodemailer'
import { IPC } from '../shared/types'
import type {
  AccountInput,
  GoogleOAuthInput,
  OAuthPollInput,
  OAuthStartInput,
  OAuthVendor,
  SendInput,
} from '../shared/types'
import { addAccount, listAccounts, removeAccount } from './store'
import { CLIENT_INFO, closeAccount, closeAll } from './mail/pool'
import { pollDeviceCode, requestDeviceCode } from './mail/oauth'
import { authorizeWithLoopback } from './mail/google-oauth'
import { resolveGoogleCredentials } from './mail/google-client'
import { parseDetail } from './mail/parse'
import {
  deleteMessages,
  getMessage,
  getRawMessage,
  listMailboxes,
  listMessages,
  moveMessages,
  searchMessages,
  setFlags,
} from './mail/service'
import { sendMessage } from './mail/sender'
import {
  emitPluginEvent,
  invokePluginCommand,
  listPlugins,
  openPluginsDir,
  reloadPlugins,
  setPluginEnabled,
} from './plugins'

type GetWindow = () => BrowserWindow | null

function vendorName(vendor: OAuthVendor | undefined): string {
  return vendor === 'google' ? 'Google' : '微软'
}

function fail(err: unknown, vendor?: OAuthVendor): string {
  const message = err instanceof Error ? err.message : String(err)
  if (/AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed|auth/i.test(message)) {
    return vendor
      ? `登录失败：${vendorName(vendor)}授权无效或已过期，请移除账号后重新添加并授权`
      : '登录失败：请确认已在邮箱设置中开启 IMAP 服务，并使用授权码而非登录密码'
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH/i.test(message)) {
    return '无法连接服务器，请检查网络与服务器地址/端口'
  }
  if (/certificate|self.signed|SSL|TLS/i.test(message)) {
    return 'TLS 证书校验失败，请确认服务器地址与端口匹配'
  }
  return message
}

/** 添加账号前试连：IMAP 登录 + SMTP 握手。 */
async function testAccount(input: AccountInput): Promise<{ ok: boolean; message: string }> {
  const oauth = input.authType === 'oauth2'
  if (oauth && !input.accessToken) {
    return { ok: false, message: `请先完成 ${vendorName(input.oauthVendor)} 授权。` }
  }
  const imapAuth: { user: string; pass?: string; accessToken?: string } = oauth
    ? { user: input.email, accessToken: input.accessToken }
    : { user: input.email, pass: input.password }
  const client = new ImapFlow({
    host: input.imap.host,
    port: input.imap.port,
    secure: input.imap.secure,
    auth: imapAuth,
    logger: false,
    clientInfo: CLIENT_INFO,
    connectionTimeout: 20000,
    greetingTimeout: 15000,
    tls: { rejectUnauthorized: true },
  })
  try {
    await client.connect()
    await client.mailboxOpen('INBOX', { readOnly: true })
  } catch (err) {
    return { ok: false, message: `IMAP：${fail(err, oauth ? input.oauthVendor ?? 'microsoft' : undefined)}` }
  } finally {
    try {
      await client.logout()
    } catch {
      /* 已断开 */
    }
  }
  const transporter = createTransport({
    host: input.smtp.host,
    port: input.smtp.port,
    secure: input.smtp.secure,
    auth: oauth
      ? {
          type: 'OAUTH2',
          user: input.email,
          accessToken: input.accessToken,
          expires: input.accessTokenExpiresAt ?? Date.now() + 3600 * 1000,
        }
      : { user: input.email, pass: input.password },
    connectionTimeout: 20000,
    greetingTimeout: 15000,
    tls: { rejectUnauthorized: true },
  })
  try {
    await transporter.verify()
  } catch (err) {
    return { ok: false, message: `SMTP：${fail(err, oauth ? input.oauthVendor ?? 'microsoft' : undefined)}` }
  } finally {
    transporter.close()
  }
  return { ok: true, message: 'IMAP 与 SMTP 连接正常' }
}

/** 附件落盘到下载目录，返回绝对路径。 */
async function downloadAttachment(
  accountId: string,
  mailbox: string,
  uid: number,
  index: number,
): Promise<string> {
  const raw = await getRawMessage(accountId, mailbox, uid)
  const detail = await parseDetail(raw, {
    accountId,
    mailbox,
    uid,
    seq: 0,
    subject: '',
    from: [],
    to: [],
    date: null,
    unread: false,
    flagged: false,
    answered: false,
    hasAttachment: true,
    size: raw.length,
    snippet: '',
  }, { includeAttachmentContent: true })
  const attachment = detail.attachments[index]
  if (!attachment || !attachment.content) throw new Error('附件不存在或内容为空')
  const dir = join(app.getPath('downloads'), 'MailHub')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const safeName = attachment.filename.replace(/[\\/:*?"<>|]/g, '_') || 'attachment'
  let target = join(dir, safeName)
  let n = 1
  while (existsSync(target)) {
    const dot = safeName.lastIndexOf('.')
    const stem = dot > 0 ? safeName.slice(0, dot) : safeName
    const ext = dot > 0 ? safeName.slice(dot) : ''
    target = join(dir, `${stem} (${n})${ext}`)
    n += 1
  }
  writeFileSync(target, Buffer.from(attachment.content, 'base64'))
  return target
}

export function registerIpc(getWindow: GetWindow): void {
  ipcMain.handle(IPC.listAccounts, () => listAccounts())

  ipcMain.handle(IPC.addAccount, (_event, input: AccountInput) => {
    const account = addAccount(input)
    emitPluginEvent('account:added', { accountId: account.id, email: account.email, name: account.name })
    return account
  })

  ipcMain.handle(IPC.removeAccount, async (_event, accountId: string) => {
    closeAccount(accountId)
    removeAccount(accountId)
  })

  ipcMain.handle(IPC.testAccount, (_event, input: AccountInput) => testAccount(input))

  ipcMain.handle(IPC.oauthStart, (_event, input: OAuthStartInput) =>
    requestDeviceCode(input.clientId, input.tenant ?? 'consumers'),
  )

  ipcMain.handle(IPC.oauthPoll, (_event, input: OAuthPollInput) =>
    pollDeviceCode(input.clientId, input.deviceCode, input.tenant ?? 'consumers'),
  )

  // Google 桌面应用：本地回环服务等授权码，浏览器跳转由系统浏览器完成
  ipcMain.handle(IPC.oauthGoogleStart, async (_event, input: GoogleOAuthInput) => {
    // 不填凭据就用 MailHub 内置的桌面应用凭据
    const credentials = resolveGoogleCredentials(input)
    const token = await authorizeWithLoopback({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      openUrl: (url) => {
        void shell.openExternal(url)
      },
    })
    return {
      accessToken: token.accessToken,
      refreshToken: token.refreshToken ?? '',
      expiresAt: token.expiresAt,
    }
  })

  ipcMain.handle(IPC.listMailboxes, (_event, accountId: string) => listMailboxes(accountId))

  ipcMain.handle(IPC.syncMailboxes, async (_event, accountId: string) => {
    try {
      const mailboxes = await listMailboxes(accountId)
      return { accountId, mailboxes }
    } catch (err) {
      return { accountId, mailboxes: [], error: fail(err) }
    }
  })

  ipcMain.handle(
    IPC.listMessages,
    (_event, query: { accountId: string; mailbox: string; limit?: number; beforeUid?: number; search?: string }) =>
      listMessages(query.accountId, query.mailbox, {
        limit: query.limit,
        beforeUid: query.beforeUid,
        search: query.search,
      }),
  )

  ipcMain.handle(IPC.getMessage, async (_event, q: { accountId: string; mailbox: string; uid: number }) => {
    const detail = await getMessage(q.accountId, q.mailbox, q.uid)
    emitPluginEvent('message:opened', {
      accountId: q.accountId,
      mailbox: q.mailbox,
      uid: q.uid,
      subject: detail.subject,
      from: detail.from,
      to: detail.to,
    })
    return detail
  })

  ipcMain.handle(
    IPC.setFlags,
    (_event, q: { accountId: string; mailbox: string; uids: number[]; patch: { unread?: boolean; flagged?: boolean; answered?: boolean } }) =>
      setFlags(q.accountId, q.mailbox, q.uids, q.patch),
  )

  ipcMain.handle(
    IPC.moveMessages,
    (_event, q: { accountId: string; mailbox: string; uids: number[]; target: string }) =>
      moveMessages(q.accountId, q.mailbox, q.uids, q.target),
  )

  ipcMain.handle(
    IPC.deleteMessages,
    (_event, q: { accountId: string; mailbox: string; uids: number[] }) =>
      deleteMessages(q.accountId, q.mailbox, q.uids),
  )

  ipcMain.handle(IPC.sendMessage, async (_event, input: SendInput) => {
    const result = await sendMessage(input)
    emitPluginEvent('message:sent', { accountId: input.accountId, to: input.to, subject: input.subject })
    return result
  })

  ipcMain.handle(
    IPC.downloadAttachment,
    (_event, q: { accountId: string; mailbox: string; uid: number; index: number }) =>
      downloadAttachment(q.accountId, q.mailbox, q.uid, q.index),
  )

  ipcMain.handle(
    IPC.searchMessages,
    (_event, q: { accountId: string; keyword: string; mailboxes: string[] }) =>
      searchMessages(q.accountId, q.keyword, q.mailboxes),
  )

  // 插件系统（beta）
  ipcMain.handle(IPC.listPlugins, () => listPlugins())
  ipcMain.handle(IPC.reloadPlugins, () => reloadPlugins())
  ipcMain.handle(IPC.setPluginEnabled, (_event, id: string, enabled: boolean) => setPluginEnabled(id, enabled))
  ipcMain.handle(IPC.openPluginsDir, () => openPluginsDir())
  ipcMain.handle(IPC.invokePluginCommand, (_event, commandId: string, input?: unknown) =>
    invokePluginCommand(commandId, input),
  )

  ipcMain.on(IPC.minimize, () => getWindow()?.minimize())
  ipcMain.on(IPC.maximize, () => {
    const win = getWindow()
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.close, () => getWindow()?.close())

  // 应用退出前断开所有 IMAP 连接
  app.on('will-quit', () => {
    void closeAll()
  })

}
