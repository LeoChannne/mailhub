import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { MailHubApi } from './shared/api'

const api: MailHubApi = {
  listAccounts: () => invoke('list_accounts'),
  addAccount: (input) => invoke('add_account', { input }),
  removeAccount: (accountId) => invoke('remove_account', { accountId }),
  testAccount: (input) => invoke('test_account', { input }),
  startOAuth: (input) => invoke('oauth_start', { input }),
  pollOAuth: (input) => invoke('oauth_poll', { input }),
  startGoogleOAuth: (input) => invoke('oauth_google_start', { input }),
  syncMailboxes: (accountId) => invoke('sync_mailboxes', { accountId }),
  listMessages: (query) => invoke('list_messages', { query }),
  getMessage: (accountId, mailbox, uid) => invoke('get_message', { accountId, mailbox, uid }),
  setFlags: (accountId, mailbox, uids, patch) => invoke('set_flags', { accountId, mailbox, uids, patch }),
  moveMessages: (accountId, mailbox, uids, target) => invoke('move_messages', { accountId, mailbox, uids, target }),
  deleteMessages: (accountId, mailbox, uids) => invoke('delete_messages', { accountId, mailbox, uids }),
  sendMessage: (input) => invoke('send_message', { input }),
  downloadAttachment: (accountId, mailbox, uid, index) => invoke('download_attachment', { accountId, mailbox, uid, index }),
  searchMessages: (accountId, keyword, mailboxes) => invoke('search_messages', { accountId, keyword, mailboxes }),
  minimize: () => invoke('minimize'),
  maximize: () => invoke('maximize'),
  close: () => invoke('close'),
  listPlugins: () => invoke('list_plugins'),
  reloadPlugins: () => invoke('reload_plugins'),
  setPluginEnabled: (id, enabled) => invoke('set_plugin_enabled', { id, enabled }),
  openPluginsDir: () => invoke('open_plugins_dir'),
  invokePluginCommand: (commandId, input) => invoke('invoke_plugin_command', { commandId, input }),
  onPluginEvent: (callback) => {
    let unlisten: (() => void) | undefined
    listen<unknown>('plugin-event', (e) => callback(e.payload as never)).then((fn) => { unlisten = fn })
    return () => { unlisten?.() }
  },
}

;(window as unknown as { mailhub: MailHubApi }).mailhub = api
