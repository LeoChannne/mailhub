import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GOOGLE_SCOPES,
  authorizeWithLoopback,
  base64UrlEncode,
  buildAuthUrl,
  createPkce,
  describeGoogleError,
  exchangeCodeForToken,
  refreshGoogleToken,
} from '../src/main/mail/google-oauth'
import {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  resolveGoogleCredentials,
} from '../src/main/mail/google-client'

describe('Google PKCE 参数', () => {
  it('base64url 编码去掉填充并替换 URL 非法字符', () => {
    expect(base64UrlEncode(Buffer.from([0xfb, 0xff, 0xbf]))).toBe('-_-_')
    expect(base64UrlEncode(Buffer.from('a'))).toBe('YQ')
    expect(base64UrlEncode(Buffer.from('ab'))).toBe('YWI')
  })

  it('verifier 随机且 challenge 是它的 SHA-256 摘要', () => {
    const pkce = createPkce()
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43)
    expect(pkce.codeChallengeMethod).toBe('S256')
    const expected = createHash('sha256').update(pkce.codeVerifier).digest()
    expect(base64UrlEncode(expected)).toBe(pkce.codeChallenge)
  })

  it('可注入随机源，便于固定输出', () => {
    const pkce = createPkce(() => Buffer.from('12345678901234567890123456789012'))
    expect(pkce.codeVerifier).toBe(base64UrlEncode(Buffer.from('12345678901234567890123456789012')))
  })
})

describe('Google 凭据解析', () => {
  it('不填就用内置的桌面应用凭据', () => {
    expect(resolveGoogleCredentials({})).toEqual({
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
    })
  })

  it('空串等同于没填，同样回退到内置凭据', () => {
    expect(resolveGoogleCredentials({ clientId: '  ', clientSecret: '' })).toEqual({
      clientId: GOOGLE_CLIENT_ID,
      clientSecret: GOOGLE_CLIENT_SECRET,
    })
  })

  it('用户填了自己的 Client ID 与 Secret 就用用户的', () => {
    expect(
      resolveGoogleCredentials({ clientId: 'mine.apps.googleusercontent.com', clientSecret: 'mine-secret' }),
    ).toEqual({ clientId: 'mine.apps.googleusercontent.com', clientSecret: 'mine-secret' })
  })

  it('只换了 Client ID 没填 Secret，就不带 Secret 发请求', () => {
    expect(resolveGoogleCredentials({ clientId: 'mine.apps.googleusercontent.com' })).toEqual({
      clientId: 'mine.apps.googleusercontent.com',
    })
  })
})

describe('Google 授权地址', () => {
  it('包含离线授权、PKCE 与 state 参数', () => {
    const url = new URL(
      buildAuthUrl({
        clientId: 'client-id.apps.googleusercontent.com',
        redirectUri: 'http://127.0.0.1:53219',
        codeChallenge: 'challenge-value',
        state: 'state-value',
      }),
    )
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toBe('challenge-value')
    expect(url.searchParams.get('state')).toBe('state-value')
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:53219')
    expect(url.searchParams.get('response_type')).toBe('code')
  })

  it('权限范围用邮件全权限，IMAP/SMTP 不支持更窄的范围', () => {
    expect(GOOGLE_SCOPES).toEqual(['https://mail.google.com/'])
    const url = buildAuthUrl({
      clientId: 'cid',
      redirectUri: 'http://127.0.0.1:1',
      codeChallenge: 'cc',
      state: 'st',
    })
    expect(url).toContain('scope=https%3A%2F%2Fmail.google.com%2F')
  })
})

describe('Google 错误码翻译', () => {
  it('凭据错误与回环地址不匹配各自指向明确原因', () => {
    expect(describeGoogleError('invalid_client', '')).toMatch(/Client ID 或 Client Secret/)
    expect(describeGoogleError('redirect_uri_mismatch', '')).toMatch(/桌面应用/)
  })

  it('刷新令牌失效要求重新授权', () => {
    expect(describeGoogleError('invalid_grant', '')).toMatch(/重新授权/)
  })

  it('权限范围不对时点明必须是邮件全权限', () => {
    expect(describeGoogleError('invalid_scope', '')).toMatch(/mail\.google\.com/)
  })

  it('用户拒绝与未知错误分别处理', () => {
    expect(describeGoogleError('access_denied', '')).toMatch(/拒绝/)
    expect(describeGoogleError('weird_error', 'first line\nsecond line')).toBe('first line')
    expect(describeGoogleError('weird_error', '')).toBe('Google 授权失败（weird_error）')
  })
})

describe('Google 令牌换取', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('授权码换令牌时带上 code_verifier 与 client_secret', async () => {
    let seen = ''
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      seen = init.body
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
      }
    })
    const token = await exchangeCodeForToken({
      clientId: 'cid',
      clientSecret: 'secret',
      code: 'the-code',
      codeVerifier: 'verifier',
      redirectUri: 'http://127.0.0.1:1234',
    })
    expect(token.accessToken).toBe('at')
    expect(token.refreshToken).toBe('rt')
    const body = new URLSearchParams(seen)
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('the-code')
    expect(body.get('code_verifier')).toBe('verifier')
    expect(body.get('client_secret')).toBe('secret')
    expect(body.get('redirect_uri')).toBe('http://127.0.0.1:1234')
  })

  it('没有刷新令牌时报错，提示确认同意屏幕状态', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ access_token: 'at', expires_in: 3600 }),
    }))
    await expect(
      exchangeCodeForToken({
        clientId: 'cid',
        code: 'c',
        codeVerifier: 'v',
        redirectUri: 'http://127.0.0.1:1',
      }),
    ).rejects.toThrow(/刷新令牌/)
  })

  it('刷新令牌不返回新的就沿用旧的', async () => {
    let seen = ''
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      seen = init.body
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ access_token: 'at2', expires_in: 3600 }),
      }
    })
    const token = await refreshGoogleToken({ clientId: 'cid', refreshToken: 'old-rt' })
    expect(token.accessToken).toBe('at2')
    expect(token.refreshToken).toBe('old-rt')
    expect(new URLSearchParams(seen).get('grant_type')).toBe('refresh_token')
  })

  it('刷新失败时抛出可读的错误原因', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: 'invalid_grant', error_description: 'Bad Request' }),
    }))
    await expect(refreshGoogleToken({ clientId: 'cid', refreshToken: 'rt' })).rejects.toThrow(/重新授权/)
  })
})

describe('Google 回环授权', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('浏览器回调带回授权码后拿到令牌', async () => {
    let tokenBody = ''
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      if (String(url).includes('googleapis.com')) {
        tokenBody = init.body
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
        }
      }
      return realFetch(url, init as RequestInit)
    })
    let authUrl = ''
    const promise = authorizeWithLoopback({
      clientId: 'cid',
      clientSecret: 'secret',
      openUrl: (url) => {
        authUrl = url
      },
    })
    // 等授权地址生成后取回环地址与 state，模拟浏览器完成授权后回调
    await new Promise((resolve) => setTimeout(resolve, 50))
    const parsed = new URL(authUrl)
    const redirectUri = parsed.searchParams.get('redirect_uri') as string
    const state = parsed.searchParams.get('state') as string
    const callback = await fetch(`${redirectUri}/?code=the-code&state=${encodeURIComponent(state)}`)
    expect(callback.status).toBe(200)
    const token = await promise
    expect(token.accessToken).toBe('at')
    expect(token.refreshToken).toBe('rt')
    expect(new URLSearchParams(tokenBody).get('code')).toBe('the-code')
  })

  it('state 不匹配时拒绝授权', async () => {
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      if (String(url).includes('googleapis.com')) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 }),
        }
      }
      return realFetch(url, init as RequestInit)
    })
    let authUrl = ''
    const promise = authorizeWithLoopback({
      clientId: 'cid',
      openUrl: (url) => {
        authUrl = url
      },
    })
    // 立刻挂上拒绝处理器，避免回调先于断言到达时变成未捕获拒绝
    const settled = promise.catch((err: unknown) => err)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const parsed = new URL(authUrl)
    const redirectUri = parsed.searchParams.get('redirect_uri') as string
    const callback = await fetch(`${redirectUri}/?code=the-code&state=wrong`)
    expect(callback.status).toBe(400)
    const err = await settled
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/状态校验失败/)
  })
})