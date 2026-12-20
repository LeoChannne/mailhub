import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/types'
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
} from '../shared/types'
import type { FlagPatch, ListQuery, MailHubApi } from '../shared/api'

const api: MailHubApi = {
  listAccounts: (): Promise<Account[]> => ipcRenderer.invoke(IPC.listAccounts),
  addAccount: (input: AccountInput): Promise<Account> => ipcRenderer.invoke(IPC.addAccount, input),
  removeAccount: (accountId: string): Promise<void> => ipcRenderer.invoke(IPC.removeAccount, accountId),
  testAccount: (input: AccountInput): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke(IPC.testAccount, input),
  startOAuth: (input: OAuthStartInput): Promise<DeviceCodeInfo> => ipcRenderer.invoke(IPC.oauthStart, input),
  pollOAuth: (input: OAuthPollInput): Promise<OAuthPollResult> => ipcRenderer.invoke(IPC.oauthPoll, input),
  startGoogleOAuth: (input: GoogleOAuthInput): Promise<GoogleOAuthResult> =>
    ipcRenderer.invoke(IPC.oauthGoogleStart, input),
  syncMailboxes: (accountId: string): Promise<SyncResult> => ipcRenderer.invoke(IPC.syncMailboxes, accountId),
  listMessages: (query: ListQuery): Promise<MessageListResult> => ipcRenderer.invoke(IPC.listMessages, query),
  getMessage: (accountId: string, mailbox: string, uid: number): Promise<MessageDetail> =>
    ipcRenderer.invoke(IPC.getMessage, { accountId, mailbox, uid }),
  setFlags: (accountId: string, mailbox: string, uids: number[], patch: FlagPatch): Promise<void> =>
    ipcRenderer.invoke(IPC.setFlags, { accountId, mailbox, uids, patch }),
  moveMessages: (accountId: string, mailbox: string, uids: number[], target: string): Promise<void> =>
    ipcRenderer.invoke(IPC.moveMessages, { accountId, mailbox, uids, target }),
  deleteMessages: (accountId: string, mailbox: string, uids: number[]): Promise<void> =>
    ipcRenderer.invoke(IPC.deleteMessages, { accountId, mailbox, uids }),
  sendMessage: (input: SendInput): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke(IPC.sendMessage, input),
  downloadAttachment: (accountId: string, mailbox: string, uid: number, index: number): Promise<string> =>
    ipcRenderer.invoke(IPC.downloadAttachment, { accountId, mailbox, uid, index }),
  searchMessages: (accountId: string, keyword: string, mailboxes: string[]): Promise<MessageSummary[]> =>
    ipcRenderer.invoke(IPC.searchMessages, { accountId, keyword, mailboxes }),
  listPlugins: (): Promise<PluginListResult> => ipcRenderer.invoke(IPC.listPlugins),
  reloadPlugins: (): Promise<PluginListResult> => ipcRenderer.invoke(IPC.reloadPlugins),
  setPluginEnabled: (id: string, enabled: boolean): Promise<PluginListResult> =>
    ipcRenderer.invoke(IPC.setPluginEnabled, id, enabled),
  openPluginsDir: (): Promise<void> => ipcRenderer.invoke(IPC.openPluginsDir),
  invokePluginCommand: (commandId: string, input?: unknown): Promise<PluginCommandResult> =>
    ipcRenderer.invoke(IPC.invokePluginCommand, commandId, input),
  onPluginEvent: (callback: (event: PluginEvent) => void): (() => void) => {
    const listener = (_event: unknown, payload: PluginEvent): void => callback(payload)
    ipcRenderer.on(IPC.pluginEvent, listener)
    return () => {
      ipcRenderer.removeListener(IPC.pluginEvent, listener)
    }
  },
  minimize: (): void => ipcRenderer.send(IPC.minimize),
  maximize: (): void => ipcRenderer.send(IPC.maximize),
  close: (): void => ipcRenderer.send(IPC.close),
}

contextBridge.exposeInMainWorld('mailhub', api)
