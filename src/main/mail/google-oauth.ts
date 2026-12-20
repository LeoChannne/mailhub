import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { buildBody } from "./oauth"
import type { TokenSet } from "./oauth"

/**
 * Google 桌面应用 OAuth2：回环地址（loopback）+ PKCE。
 * 只做协议交互，不碰本机存储，方便单测；令牌落盘见 ../store.ts。
 */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
const TOKEN_URL = "https://oauth2.googleapis.com/token"

/** IMAP 收信与 SMTP 发信只能用这个全权限范围，Google 没有更窄的范围 */
export const GOOGLE_SCOPES = ["https://mail.google.com/"]

/** 回环地址固定 127.0.0.1，端口由系统分配，桌面应用不必登记端口 */
export const GOOGLE_LOOPBACK_HOST = "127.0.0.1"

/** 授权等待上限：用户一直没在浏览器确认就放弃 */
const AUTH_TIMEOUT_MS = 5 * 60 * 1000

export interface GooglePkce {
  codeVerifier: string
  codeChallenge: string
  codeChallengeMethod: "S256"
}

export function base64UrlEncode(input: Buffer): string {
  let out = ""
  for (const ch of input.toString("base64")) {
    if (ch === "+") out += "-"
    else if (ch === "/") out += "_"
    else out += ch
  }
  while (out.endsWith("=")) out = out.slice(0, out.length - 1)
  return out
}

/** 生成 PKCE 参数：verifier 随机，challenge 是 verifier 的 SHA-256 摘要 */
export function createPkce(random: (size: number) => Buffer = randomBytes): GooglePkce {
  const codeVerifier = base64UrlEncode(random(32))
  const codeChallenge = base64UrlEncode(createHash("sha256").update(codeVerifier).digest())
  return { codeVerifier, codeChallenge, codeChallengeMethod: "S256" }
}

export function buildAuthUrl(params: {
  clientId: string
  redirectUri: string
  codeChallenge: string
  state: string
  scopes?: string[]
}): string {
  const query = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: (params.scopes ?? GOOGLE_SCOPES).join(" "),
    // offline 才拿得到刷新令牌；consent 保证每次重新发放刷新令牌
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    state: params.state,
  })
  // URLSearchParams 把空格写成 +，OAuth 端点按 %20 解析更稳
  return AUTH_URL + "?" + query.toString().split("+").join("%20")
}

/** Google 返回的错误码翻成用户能照着改的中文提示 */
export function describeGoogleError(code: string, description: string): string {
  const detail = description || ""
  if (code === "invalid_client") {
    return "Client ID 或 Client Secret 不正确：请检查 Google Cloud 控制台「凭据」页里的桌面应用信息。"
  }
  if (code === "invalid_grant") {
    return "授权已失效：刷新令牌过期或被撤销，需要重新授权。"
  }
  if (code === "redirect_uri_mismatch") {
    return "回环地址不被接受：请使用「桌面应用」类型的客户端（下载的 JSON 里 type 应为 installed）。"
  }
  if (code === "access_denied") return "你在 Google 授权页拒绝了授权。"
  if (code === "unauthorized_client") {
    return "该客户端没有可用的授权方式：请确认创建的是「桌面应用」凭据。"
  }
  if (code === "invalid_scope") {
    return "权限范围不对：IMAP/SMTP 登录必须用 https://mail.google.com/ 全权限范围。"
  }
  if (code === "invalid_request") return "请求参数不完整：请重新发起一次授权。"
  if (code === "internal_failure" || code === "temporarily_unavailable") {
    return "Google 服务器暂时不可用，请稍后重试。"
  }
  const firstLine = detail.split("\n")[0].trim()
  return firstLine || "Google 授权失败（" + (code || "未知错误") + "）"
}

interface PostResult {
  ok: boolean
  json: Record<string, unknown>
}

async function post(url: string, body: string): Promise<PostResult> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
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
  const accessToken = typeof json.access_token === "string" ? json.access_token : ""
  if (!accessToken) throw new Error("Google 没有返回访问令牌。")
  const expiresIn = Number(json.expires_in) || 3600
  return {
    accessToken,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : undefined,
    expiresAt: Date.now() + expiresIn * 1000,
  }
}

function errorOf(json: Record<string, unknown>): Error {
  return new Error(
    describeGoogleError(
      typeof json.error === "string" ? json.error : "",
      typeof json.error_description === "string" ? json.error_description : "",
    ),
  )
}

/** 授权码换令牌。桌面应用的 client_secret 不算机密，带上更稳。 */
export async function exchangeCodeForToken(args: {
  clientId: string
  clientSecret?: string
  code: string
  codeVerifier: string
  redirectUri: string
}): Promise<TokenSet> {
  const params: Record<string, string> = {
    code: args.code,
    client_id: args.clientId,
    code_verifier: args.codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: args.redirectUri,
  }
  if (args.clientSecret) params.client_secret = args.clientSecret
  const result = await post(TOKEN_URL, buildBody(params))
  if (!result.ok) throw errorOf(result.json)
  const token = toTokenSet(result.json)
  if (!token.refreshToken) {
    throw new Error("Google 没有返回刷新令牌：请确认同意屏幕已发布应用（或把你自己加为测试用户），然后重新授权。")
  }
  return token
}

/** 访问令牌过期后用刷新令牌换新的。 */
export async function refreshGoogleToken(args: {
  clientId: string
  clientSecret?: string
  refreshToken: string
}): Promise<TokenSet> {
  const params: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: args.refreshToken,
    client_id: args.clientId,
  }
  if (args.clientSecret) params.client_secret = args.clientSecret
  const result = await post(TOKEN_URL, buildBody(params))
  if (!result.ok) throw errorOf(result.json)
  const token = toTokenSet(result.json)
  // Google 一般不重新发放刷新令牌，没返回就沿用旧的
  return { ...token, refreshToken: token.refreshToken ?? args.refreshToken }
}

const PAGE_STYLE = "font-family:system-ui,sans-serif;line-height:1.7;padding:40px;color:#134E4A"

/** 等浏览器把授权码回传到回环地址；用户拒绝或超时都走错误分支。 */
function waitForCallback(server: Server, expectedState: string, timeoutMs: number): Promise<{ code: string }> {
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer)
      server.removeListener("request", onRequest)
      server.removeListener("error", onError)
    }
    const onError = (err: Error): void => {
      cleanup()
      reject(err)
    }
    const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
      const url = new URL(req.url ?? "/", "http://" + GOOGLE_LOOPBACK_HOST)
      const code = url.searchParams.get("code") ?? ""
      const state = url.searchParams.get("state") ?? ""
      const error = url.searchParams.get("error") ?? ""
      const description = url.searchParams.get("error_description") ?? ""
      if (error) {
        cleanup()
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
        res.end(`<p style="${PAGE_STYLE}">授权未完成：${describeGoogleError(error, description)}</p>`)
        reject(new Error(describeGoogleError(error, description)))
        return
      }
      if (!code) {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" })
        res.end(`<p style="${PAGE_STYLE}">没有收到授权码。</p>`)
        return
      }
      if (state !== expectedState) {
        cleanup()
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" })
        res.end(`<p style="${PAGE_STYLE}">授权状态校验失败，请回到 MailHub 重新发起授权。</p>`)
        reject(new Error("授权状态校验失败，请重新发起授权。"))
        return
      }
      cleanup()
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(`<p style="${PAGE_STYLE}">授权成功，可以关闭此页面回到 MailHub。</p>`)
      resolve({ code })
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new Error("授权超时：请在浏览器里完成 Google 授权后重试。"))
    }, timeoutMs)
    server.on("request", onRequest)
    server.on("error", onError)
  })
}

/**
 * 完整的桌面应用授权：本地起一个回环 HTTP 服务，让浏览器把授权码打回来。
 * openUrl 由调用方决定怎么打开浏览器（主进程用系统浏览器）。
 */
export async function authorizeWithLoopback(args: {
  clientId: string
  clientSecret?: string
  openUrl: (url: string) => void
  timeoutMs?: number
}): Promise<TokenSet> {
  const clientId = args.clientId.trim()
  if (!clientId) throw new Error("没有可用的 Google 应用凭据。")
  const pkce = createPkce()
  const state = base64UrlEncode(randomBytes(16))
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, GOOGLE_LOOPBACK_HOST, () => resolve())
  })
  const address = server.address() as AddressInfo
  const redirectUri = "http://" + GOOGLE_LOOPBACK_HOST + ":" + address.port
  const authUrl = buildAuthUrl({ clientId, redirectUri, codeChallenge: pkce.codeChallenge, state })
  try {
    // 先让用户去浏览器确认，再等回调
    args.openUrl(authUrl)
    const callback = await waitForCallback(server, state, args.timeoutMs ?? AUTH_TIMEOUT_MS)
    return await exchangeCodeForToken({
      clientId,
      clientSecret: args.clientSecret,
      code: callback.code,
      codeVerifier: pkce.codeVerifier,
      redirectUri,
    })
  } finally {
    server.close()
  }
}