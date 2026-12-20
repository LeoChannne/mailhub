import { contextBridge } from 'electron'
import type { MailHubApi } from '../shared/api'
import type { Account, Mailbox, MessageDetail, MessageSummary, PluginInfo, PluginListResult } from '../shared/types'

/**
 * 仅供自检截图使用的假数据实现（MAILHUB_DEMO=1 时由主进程选用）。
 * 不参与正式运行路径，不发起任何网络请求。
 */

const accounts: Account[] = [
  {
    id: 'demo-163',
    providerId: '163',
    name: '工作邮箱',
    email: 'zhangwei@163.com',
    imap: { host: 'imap.163.com', port: 993, secure: true },
    smtp: { host: 'smtp.163.com', port: 465, secure: true },
   color: '#0D9488',
   createdAt: 0,
    authType: 'password',
 },
  {
    id: 'demo-qq',
    providerId: 'qq',
    name: '个人邮箱',
    email: 'zhangwei@qq.com',
    imap: { host: 'imap.qq.com', port: 993, secure: true },
    smtp: { host: 'smtp.qq.com', port: 465, secure: true },
   color: '#2563EB',
   createdAt: 0,
    authType: 'password',
 },
]

function boxes(accountId: string, inboxTotal: number, inboxUnread: number): Mailbox[] {
  return [
    { accountId, path: 'INBOX', name: '收件箱', specialUse: 'inbox', total: inboxTotal, unread: inboxUnread, order: 0 },
    { accountId, path: 'Sent Messages', name: '已发送', specialUse: 'sent', total: 86, unread: 0, order: 1 },
    { accountId, path: 'Drafts', name: '草稿箱', specialUse: 'drafts', total: 3, unread: 0, order: 2 },
    { accountId, path: 'Junk', name: '垃圾邮件', specialUse: 'junk', total: 12, unread: 2, order: 3 },
    { accountId, path: 'Deleted Messages', name: '已删除', specialUse: 'trash', total: 41, unread: 0, order: 4 },
    { accountId, path: '项目通知', name: '项目通知', specialUse: '', total: 128, unread: 5, order: 5 },
  ]
}

interface Seed {
  from: string
  fromName: string
  subject: string
  snippet: string
  hoursAgo: number
  unread?: boolean
  flagged?: boolean
  attachment?: boolean
}

const SEEDS: Seed[] = [
  {
    from: 'release@ci.example.com',
    fromName: '构建通知',
    subject: '构建 #2841 通过：mailhub 0.1.0',
    snippet: '流水线在 6 分 12 秒内完成全部 42 个任务，产物已归档到制品库。',
    hoursAgo: 0.4,
    unread: true,
  },
  {
    from: 'lin.mei@example.com',
    fromName: '林梅',
    subject: '周四评审会议改到下午三点',
    snippet: '会议室换到 3 号楼 402，议程不变，请带上上周的测试报告。',
    hoursAgo: 1.5,
    unread: true,
    attachment: true,
  },
  {
    from: 'billing@cloud.example.com',
    fromName: '云服务账单',
    subject: '2026 年 11 月账单已出',
    snippet: '本期应付 ¥1,284.60，账单明细见附件，逾期将暂停服务。',
    hoursAgo: 3,
    unread: true,
    flagged: true,
    attachment: true,
  },
  {
    from: 'newsletter@design.example.com',
    fromName: '设计周刊',
    subject: '第 216 期：桌面应用里的留白与密度',
    snippet: '当列表密度提高时，行高与分割线如何配合才能不显得拥挤。',
    hoursAgo: 7,
  },
  {
    from: 'wang.hao@example.com',
    fromName: '王浩',
    subject: 'Re: 接口联调进度确认',
    snippet: '我这边今天下午可以把剩下的两个接口补完，明天上午一起过一遍。',
    hoursAgo: 22,
    unread: true,
  },
  {
    from: 'security@example.com',
    fromName: '安全中心',
    subject: '新设备登录提醒',
    snippet: '您的账号于 12 月 18 日 21:07 在一台 Windows 设备上登录。',
    hoursAgo: 26,
  },
  {
    from: 'hr@example.com',
    fromName: '人事通知',
    subject: '2027 年元旦放假安排',
    snippet: '1 月 1 日至 1 月 3 日放假，共三天，1 月 4 日正常上班。',
    hoursAgo: 50,
  },
  {
    from: 'chen.yu@example.com',
    fromName: '陈宇',
    subject: '季度总结初稿，请查收',
    snippet: '文档里第三节的数据还没更新，其余部分可以先看。',
    hoursAgo: 74,
    flagged: true,
    attachment: true,
  },
  {
    from: 'noreply@forum.example.com',
    fromName: '社区提醒',
    subject: '您关注的话题有 3 条新回复',
    snippet: '「Electron 打包体积优化」下新增了三条回复。',
    hoursAgo: 98,
  },
  {
    from: 'zhao.min@example.com',
    fromName: '赵敏',
    subject: '合同附件请在本周内确认',
    snippet: '法务已经审过一遍，若无异议请回复确认。',
    hoursAgo: 130,
    unread: true,
    attachment: true,
  },
  {
    from: 'report@example.com',
    fromName: '数据周报',
    subject: '第 49 周核心指标',
    snippet: '活跃用户环比上升 4.2%，留存率持平，详见正文表格。',
    hoursAgo: 170,
  },
  {
    from: 'support@example.com',
    fromName: '技术支持',
    subject: '工单 #7712 已解决',
    snippet: '您反馈的同步延迟问题已修复，请确认是否恢复正常。',
    hoursAgo: 210,
  },
]

function summaries(accountId: string): MessageSummary[] {
  const now = Date.now()
  return SEEDS.map((seed, index) => ({
    accountId,
    mailbox: 'INBOX',
    uid: 1200 - index,
    seq: index + 1,
    subject: seed.subject,
    from: [{ name: seed.fromName, address: seed.from }],
    to: [{ name: '张伟', address: accountId === 'demo-163' ? 'zhangwei@163.com' : 'zhangwei@qq.com' }],
    date: new Date(now - seed.hoursAgo * 3600 * 1000).toISOString(),
    unread: seed.unread === true,
    flagged: seed.flagged === true,
    answered: false,
    hasAttachment: seed.attachment === true,
    size: 2048 + index * 733,
    snippet: seed.snippet,
  }))
}

const store: Record<string, MessageSummary[]> = {
  'demo-163': summaries('demo-163'),
  'demo-qq': summaries('demo-qq').slice(0, 6).map((m) => ({ ...m, uid: m.uid - 500 })),
}

function detailOf(message: MessageSummary): MessageDetail {
  const seed = SEEDS.find((s) => s.subject === message.subject) ?? SEEDS[0]
  const paragraphs = [seed.snippet, '如果对以上内容有疑问，可以直接回复本邮件，我会尽快处理。']
  return {
    ...message,
    cc: [],
    bcc: [],
    replyTo: [],
    messageId: `<${message.uid}@example.com>`,
    inReplyTo: '',
    references: '',
    text: paragraphs.join('\n\n'),
    html: paragraphs.map((p) => `<p>${p}</p>`).join(''),
    attachments: seed.attachment
      ? [{ filename: '附件说明.pdf', contentType: 'application/pdf', size: 184320 }]
      : [],
  }
}

const demoPlugins: PluginInfo[] = [
  {
    id: 'hello-mailhub',
    name: '问候 MailHub',
    version: '0.1.0',
    description: '示例插件：注册一条命令，向 MailHub 问个好。',
    author: 'MailHub',
    enabled: true,
    loaded: true,
    commands: [{ id: 'hello-mailhub:greet', name: '打个招呼', description: '在右下角弹出一条问候提示' }],
  },
  {
    id: 'unread-counter',
    name: '未读统计',
    version: '0.1.0',
    description: '统计所有账号的未读邮件数量并列出来。',
    enabled: false,
    loaded: false,
    commands: [{ id: 'unread-counter:count', name: '统计未读', description: '数一数现在还有多少未读邮件' }],
  },
]

function demoPluginState(): PluginListResult {
  return {
    plugins: demoPlugins.map((p) => ({ ...p, commands: [...p.commands] })),
    dir: 'C:\\Users\\Administrator\\AppData\\Roaming\\MailHub\\plugins',
  }
}

const api: MailHubApi = {
  listAccounts: async () => accounts,
  addAccount: async (input) => ({
    id: `demo-${accounts.length}`,
    providerId: input.providerId,
    name: input.name,
    email: input.email,
    imap: input.imap,
    smtp: input.smtp,
   color: '#7C3AED',
   createdAt: Date.now(),
    authType: input.authType === 'oauth2' ? 'oauth2' : 'password',
 }),
  removeAccount: async () => undefined,
  testAccount: async () => ({ ok: true, message: 'IMAP 与 SMTP 连接正常' }),
  startOAuth: async () => ({
    deviceCode: 'demo-device',
    userCode: 'DEMO-1234',
    verificationUri: 'https://microsoft.com/devicelogin',
    message: '演示模式不会真正发起授权。',
    expiresIn: 900,
    interval: 5,
  }),
  pollOAuth: async () => ({ status: 'pending', message: '等待你在浏览器里完成授权…' }),
  startGoogleOAuth: async () => {
    throw new Error('演示模式不会真正发起 Google 授权。')
  },
  syncMailboxes: async (accountId) => ({
    accountId,
    mailboxes: accountId === 'demo-163' ? boxes(accountId, 1284, 5) : boxes(accountId, 326, 2),
  }),
  listMessages: async (query) => {
    let list = store[query.accountId] ?? []
    const keyword = query.search?.trim().toLowerCase()
    if (keyword) {
      list = list.filter((m) =>
        [m.subject, m.snippet, m.from[0]?.address ?? '', m.from[0]?.name ?? '']
          .join(' ')
          .toLowerCase()
          .includes(keyword),
      )
    }
    const total = list.length
    const sorted = [...list].sort((a, b) => b.uid - a.uid)
    const filtered = query.beforeUid === undefined ? sorted : sorted.filter((m) => m.uid < query.beforeUid!)
    const page = filtered.slice(0, query.limit ?? 50)
    return { messages: page, total, hasMore: filtered.length > page.length }
  },
  getMessage: async (accountId, mailbox, uid) => {
    const list = store[accountId] ?? []
    const found = list.find((m) => m.mailbox === mailbox && m.uid === uid) ?? list[0]
    return detailOf(found)
  },
  setFlags: async () => undefined,
  moveMessages: async () => undefined,
  deleteMessages: async () => undefined,
  sendMessage: async () => ({ ok: true, message: '已发送' }),
  downloadAttachment: async () => 'C:\\Users\\Administrator\\Downloads\\MailHub\\附件说明.pdf',
  searchMessages: async () => [],
  listPlugins: async () => demoPluginState(),
  reloadPlugins: async () => demoPluginState(),
  setPluginEnabled: async (id, enabled) => {
    const target = demoPlugins.find((p) => p.id === id)
    if (target) {
      target.enabled = enabled
      target.loaded = enabled
    }
    return demoPluginState()
  },
  openPluginsDir: async () => undefined,
  invokePluginCommand: async (commandId, _input) => {
    const command = demoPlugins.flatMap((p) => p.commands).find((c) => c.id === commandId)
    return command ? { ok: true, message: `已执行：${command.name}` } : { ok: false, message: '找不到插件命令' }
  },
  onPluginEvent: () => () => undefined,
  minimize: () => undefined,
  maximize: () => undefined,
  close: () => undefined,
}

contextBridge.exposeInMainWorld('mailhub', api)
