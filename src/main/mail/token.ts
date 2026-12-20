import { getOAuth, saveOAuth } from '../store'
import { refreshAccessToken } from './oauth'
import { refreshGoogleToken } from './google-oauth'
import { resolveGoogleCredentials } from './google-client'

export interface AccessTokenInfo {
  accessToken: string
  expiresAt: number
}

/** 提前两分钟换新令牌，避免令牌在握手途中过期 */
const SKEW_MS = 2 * 60 * 1000

const inflight = new Map<string, Promise<AccessTokenInfo>>()

/**
 * 取账号可用的访问令牌：没过期直接用，过期或强制刷新时用刷新令牌换新并落盘。
 * 同一账号的并发调用只发一次刷新请求。
 */
export async function getAccessToken(accountId: string, force = false): Promise<AccessTokenInfo> {
  const secret = getOAuth(accountId)
  if (!force && secret.accessToken && secret.expiresAt && secret.expiresAt - SKEW_MS > Date.now()) {
    return { accessToken: secret.accessToken, expiresAt: secret.expiresAt }
  }
  const running = inflight.get(accountId)
  if (running) return running
  const task = (async (): Promise<AccessTokenInfo> => {
    try {
      // 不同厂商的令牌端点和参数不一样，按保存下来的厂商分发
      const token =
        secret.vendor === 'google'
          ? await refreshGoogleToken({
              ...resolveGoogleCredentials({
                clientId: secret.clientId,
                clientSecret: secret.clientSecret,
              }),
              refreshToken: secret.refreshToken,
            })
          : await refreshAccessToken(secret.clientId, secret.refreshToken, secret.tenant)
      saveOAuth(accountId, {
        clientId: secret.clientId,
        refreshToken: token.refreshToken ?? secret.refreshToken,
        accessToken: token.accessToken,
        expiresAt: token.expiresAt,
        vendor: secret.vendor,
        ...(secret.clientSecret ? { clientSecret: secret.clientSecret } : {}),
        ...(secret.tenant ? { tenant: secret.tenant } : {}),
      })
      return { accessToken: token.accessToken, expiresAt: token.expiresAt }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(/失效|重新授权|invalid_grant/i.test(message) ? `${message} 请移除该账号后重新添加并授权。` : message)
    } finally {
      inflight.delete(accountId)
    }
  })()
  inflight.set(accountId, task)
  return task
}
