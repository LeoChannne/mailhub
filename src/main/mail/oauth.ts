import type { DeviceCodeInfo, OAuthPollResult, OAuthTenant } from '../../shared/types'

/**
 * 微软设备码授权（公共客户端流程）。
 * 这里只做 HTTP 交互，不碰本机存储，方便单测；令牌落盘见 ../store.ts。
 */

const AUTHORITY = 'https://login.microsoftonline.com'

/** IMAP 收信、SMTP 发信、离线刷新三样权限 */
export const MS_SCOPES = [
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
  'offline_access',
]

const CLIENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  /** 访问令牌过期时间（毫秒时间戳） */
  expiresAt: number
}

export function isClientId(value: string): boolean {
  return CLIENT_ID_RE.test(value.trim())
}

export function tokenUrl(tenant: OAuthTenant): string {
  return `${AUTHORITY}/${tenant}/oauth2/v2.0/token`
}

export function deviceCodeUrl(tenant: OAuthTenant): string {
  return `${AUTHORITY}/${tenant}/oauth2/v2.0/devicecode`
}

export function buildBody(params: Record<string, string>): string {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) body.set(key, value)
  return body.toString()
}

/** 微软返回的错误码翻成用户能照着改的中文提示。 */
export function describeOAuthError(code: string, description: string): string {
  const detail = description || ''
  if (/AADSTS700038/.test(detail)) {
    return 'Client ID 无效：请确认填写的是「应用程序(客户端) ID」，且应用支持个人 Microsoft 账号。'
  }
  if (/AADSTS7000218/.test(detail) || /client_assertion|client_secret/i.test(detail)) {
    return '该应用未开启公共客户端流程：请在 Azure 门户「应用注册 → 身份验证 → 高级设置」把「允许公共客户端流」设为「是」。'
  }
  if (/AADSTS700016/.test(detail)) {
    return '找不到该应用：Client ID 与账号类型不匹配，请检查应用支持的账户类型。'
  }
  if (/AADSTS50020/.test(detail)) {
    return '该账号不属于当前租户：请把账号类型改成「通用(common)」，或确认账号所属的 Azure 租户。'
  }
  if (/AADSTS50002/.test(detail)) {
    return '当前租户不允许这个应用登录：请在 Azure 门户把应用分配给该租户的用户，或改用「通用(common)」租户。'
  }
  if (/AADSTS70008/.test(detail) || code === 'expired_token') {
    return '设备码已过期，请重新获取。'
  }
  if (code === 'access_denied') return '你在微软页面上拒绝了授权。'
  if (/AADSTS65001|AADSTS90094/.test(detail)) {
    return '该应用尚未获得你的同意：请在微软授权页点击「接受」。'
  }
  if (code === 'invalid_grant') return '授权已失效：刷新令牌过期或被撤销，需要重新授权。'
  if (code === 'invalid_client') return 'Client ID 不正确，请检查后重试。'
  if (code === 'invalid_scope') {
    return '应用缺少邮件权限：请在 Azure 门户为应用添加 Office 365 Exchange Online 的 IMAP.AccessAsUser.All 与 SMTP.Send 委托权限。'
  }
  const firstLine = detail.split(/\r?\n/)[0].trim()
  return firstLine || `微软授权失败（${code || '未知错误'}）`
}

interface PostResult {
  ok: boolean
  json: Record<string, unknown>
}

async function post(url: string, body: string): Promise<PostResult> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
  })
  const text = await response.text()
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(text) as Record<string, unknown>
  } catch {
    json = { error_description: text.slice(0, 300) }
  }
  return { ok: response.ok, json }
}

function toTokenSet(json: Record<string, unknown>): TokenSet {
  const accessToken = typeof json.access_token === 'string' ? json.access_token : ''
  if (!accessToken) throw new Error('微软没有返回访问令牌。')
  const expiresIn = Number(json.expires_in) || 3600
  return {
    accessToken,
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : undefined,
    expiresAt: Date.now() + expiresIn * 1000,
  }
}

function errorOf(json: Record<string, unknown>): Error {
  return new Error(
    describeOAuthError(
      typeof json.error === 'string' ? json.error : '',
      typeof json.error_description === 'string' ? json.error_description : '',
    ),
  )
}

/** 第一步：申请设备码，用户拿 userCode 去浏览器登录确认。 */
export async function requestDeviceCode(clientId: string, tenant: OAuthTenant = 'consumers'): Promise<DeviceCodeInfo> {
  const id = clientId.trim()
  if (!isClientId(id)) {
    throw new Error('Client ID 格式不对：应形如 00000000-0000-0000-0000-000000000000。')
  }
  const { ok, json } = await post(deviceCodeUrl(tenant), buildBody({ client_id: id, scope: MS_SCOPES.join(' ') }))
  if (!ok) throw errorOf(json)
  return {
    deviceCode: typeof json.device_code === 'string' ? json.device_code : '',
    userCode: typeof json.user_code === 'string' ? json.user_code : '',
    verificationUri: typeof json.verification_uri === 'string' ? json.verification_uri : 'https://microsoft.com/devicelogin',
    message: typeof json.message === 'string' ? json.message : '',
    expiresIn: Number(json.expires_in) || 900,
    interval: Math.max(5, Number(json.interval) || 5),
  }
}

/** 第二步：轮询令牌。用户还没确认时返回 pending，不抛错。 */
export async function pollDeviceCode(
  clientId: string,
  deviceCode: string,
  tenant: OAuthTenant = 'consumers',
): Promise<OAuthPollResult> {
  if (!deviceCode) throw new Error('缺少设备码，请重新获取授权码。')
  const { ok, json } = await post(
    tokenUrl(tenant),
    buildBody({
      client_id: clientId.trim(),
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
    }),
  )
  if (ok) {
    const token = toTokenSet(json)
    return {
      status: 'ok',
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAt: token.expiresAt,
      message: '授权成功',
    }
  }
  const code = typeof json.error === 'string' ? json.error : ''
  if (code === 'authorization_pending') return { status: 'pending', message: '等待你在浏览器里完成授权…' }
  if (code === 'slow_down') return { status: 'pending', slowDown: true, message: '等待你在浏览器里完成授权…' }
  throw errorOf(json)
}

/** 访问令牌过期后用刷新令牌换新的。 */
export async function refreshAccessToken(
  clientId: string,
  refreshToken: string,
  tenant: OAuthTenant = 'consumers',
): Promise<TokenSet> {
  const { ok, json } = await post(
    tokenUrl(tenant),
    buildBody({
      client_id: clientId.trim(),
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      scope: MS_SCOPES.join(' '),
    }),
  )
  if (!ok) throw errorOf(json)
  const token = toTokenSet(json)
  // 微软会滚动发放新的刷新令牌；没返回就沿用旧的
  return { ...token, refreshToken: token.refreshToken ?? refreshToken }
}
