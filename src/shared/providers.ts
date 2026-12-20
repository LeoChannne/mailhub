import type { ProviderId, ProviderPreset } from './types'

/**
 * 常见邮箱厂商的 IMAP/SMTP 预设。
 * 端口与主机来自各厂商公开的客户端设置文档；使用前请以厂商当前文档为准。
 */
export const PROVIDERS: ProviderPreset[] = [
  {
    id: '163',
    name: '网易邮箱',
    domains: ['163.com'],
    imap: { host: 'imap.163.com', port: 993, secure: true },
    smtp: { host: 'smtp.163.com', port: 465, secure: true },
    authHint: '请在网易邮箱网页版「设置 → POP3/IMAP/SMTP」中开启 IMAP 服务并生成授权码，用授权码登录。',
    helpUrl: 'https://mail.163.com/html/setting.html',
  },
  {
    id: '126',
    name: '网易邮箱 126',
    domains: ['126.com'],
    imap: { host: 'imap.126.com', port: 993, secure: true },
    smtp: { host: 'smtp.126.com', port: 465, secure: true },
    authHint: '需要在网页版设置中开启 IMAP/SMTP 服务并生成授权码。',
  },
  {
    id: 'yeah',
    name: '网易邮箱 yeah.net',
    domains: ['yeah.net'],
    imap: { host: 'imap.yeah.net', port: 993, secure: true },
    smtp: { host: 'smtp.yeah.net', port: 465, secure: true },
    authHint: '需要在网页版设置中开启 IMAP/SMTP 服务并生成授权码。',
  },
  {
    id: 'qq',
    name: 'QQ 邮箱',
    domains: ['qq.com', 'vip.qq.com'],
    imap: { host: 'imap.qq.com', port: 993, secure: true },
    smtp: { host: 'smtp.qq.com', port: 465, secure: true },
    authHint: '请在 QQ 邮箱网页版「设置 → 账户」中开启 IMAP/SMTP 服务并生成授权码。',
    helpUrl: 'https://service.mail.qq.com/detail/0/339',
  },
  {
    id: 'foxmail',
    name: 'Foxmail 邮箱',
    domains: ['foxmail.com'],
    imap: { host: 'imap.qq.com', port: 993, secure: true },
    smtp: { host: 'smtp.qq.com', port: 465, secure: true },
    authHint: 'Foxmail 邮箱使用 QQ 邮箱的服务器，需在 QQ 邮箱设置中生成授权码。',
  },
  {
    id: 'sina',
    name: '新浪邮箱',
    domains: ['sina.com', 'sina.cn'],
    imap: { host: 'imap.sina.com', port: 993, secure: true },
    smtp: { host: 'smtp.sina.com', port: 465, secure: true },
    authHint: '请在网页版设置中开启 IMAP/SMTP 服务，使用授权码登录。',
  },
  {
    id: 'sohu',
    name: '搜狐邮箱',
    domains: ['sohu.com'],
    imap: { host: 'imap.sohu.com', port: 993, secure: true },
    smtp: { host: 'smtp.sohu.com', port: 465, secure: true },
    authHint: '请在网页版设置中开启 IMAP/SMTP 服务，使用授权码登录。',
  },
  {
    id: 'aliyun',
    name: '阿里邮箱',
    domains: ['aliyun.com'],
    imap: { host: 'imap.qiye.aliyun.com', port: 993, secure: true },
    smtp: { host: 'smtp.qiye.aliyun.com', port: 465, secure: true },
    authHint: '个人版使用 imap.aliyun.com；企业版使用 imap.qiye.aliyun.com。需开启 IMAP 并使用专用密码。',
  },
  {
    id: '139',
    name: '139 邮箱',
    domains: ['139.com'],
    imap: { host: 'imap.139.com', port: 993, secure: true },
    smtp: { host: 'smtp.139.com', port: 465, secure: true },
    authHint: '请在网页版设置中开启 IMAP/SMTP 服务并生成授权码。',
  },
  {
    id: '189',
    name: '189 邮箱',
    domains: ['189.cn'],
    imap: { host: 'imap.189.cn', port: 993, secure: true },
    smtp: { host: 'smtp.189.cn', port: 465, secure: true },
    authHint: '请在网页版设置中开启 IMAP/SMTP 服务并生成授权码。',
  },
  {
    id: 'outlook',
    name: 'Outlook / Hotmail',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    authType: 'oauth2',
    authHint: '微软已关闭密码登录，必须通过 Microsoft 账号授权（OAuth2）接入。填写你自己注册的 Azure 应用 Client ID 后获取授权码。',
    helpUrl: 'https://learn.microsoft.com/entra/identity-platform/quickstart-register-app',
  },
  {
    id: 'gmail',
    name: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    authType: 'oauth2',
    oauthVendor: 'google',
    authHint: '使用 MailHub 内置的 Google 桌面应用凭据走 OAuth2 授权，无需填写 Client ID；权限范围是 https://mail.google.com/（IMAP/SMTP 不支持更窄的范围）；中国大陆网络环境下可能无法直连。',
    helpUrl: 'https://support.google.com/accounts/answer/185833',
  },
  {
    id: 'icloud',
    name: 'iCloud 邮箱',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
    authHint: '需使用 Apple 账户的 App 专用密码。',
  },
  {
    id: 'yahoo',
    name: 'Yahoo 邮箱',
    domains: ['yahoo.com', 'ymail.com'],
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    authHint: '需在账户安全设置中生成应用密码。',
  },
  {
    id: 'custom',
    name: '其他邮箱（手动配置）',
    domains: [],
    imap: { host: '', port: 993, secure: true },
    smtp: { host: '', port: 465, secure: true },
    authHint: '请填写邮箱服务商提供的 IMAP/SMTP 服务器地址，通常使用授权码或应用密码登录。',
  },
]

const DOMAIN_MAP = new Map<string, ProviderPreset>()
for (const p of PROVIDERS) {
  for (const d of p.domains) {
    if (!DOMAIN_MAP.has(d)) DOMAIN_MAP.set(d, p)
  }
}

export function getProvider(id: ProviderId): ProviderPreset {
  const found = PROVIDERS.find((p) => p.id === id)
  return found ?? PROVIDERS[PROVIDERS.length - 1]
}

/** 按邮箱地址的域名匹配厂商预设；无法匹配时返回 null。 */
export function detectProvider(email: string): ProviderPreset | null {
  const at = email.lastIndexOf('@')
  if (at < 0) return null
  const domain = email.slice(at + 1).trim().toLowerCase()
  if (!domain) return null
  return DOMAIN_MAP.get(domain) ?? null
}

/** 账号头像标识色，按邮箱地址稳定取值。 */
export function accountColor(email: string): string {
  const palette = ['#0D9488', '#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#0891B2', '#4F46E5', '#65A30D']
  let hash = 0
  for (let i = 0; i < email.length; i++) hash = (hash * 31 + email.charCodeAt(i)) >>> 0
  return palette[hash % palette.length]
}
