import { describe, expect, it } from 'vitest'
import { PROVIDERS, accountColor, detectProvider, getProvider } from '../src/shared/providers'

describe('厂商预设', () => {
  it('除自定义外每个预设都有 IMAP 与 SMTP 配置', () => {
    for (const p of PROVIDERS) {
      if (p.id === 'custom') continue
      expect(p.imap.host, p.id).not.toBe('')
      expect(p.smtp.host, p.id).not.toBe('')
      expect(p.imap.port).toBeGreaterThan(0)
      expect(p.smtp.port).toBeGreaterThan(0)
    }
  })

  it('网易系使用 SSL 端口', () => {
    expect(getProvider('163').imap).toEqual({ host: 'imap.163.com', port: 993, secure: true })
    expect(getProvider('163').smtp).toEqual({ host: 'smtp.163.com', port: 465, secure: true })
    expect(getProvider('126').imap.host).toBe('imap.126.com')
    expect(getProvider('yeah').imap.host).toBe('imap.yeah.net')
  })

  it('Outlook 与 iCloud 的 SMTP 走 587 明文升级', () => {
    expect(getProvider('outlook').smtp).toEqual({ host: 'smtp.office365.com', port: 587, secure: false })
    expect(getProvider('icloud').smtp.secure).toBe(false)
  })

  it('未知厂商编号回退到自定义', () => {
    expect(getProvider('nope' as never).id).toBe('custom')
  })

  it('Outlook 走 OAuth2，提示里不再让人用应用密码', () => {
    const outlook = getProvider('outlook')
    expect(outlook.authType).toBe('oauth2')
    expect(outlook.authHint).toMatch(/OAuth2/)
    expect(outlook.authHint).not.toMatch(/应用密码/)
    expect(getProvider('163').authType).toBeUndefined()
  })

  it('Gmail 走 Google OAuth2，提示写明邮件全权限范围', () => {
    const gmail = getProvider('gmail')
    expect(gmail.authType).toBe('oauth2')
    expect(gmail.oauthVendor).toBe('google')
    expect(gmail.authHint).toMatch(/https:\/\/mail\.google\.com\//)
  })

  it('两家 OAuth2 厂商标记不同', () => {
    expect(getProvider('outlook').oauthVendor).toBeUndefined()
    expect(getProvider('gmail').oauthVendor).toBe('google')
  })
})

describe('按地址识别厂商', () => {
  it('识别常见域名', () => {
    expect(detectProvider('a@163.com')?.id).toBe('163')
    expect(detectProvider('a@126.com')?.id).toBe('126')
    expect(detectProvider('a@yeah.net')?.id).toBe('yeah')
    expect(detectProvider('a@qq.com')?.id).toBe('qq')
    expect(detectProvider('a@foxmail.com')?.id).toBe('foxmail')
    expect(detectProvider('a@outlook.com')?.id).toBe('outlook')
    expect(detectProvider('a@gmail.com')?.id).toBe('gmail')
    expect(detectProvider('A@163.COM')?.id).toBe('163')
  })

  it('未知域名与非法地址返回 null', () => {
    expect(detectProvider('a@example.org')).toBeNull()
    expect(detectProvider('not-an-email')).toBeNull()
    expect(detectProvider('a@')).toBeNull()
  })
})

describe('账号配色', () => {
  it('同一地址颜色稳定，不同地址颜色不同', () => {
    expect(accountColor('a@163.com')).toBe(accountColor('a@163.com'))
    expect(accountColor('a@163.com')).not.toBe(accountColor('b@qq.com'))
    expect(accountColor('a@163.com')).toMatch(/^#[0-9A-F]{6}$/i)
  })
})
