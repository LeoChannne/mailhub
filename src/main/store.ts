import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Account, AccountInput, OAuthTenant, OAuthVendor } from '../shared/types'
import { accountColor } from '../shared/providers'
import { resolveGoogleCredentials } from './mail/google-client'

/** 授权令牌：刷新令牌长期有效，访问令牌短期有效并会自动刷新。 */
export interface OAuthSecret {
  clientId: string
  refreshToken: string
  accessToken?: string
  expiresAt?: number
  /** 授权厂商，决定用哪套刷新逻辑 */
  vendor: OAuthVendor
  /** Google 桌面应用的 Client Secret（加密存储） */
  clientSecret?: string
  /** 微软租户 */
  tenant?: OAuthTenant
}

interface PersistedFile {
  version: 1
  accounts: Account[]
  /** accountId -> DPAPI 加密后的密码（base64） */
  secrets: Record<string, string>
  /** accountId -> DPAPI 加密后的 OAuth 令牌 JSON（base64） */
  tokens: Record<string, string>
}

const FILE = join(app.getPath('userData'), 'accounts.json')

function read(): PersistedFile {
  if (!existsSync(FILE)) return { version: 1, accounts: [], secrets: {}, tokens: {} }
  try {
    const parsed = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<PersistedFile>
    const accounts = Array.isArray(parsed.accounts) ? parsed.accounts : []
    return {
      version: 1,
      // 旧存档没有 authType 字段，统一补成密码登录
      accounts: accounts.map((a) => ({ ...a, authType: a.authType === 'oauth2' ? ('oauth2' as const) : ('password' as const) })),
      secrets: parsed.secrets && typeof parsed.secrets === 'object' ? parsed.secrets : {},
      tokens: parsed.tokens && typeof parsed.tokens === 'object' ? parsed.tokens : {},
    }
  } catch (err) {
    // 文件损坏时不覆盖，改名保留现场，避免静默丢账号
    const backup = `${FILE}.corrupt-${Date.now()}`
    try {
      writeFileSync(backup, readFileSync(FILE))
    } catch {
      /* 备份失败不影响继续 */
    }
    console.error('[store] accounts.json 无法解析，已备份到', backup, err)
    return { version: 1, accounts: [], secrets: {}, tokens: {} }
  }
}

function write(data: PersistedFile): void {
  const dir = dirname(FILE)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const tmp = `${FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  // 原子替换，避免写一半时进程被杀导致文件损坏
  renameSync(tmp, FILE)
}

function encrypt(plain: string): string {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('当前系统不可用凭据加密（DPAPI），为避免明文保存密码，已拒绝写入。')
  }
  return safeStorage.encryptString(plain).toString('base64')
}

function decrypt(cipher: string): string {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统不可用凭据加密（DPAPI）')
  return safeStorage.decryptString(Buffer.from(cipher, 'base64'))
}

export function listAccounts(): Account[] {
  return read().accounts
}

export function getAccount(id: string): Account | undefined {
  return read().accounts.find((a) => a.id === id)
}

function vendorName(vendor: OAuthVendor | undefined): string {
  return vendor === 'google' ? 'Google' : '微软'
}

export function getPassword(id: string): string {
  const data = read()
  const account = data.accounts.find((a) => a.id === id)
  if (account?.authType === 'oauth2') throw new Error(`该账号使用${vendorName(account.oauthVendor)}授权登录，不需要密码。`)
  const secret = data.secrets[id]
  if (!secret) throw new Error('该账号缺少已保存的密码，请重新添加账号。')
  return decrypt(secret)
}

export function getOAuth(id: string): OAuthSecret {
  const data = read()
  const cipher = data.tokens[id]
  const account = data.accounts.find((a) => a.id === id)
  if (!cipher) throw new Error(`该账号缺少已保存的${vendorName(account?.oauthVendor)}授权，请移除后重新添加并授权。`)
  const secret = JSON.parse(decrypt(cipher)) as OAuthSecret
  // 旧存档没有 vendor 字段，按微软处理
  if (!secret.vendor) secret.vendor = 'microsoft'
  return secret
}

export function saveOAuth(id: string, secret: OAuthSecret): void {
  const data = read()
  if (!data.accounts.some((a) => a.id === id)) throw new Error('账号不存在或已删除')
  data.tokens[id] = encrypt(JSON.stringify(secret))
  write(data)
}

export function addAccount(input: AccountInput): Account {
  const data = read()
  const email = input.email.trim().toLowerCase()
  if (data.accounts.some((a) => a.email === email)) {
    throw new Error(`账号 ${email} 已经添加过了。`)
  }
  const oauth = input.authType === 'oauth2'
  if (oauth && !input.refreshToken) {
    throw new Error(`${vendorName(input.oauthVendor)}账号需要先完成授权，才能添加。`)
  }
  if (oauth && input.oauthVendor !== 'google' && !input.clientId) {
    throw new Error(`${vendorName(input.oauthVendor)}账号需要先完成授权，才能添加。`)
  }
  // Google 用内置的桌面应用凭据：用户没填就用内置的，填了就用用户自己的
  const googleCredentials =
    oauth && input.oauthVendor === 'google'
      ? resolveGoogleCredentials({ clientId: input.clientId, clientSecret: input.clientSecret })
      : null
  const clientId = googleCredentials ? googleCredentials.clientId : (input.clientId as string)
  const clientSecret = googleCredentials ? googleCredentials.clientSecret : input.clientSecret
  const account: Account = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    providerId: input.providerId,
    name: input.name.trim() || email.split('@')[0],
    email,
    imap: input.imap,
    smtp: input.smtp,
    color: accountColor(email),
    authType: oauth ? 'oauth2' : 'password',
    ...(oauth ? { clientId, oauthVendor: input.oauthVendor ?? 'microsoft' } : {}),
    createdAt: Date.now(),
  }
  data.accounts.push(account)
  if (oauth) {
    const secret: OAuthSecret = {
      clientId,
      refreshToken: input.refreshToken as string,
      vendor: input.oauthVendor ?? 'microsoft',
      ...(clientSecret ? { clientSecret } : {}),
      ...(input.tenant ? { tenant: input.tenant } : {}),
      ...(input.accessToken
        ? { accessToken: input.accessToken, expiresAt: input.accessTokenExpiresAt ?? Date.now() + 3600 * 1000 }
        : {}),
    }
    data.tokens[account.id] = encrypt(JSON.stringify(secret))
  } else {
    data.secrets[account.id] = encrypt(input.password)
  }
  write(data)
  return account
}

export function removeAccount(id: string): void {
  const data = read()
  data.accounts = data.accounts.filter((a) => a.id !== id)
  delete data.secrets[id]
  delete data.tokens[id]
  write(data)
}
