import { createTransport } from 'nodemailer'
import type { Transporter } from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import { getAccount, getPassword } from '../store'
import { appendSentCopy } from './service'
import { getAccessToken } from './token'
import type { OAuthVendor, SendInput } from '../../shared/types'

type ComposeInput = Omit<SendInput, 'accountId'> & { from: string }

function buildMessage(input: ComposeInput) {
  return {
    from: input.from,
    to: input.to || undefined,
    cc: input.cc || undefined,
    bcc: input.bcc || undefined,
    subject: input.subject,
    text: input.text,
    html: input.html || undefined,
    inReplyTo: input.inReplyTo || undefined,
    references: input.references || undefined,
    attachments: (input.attachments ?? []).map((a) => ({
      filename: a.filename,
      content: Buffer.from(a.content, 'base64'),
      contentType: a.contentType,
    })),
  }
}

async function createSmtp(accountId: string): Promise<Transporter> {
  const account = getAccount(accountId)
  if (!account) throw new Error('账号不存在或已删除')
  const base = {
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    connectionTimeout: 30000,
    greetingTimeout: 20000,
    socketTimeout: 120000,
    tls: { rejectUnauthorized: true },
  }
  if (account.authType === 'oauth2') {
    // OAuth2 账号（微软 / Google）：XOAUTH2；服务器要求重试时由 provisionCallback 现取新令牌
    const token = await getAccessToken(accountId)
    return createTransport({
      ...base,
      auth: {
        type: 'OAUTH2',
        user: account.email,
        accessToken: token.accessToken,
        expires: token.expiresAt,
        provisionCallback: (_user, renew, callback) => {
          void getAccessToken(accountId, renew).then(
            (next) => callback(null, next.accessToken, next.expiresAt),
            (err: unknown) => callback(err instanceof Error ? err : new Error(String(err)), '', 0),
          )
        },
      },
    })
  }
  return createTransport({
    ...base,
    auth: { user: account.email, pass: getPassword(accountId) },
  })
}

function describeError(err: unknown, vendor?: OAuthVendor): string {
  const message = err instanceof Error ? err.message : String(err)
  if (/535|authentication failed|auth/i.test(message)) {
    return vendor
      ? `SMTP 认证失败：${vendor === 'google' ? 'Google' : '微软'}授权可能已失效，请移除账号后重新添加并授权`
      : 'SMTP 认证失败，请确认已开启 SMTP 服务并使用授权码'
  }
  if (/ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(message)) return '无法连接 SMTP 服务器，请检查网络或服务器配置'
  return message
}

/** 发信：先 SMTP 发送，成功后把副本追加到已发送箱。 */
export async function sendMessage(input: SendInput): Promise<{ ok: boolean; message: string }> {
  const account = getAccount(input.accountId)
  if (!account) return { ok: false, message: '账号不存在或已删除' }
  const from = account.name ? `${account.name} <${account.email}>` : account.email
  let transporter: Transporter | null = null
  try {
    transporter = await createSmtp(input.accountId)
    const info = await transporter.sendMail(buildMessage({ ...input, from }))
    // 163/QQ 等不会自动保存已发送，客户端自己追加一份
    try {
      const raw = await new MailComposer(buildMessage({ ...input, from })).compile().build()
      await appendSentCopy(input.accountId, raw as Buffer)
    } catch (err) {
      console.warn('[send] 已发送副本保存失败', err instanceof Error ? err.message : err)
    }
    void info
    return { ok: true, message: '已发送' }
  } catch (err) {
    return {
      ok: false,
      message: describeError(err, account.authType === 'oauth2' ? account.oauthVendor ?? 'microsoft' : undefined),
    }
  } finally {
    transporter?.close()
  }
}
