import type {
  Account,
  AccountInput,
  DeviceCodeInfo,
  GoogleOAuthInput,
  GoogleOAuthResult,
  MessageDetail,
  MessageListResult,
  MessageSummary,
  OAuthPollInput,
  OAuthPollResult,
  OAuthStartInput,
  PluginEvent,
  PluginCommandResult,
  PluginListResult,
  SendInput,
  SyncResult,
} from './types'

export interface ListQuery {
  accountId: string
  mailbox: string
  limit?: number
  beforeUid?: number
  search?: string
}

export interface FlagPatch {
  unread?: boolean
  flagged?: boolean
  answered?: boolean
}

/** 预加载脚本暴露给渲染进程的接口，主进程与界面共用同一份签名。 */
export interface MailHubApi {
  listAccounts(): Promise<Account[]>
  addAccount(input: AccountInput): Promise<Account>
  removeAccount(accountId: string): Promise<void>
  testAccount(input: AccountInput): Promise<{ ok: boolean; message: string }>
  startOAuth(input: OAuthStartInput): Promise<DeviceCodeInfo>
  pollOAuth(input: OAuthPollInput): Promise<OAuthPollResult>
  startGoogleOAuth(input: GoogleOAuthInput): Promise<GoogleOAuthResult>
  syncMailboxes(accountId: string): Promise<SyncResult>
  listMessages(query: ListQuery): Promise<MessageListResult>
  getMessage(accountId: string, mailbox: string, uid: number): Promise<MessageDetail>
  setFlags(accountId: string, mailbox: string, uids: number[], patch: FlagPatch): Promise<void>
  moveMessages(accountId: string, mailbox: string, uids: number[], target: string): Promise<void>
  deleteMessages(accountId: string, mailbox: string, uids: number[]): Promise<void>
  sendMessage(input: SendInput): Promise<{ ok: boolean; message: string }>
  downloadAttachment(accountId: string, mailbox: string, uid: number, index: number): Promise<string>
  searchMessages(accountId: string, keyword: string, mailboxes: string[]): Promise<MessageSummary[]>
  minimize(): void
  maximize(): void
  close(): void
  listPlugins(): Promise<PluginListResult>
  reloadPlugins(): Promise<PluginListResult>
  setPluginEnabled(id: string, enabled: boolean): Promise<PluginListResult>
  openPluginsDir(): Promise<void>
  invokePluginCommand(commandId: string, input?: unknown): Promise<PluginCommandResult>
  onPluginEvent(callback: (event: PluginEvent) => void): () => void
}
