export type ProviderId =
  | '163' | '126' | 'yeah' | 'qq' | 'foxmail' | 'sina' | 'sohu' | 'aliyun' | '139' | '189' | 'outlook' | 'hotmail' | 'gmail' | 'icloud' | 'yahoo' | 'custom'

export interface ServerConfig {
  host: string
  port: number
  secure: boolean
}

/** OAuth2 厂商 */
export type OAuthVendor = 'microsoft' | 'google'

export interface ProviderPreset {
  id: ProviderId
  name: string
  /** 匹配邮箱域名后缀；空数组表示需手动选择 */
  domains: string[]
  imap: ServerConfig
  smtp: ServerConfig
  /** 登录凭据类型说明，展示在添加账号界面 */
  authHint: string
  /** 登录方式；缺省为密码（授权码/应用密码） */
  authType?: 'password' | 'oauth2'
  /** OAuth2 厂商：microsoft 走设备码，google 走回环地址 + PKCE */
  oauthVendor?: OAuthVendor
  helpUrl?: string
}

export interface Account {
  id: string
  providerId: ProviderId
  /** 显示名 */
  name: string
  email: string
  imap: ServerConfig
  smtp: ServerConfig
  /** 头像标识色 */
  color: string
  /** 登录方式：password=授权码/应用密码；oauth2=微软设备码授权 */
  authType: 'password' | 'oauth2'
  /** OAuth2 账号使用的应用（客户端）ID */
  clientId?: string
  /** OAuth2 厂商 */
  oauthVendor?: OAuthVendor
  createdAt: number
}

export interface AccountInput {
  providerId: ProviderId
  name: string
  email: string
  password: string
  authType?: 'password' | 'oauth2'
  /** OAuth2 应用（客户端）ID */
  clientId?: string
  /** OAuth2 厂商 */
  oauthVendor?: OAuthVendor
  /** Google 桌面应用的 Client Secret；随令牌一起加密落盘 */
  clientSecret?: string
  /** 微软租户 */
  tenant?: OAuthTenant
  /** OAuth2 访问令牌；只用于添加前的连接测试 */
  accessToken?: string
  /** 访问令牌过期时间（毫秒时间戳） */
  accessTokenExpiresAt?: number
  /** OAuth2 刷新令牌；添加账号时加密写入本机 */
  refreshToken?: string
  imap: ServerConfig
  smtp: ServerConfig
}

/** 微软授权租户：个人账号用 consumers，企业账号用 organizations */
export type OAuthTenant = 'consumers' | 'common' | 'organizations'

export interface OAuthStartInput {
  clientId: string
  tenant?: OAuthTenant
}

/** 设备码流程第一步的结果：把 userCode 交给用户去浏览器确认 */
export interface DeviceCodeInfo {
  deviceCode: string
  userCode: string
  verificationUri: string
  message: string
  expiresIn: number
  interval: number
}

export interface OAuthPollInput {
  clientId: string
  deviceCode: string
  tenant?: OAuthTenant
}

export interface OAuthPollResult {
  status: 'pending' | 'ok'
  accessToken?: string
  refreshToken?: string
  expiresAt?: number
  /** 轮询太快时微软要求拉长间隔 */
  slowDown?: boolean
  message: string
}

/**
 * Google 回环授权入参。
 * 不填表示使用 MailHub 内置的桌面应用凭据；填了则改用自己的 Google 应用。
 */
export interface GoogleOAuthInput {
  clientId?: string
  clientSecret?: string
}

export interface GoogleOAuthResult {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export type SpecialUse = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'flagged' | ''

export interface Mailbox {
  accountId: string
  path: string
  name: string
  specialUse: SpecialUse
  total: number
  unread: number
  /** 列表排序权重，越小越靠前 */
  order: number
}

export interface MailAddress {
  name: string
  address: string
}

export interface MessageSummary {
  accountId: string
  mailbox: string
  uid: number
  /** 用于列表稳定排序的序号（服务端返回顺序） */
  seq: number
  subject: string
  from: MailAddress[]
  to: MailAddress[]
  date: string | null
  unread: boolean
  flagged: boolean
  answered: boolean
  hasAttachment: boolean
  size: number
  snippet: string
}

export interface Attachment {
  filename: string
  contentType: string
  size: number
  /** 仅正文内联资源或已下载附件使用 */
  content?: string
  encoding?: 'base64'
  contentId?: string
}

export interface MessageDetail extends MessageSummary {
  cc: MailAddress[]
  bcc: MailAddress[]
  replyTo: MailAddress[]
  messageId: string
  inReplyTo: string
  references: string
  text: string
  html: string
  attachments: Attachment[]
}

export interface SendInput {
  accountId: string
  to: string
  cc: string
  bcc: string
  subject: string
  text: string
  html?: string
  inReplyTo?: string
  references?: string
  attachments?: { filename: string; content: string; contentType?: string }[]
}

export interface MessageListResult {
  messages: MessageSummary[]
  total: number
  hasMore: boolean
}

export interface SyncResult {
  accountId: string
  mailboxes: Mailbox[]
  error?: string
}

/** 插件命令（插件注册后由界面调用） */
export interface PluginCommandInfo {
  id: string
  name: string
  description?: string
  /** 交互式命令：在对话面板里反复接收输入 */
  interactive?: boolean
  /** 表单字段：界面先收集这些值，再作为 input 传给命令 */
  fields?: PluginCommandField[]
}

export interface PluginCommandField {
  key: string
  label: string
  type?: 'text' | 'password' | 'url' | 'select'
  placeholder?: string
  required?: boolean
  options?: { label: string; value: string }[]
}

export interface PluginActionButton {
  id: string
  label: string
  danger?: boolean
}

/** 插件命令返回值；run() 可以返回字符串或 { message, actions } */
export interface PluginCommandResult {
  ok: boolean
  message: string
  actions?: PluginActionButton[]
}

export interface PluginInfo {
  id: string
  name: string
  version: string
  description: string
  author?: string
  enabled: boolean
  loaded: boolean
  error?: string
  commands: PluginCommandInfo[]
}

export interface PluginListResult {
  plugins: PluginInfo[]
  dir: string
}

/** 主进程推给界面的插件事件 */
export interface PluginEvent {
  type: 'toast' | 'changed'
  message?: string
}

export const IPC = {
  listAccounts: 'accounts:list',
  addAccount: 'accounts:add',
  removeAccount: 'accounts:remove',
  testAccount: 'accounts:test',
  oauthStart: 'oauth:start',
  oauthPoll: 'oauth:poll',
  oauthGoogleStart: 'oauth:google:start',
  listMailboxes: 'mailboxes:list',
  syncMailboxes: 'mailboxes:sync',
  listMessages: 'messages:list',
  getMessage: 'messages:get',
  setFlags: 'messages:setFlags',
  moveMessages: 'messages:move',
  deleteMessages: 'messages:delete',
  sendMessage: 'messages:send',
  downloadAttachment: 'attachments:download',
  searchMessages: 'messages:search',
  minimize: 'window:minimize',
  maximize: 'window:maximize',
  close: 'window:close',
  listPlugins: 'plugins:list',
  reloadPlugins: 'plugins:reload',
  setPluginEnabled: 'plugins:setEnabled',
  openPluginsDir: 'plugins:openDir',
  invokePluginCommand: 'plugins:invoke',
  pluginEvent: 'plugins:event',
} as const
