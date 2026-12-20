/**
 * MailHub 内置的 Google 桌面应用（installed client）凭据。
 *
 * 按 Google 的客户端模型：桌面应用的 client_id 是公开标识，桌面应用的 client_secret
 * 也不被视为机密——任何分发出去的客户端都能被提取。应用内直接内置，用户无需在界面上
 * 填写任何凭据；使用者仍可在「高级」里换成自己的 Google 应用。
 *
 * 这组凭据属于 Google Cloud 项目 mailhub-518212。同意屏若停在「测试」状态，只有被
 * 加为测试用户的 Google 账号能授权，且刷新令牌 7 天过期；要给他人使用需在控制台
 * 把同意屏发布到生产并通过验证。
 */
export const GOOGLE_CLIENT_ID =
  "416496494989-uic2c5e9br5rd0suof136m4cmr4n2uqg.apps.googleusercontent.com"

export const GOOGLE_CLIENT_SECRET = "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"

export interface GoogleCredentials {
  clientId: string
  clientSecret?: string
}

/**
 * 决定用哪组凭据：用户填了就用用户的（覆盖内置），没填就用内置的。
 * 换成自己的应用时若没填 secret，就不带 secret 发请求。
 */
export function resolveGoogleCredentials(input: {
  clientId?: string
  clientSecret?: string
}): GoogleCredentials {
  const clientId = (input.clientId ?? "").trim() || GOOGLE_CLIENT_ID
  const secret = (input.clientSecret ?? "").trim()
  if (secret) return { clientId, clientSecret: secret }
  if (clientId === GOOGLE_CLIENT_ID) return { clientId, clientSecret: GOOGLE_CLIENT_SECRET }
  return { clientId }
}