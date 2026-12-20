import { create } from 'zustand'
import type {
  Account,
  Mailbox,
  MessageDetail,
  MessageSummary,
  PluginActionButton,
  PluginInfo,
} from '../../shared/types'
import { getProvider } from '../../shared/providers'

export interface ComposeAttachment {
  filename: string
  contentType: string
  /** base64 内容 */
  content: string
  size: number
}

export interface ComposeDraft {
  accountId: string
  to: string
  cc: string
  bcc: string
  subject: string
  text: string
  inReplyTo?: string
  references?: string
  attachments: ComposeAttachment[]
}

export interface Selection {
  accountId: string
  mailbox: string
}

export interface PluginCommandOutput {
  ok: boolean
  message: string
  actions?: PluginActionButton[]
}

interface MailHubState {
  accounts: Account[]
  mailboxes: Record<string, Mailbox[]>
  selection: Selection | null
  messages: MessageSummary[]
  total: number
  hasMore: boolean
  current: MessageSummary | null
  detail: MessageDetail | null
  checked: number[]
  keyword: string
  loadingList: boolean
  loadingDetail: boolean
  syncing: boolean
  error: string | null
  toast: string | null
  addOpen: boolean
  compose: ComposeDraft | null
  plugins: PluginInfo[]
  pluginsDir: string
  pluginsOpen: boolean
  pluginOutput: PluginCommandOutput | null

  init: () => Promise<void>
  refreshMailboxes: (accountId: string) => Promise<void>
  selectMailbox: (accountId: string, mailbox: string) => Promise<void>
  reload: () => Promise<void>
  loadMore: () => Promise<void>
  setKeyword: (keyword: string) => void
  runSearch: () => Promise<void>
  openMessage: (message: MessageSummary) => Promise<void>
  toggleFlag: (message: MessageSummary) => Promise<void>
  toggleChecked: (uid: number) => void
  setChecked: (uids: number[]) => void
  markRead: (uids: number[], unread: boolean) => Promise<void>
  moveTo: (uids: number[], target: string) => Promise<void>
  remove: (uids: number[]) => Promise<void>
  openCompose: (draft?: Partial<ComposeDraft>) => void
  closeCompose: () => void
  patchCompose: (patch: Partial<ComposeDraft>) => void
  sendCompose: () => Promise<boolean>
  setAddOpen: (open: boolean) => void
  addAccount: (input: Parameters<Window['mailhub']['addAccount']>[0]) => Promise<Account>
  removeAccount: (accountId: string) => Promise<void>
  showToast: (message: string) => void
  setError: (message: string | null) => void
  loadPlugins: () => Promise<void>
  reloadPlugins: () => Promise<void>
  setPluginEnabled: (id: string, enabled: boolean) => Promise<void>
  openPluginsDir: () => Promise<void>
  runPluginCommand: (commandId: string, input?: unknown) => Promise<void>
  setPluginsOpen: (open: boolean) => void
  setPluginOutput: (output: PluginCommandOutput | null) => void
}

const PAGE_SIZE = 50
let toastTimer: ReturnType<typeof setTimeout> | null = null

function text(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function inboxOf(mailboxes: Mailbox[]): Mailbox | undefined {
  return mailboxes.find((m) => m.specialUse === 'inbox') ?? mailboxes[0]
}

export const useMailHub = create<MailHubState>((set, get) => ({
  accounts: [],
  mailboxes: {},
  selection: null,
  messages: [],
  total: 0,
  hasMore: false,
  current: null,
  detail: null,
  checked: [],
  keyword: '',
  loadingList: false,
  loadingDetail: false,
  syncing: false,
  error: null,
  toast: null,
  addOpen: false,
  compose: null,
  plugins: [],
  pluginsDir: '',
  pluginsOpen: false,
  pluginOutput: null,

  showToast: (message) => {
    set({ toast: message })
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => set({ toast: null }), 3200)
  },

  setError: (message) => set({ error: message }),

  init: async () => {
    try {
      const accounts = await window.mailhub.listAccounts()
      set({ accounts, mailboxes: {}, selection: null, messages: [], current: null, detail: null })
      for (const account of accounts) {
        await get().refreshMailboxes(account.id)
      }
      const first = accounts[0]
      if (!first) return
      const box = inboxOf(get().mailboxes[first.id] ?? [])
      if (box) await get().selectMailbox(first.id, box.path)
    } catch (err) {
      set({ error: text(err) })
    }
  },

  refreshMailboxes: async (accountId) => {
    set({ syncing: true })
    try {
      const result = await window.mailhub.syncMailboxes(accountId)
      if (result.error) {
        set({ error: result.error })
        return
      }
      set((state) => ({ mailboxes: { ...state.mailboxes, [accountId]: result.mailboxes }, error: null }))
    } catch (err) {
      set({ error: text(err) })
    } finally {
      set({ syncing: false })
    }
  },

  selectMailbox: async (accountId, mailbox) => {
    set({
      selection: { accountId, mailbox },
      messages: [],
      total: 0,
      hasMore: false,
      current: null,
      detail: null,
      checked: [],
    })
    await get().reload()
  },

  reload: async () => {
    const { selection, keyword } = get()
    if (!selection) return
    set({ loadingList: true })
    try {
      const result = await window.mailhub.listMessages({
        accountId: selection.accountId,
        mailbox: selection.mailbox,
        limit: PAGE_SIZE,
        search: keyword.trim() || undefined,
      })
      set({
        messages: result.messages,
        total: result.total,
        hasMore: result.hasMore,
        error: null,
      })
    } catch (err) {
      set({ error: text(err), messages: [], total: 0, hasMore: false })
    } finally {
      set({ loadingList: false })
    }
  },

  loadMore: async () => {
    const { selection, messages, hasMore, keyword, loadingList } = get()
    if (!selection || !hasMore || loadingList || messages.length === 0) return
    const oldest = messages[messages.length - 1].uid
    set({ loadingList: true })
    try {
      const result = await window.mailhub.listMessages({
        accountId: selection.accountId,
        mailbox: selection.mailbox,
        limit: PAGE_SIZE,
        beforeUid: oldest,
        search: keyword.trim() || undefined,
      })
      set((state) => ({
        messages: [...state.messages, ...result.messages],
        hasMore: result.hasMore,
      }))
    } catch (err) {
      set({ error: text(err) })
    } finally {
      set({ loadingList: false })
    }
  },

  setKeyword: (keyword) => set({ keyword }),

  runSearch: async () => {
    set({ current: null, detail: null, checked: [] })
    await get().reload()
  },

  openMessage: async (message) => {
    set({ current: message, loadingDetail: true, detail: null })
    try {
      const detail = await window.mailhub.getMessage(message.accountId, message.mailbox, message.uid)
      set({ detail })
      if (message.unread) {
        await window.mailhub.setFlags(message.accountId, message.mailbox, [message.uid], { unread: false })
        set((state) => ({
          messages: state.messages.map((m) => (m.uid === message.uid ? { ...m, unread: false } : m)),
          current: state.current && state.current.uid === message.uid ? { ...state.current, unread: false } : state.current,
        }))
        const accountId = message.accountId
        set((state) => ({
          mailboxes: {
            ...state.mailboxes,
            [accountId]: (state.mailboxes[accountId] ?? []).map((box) =>
              box.path === message.mailbox && box.unread > 0 ? { ...box, unread: box.unread - 1 } : box,
            ),
          },
        }))
      }
    } catch (err) {
      set({ error: text(err) })
    } finally {
      set({ loadingDetail: false })
    }
  },

  toggleFlag: async (message) => {
    const next = !message.flagged
    try {
      await window.mailhub.setFlags(message.accountId, message.mailbox, [message.uid], { flagged: next })
      set((state) => ({
        messages: state.messages.map((m) => (m.uid === message.uid ? { ...m, flagged: next } : m)),
        current: state.current && state.current.uid === message.uid ? { ...state.current, flagged: next } : state.current,
      }))
    } catch (err) {
      set({ error: text(err) })
    }
  },

  toggleChecked: (uid) =>
    set((state) => ({
      checked: state.checked.includes(uid) ? state.checked.filter((u) => u !== uid) : [...state.checked, uid],
    })),

  setChecked: (uids) => set({ checked: uids }),

  markRead: async (uids, unread) => {
    const { selection } = get()
    if (!selection || uids.length === 0) return
    try {
      await window.mailhub.setFlags(selection.accountId, selection.mailbox, uids, { unread })
      set((state) => ({
        messages: state.messages.map((m) => (uids.includes(m.uid) ? { ...m, unread } : m)),
        checked: [],
      }))
      await get().refreshMailboxes(selection.accountId)
      get().showToast(unread ? '已标记为未读' : '已标记为已读')
    } catch (err) {
      set({ error: text(err) })
    }
  },

  moveTo: async (uids, target) => {
    const { selection } = get()
    if (!selection || uids.length === 0 || !target) return
    try {
      await window.mailhub.moveMessages(selection.accountId, selection.mailbox, uids, target)
      set((state) => ({
        messages: state.messages.filter((m) => !uids.includes(m.uid)),
        current: state.current && uids.includes(state.current.uid) ? null : state.current,
        detail: state.current && uids.includes(state.current.uid) ? null : state.detail,
        checked: [],
      }))
      await get().refreshMailboxes(selection.accountId)
      get().showToast(`已移动 ${uids.length} 封邮件`)
    } catch (err) {
      set({ error: text(err) })
    }
  },

  remove: async (uids) => {
    const { selection } = get()
    if (!selection || uids.length === 0) return
    try {
      await window.mailhub.deleteMessages(selection.accountId, selection.mailbox, uids)
      set((state) => ({
        messages: state.messages.filter((m) => !uids.includes(m.uid)),
        current: state.current && uids.includes(state.current.uid) ? null : state.current,
        detail: state.current && uids.includes(state.current.uid) ? null : state.detail,
        checked: [],
      }))
      await get().refreshMailboxes(selection.accountId)
      get().showToast(`已删除 ${uids.length} 封邮件`)
    } catch (err) {
      set({ error: text(err) })
    }
  },

  openCompose: (draft) => {
    const { accounts, selection, current } = get()
    const accountId = draft?.accountId ?? selection?.accountId ?? current?.accountId ?? accounts[0]?.id ?? ''
    set({
      compose: {
        accountId,
        to: draft?.to ?? '',
        cc: draft?.cc ?? '',
        bcc: draft?.bcc ?? '',
        subject: draft?.subject ?? '',
        text: draft?.text ?? '',
        inReplyTo: draft?.inReplyTo,
        references: draft?.references,
        attachments: draft?.attachments ?? [],
      },
    })
  },

  closeCompose: () => set({ compose: null }),

  patchCompose: (patch) =>
    set((state) => ({ compose: state.compose ? { ...state.compose, ...patch } : null })),

  sendCompose: async () => {
    const { compose } = get()
    if (!compose) return false
    try {
      const result = await window.mailhub.sendMessage({
        accountId: compose.accountId,
        to: compose.to,
        cc: compose.cc,
        bcc: compose.bcc,
        subject: compose.subject,
        text: compose.text,
        inReplyTo: compose.inReplyTo,
        references: compose.references,
        attachments: compose.attachments.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      })
      if (!result.ok) {
        set({ error: result.message })
        return false
      }
      set({ compose: null, error: null })
      get().showToast('邮件已发送')
      return true
    } catch (err) {
      set({ error: text(err) })
      return false
    }
  },

  setAddOpen: (open) => set({ addOpen: open }),

  addAccount: async (input) => {
    const account = await window.mailhub.addAccount(input)
    set((state) => ({ accounts: [...state.accounts, account], addOpen: false }))
    await get().refreshMailboxes(account.id)
    const box = inboxOf(get().mailboxes[account.id] ?? [])
    if (box) await get().selectMailbox(account.id, box.path)
    get().showToast(`已添加 ${getProvider(account.providerId).name}`)
    return account
  },

  removeAccount: async (accountId) => {
    try {
      await window.mailhub.removeAccount(accountId)
      const accounts = get().accounts.filter((a) => a.id !== accountId)
      const mailboxes = { ...get().mailboxes }
      delete mailboxes[accountId]
      set({ accounts, mailboxes, selection: null, messages: [], current: null, detail: null, checked: [] })
      const next = accounts[0]
      if (next) {
        const box = inboxOf(mailboxes[next.id] ?? [])
        if (box) await get().selectMailbox(next.id, box.path)
      }
      get().showToast('账号已移除')
    } catch (err) {
      set({ error: text(err) })
    }
  },

  loadPlugins: async () => {
    try {
      const result = await window.mailhub.listPlugins()
      set({ plugins: result.plugins, pluginsDir: result.dir })
    } catch (err) {
      set({ error: text(err) })
    }
  },

  reloadPlugins: async () => {
    try {
      const result = await window.mailhub.reloadPlugins()
      set({ plugins: result.plugins, pluginsDir: result.dir })
      get().showToast('已重新扫描插件')
    } catch (err) {
      set({ error: text(err) })
    }
  },

  setPluginEnabled: async (id, enabled) => {
    try {
      const result = await window.mailhub.setPluginEnabled(id, enabled)
      set({ plugins: result.plugins, pluginsDir: result.dir })
    } catch (err) {
      set({ error: text(err) })
    }
  },

  openPluginsDir: async () => {
    try {
      await window.mailhub.openPluginsDir()
    } catch (err) {
      set({ error: text(err) })
    }
  },

  runPluginCommand: async (commandId, input) => {
    try {
      const result = await window.mailhub.invokePluginCommand(commandId, input)
      set({ pluginOutput: result })
      if (!result.ok) set({ error: result.message })
    } catch (err) {
      const message = text(err)
      set({ error: message, pluginOutput: { ok: false, message } })
    }
  },

  setPluginsOpen: (open) => set({ pluginsOpen: open }),
  setPluginOutput: (output) => set({ pluginOutput: output }),
}))
