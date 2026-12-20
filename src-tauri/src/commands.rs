use tauri::{AppHandle, Manager, State};
use serde_json::{json, Value};
use crate::store::AppState;
use crate::{mail, sender, oauth, plugin};

fn err(msg: &str) -> Value { json!({ "ok": false, "message": msg }) }

#[tauri::command]
pub fn list_accounts(state: State<AppState>) -> Vec<Value> { state.accounts.lock().unwrap().clone() }

#[tauri::command]
pub fn add_account(input: Value, state: State<AppState>) -> Result<Value, String> {
  state.add(input)
}

#[tauri::command]
pub fn remove_account(accountId: String, state: State<AppState>) -> Result<(), String> {
  state.remove(&accountId)
}

#[tauri::command]
pub fn test_account(input: Value) -> Value { mail::test_account(&input) }

#[tauri::command]
pub fn oauth_start(input: Value) -> Value { oauth::oauth_start(&input) }

#[tauri::command]
pub fn oauth_poll(input: Value) -> Value { oauth::oauth_poll(&input) }

#[tauri::command]
pub fn oauth_google_start(input: Value) -> Value { oauth::oauth_google_start(&input) }

#[tauri::command]
pub fn sync_mailboxes(accountId: String, state: State<AppState>) -> Value {
  mail::sync_mailboxes(&state, &accountId)
}

#[tauri::command]
pub fn list_messages(query: Value, state: State<AppState>) -> Value {
  match mail::list_messages(&state, &query) { Ok(v) => v, Err(e) => json!({ "messages": [], "total": 0, "hasMore": false, "error": e }) }
}

#[tauri::command]
pub fn get_message(accountId: String, mailbox: String, uid: u64, state: State<AppState>) -> Value {
  match mail::get_message(&state, &accountId, &mailbox, uid) { Ok(v) => v, Err(e) => err(&e) }
}

#[tauri::command]
pub fn set_flags(accountId: String, mailbox: String, uids: Vec<u64>, patch: Value, state: State<AppState>) -> Value {
  match mail::set_flags(&state, &accountId, &mailbox, &uids, &patch) { Ok(_) => json!(null), Err(e) => err(&e) }
}

#[tauri::command]
pub fn move_messages(accountId: String, mailbox: String, uids: Vec<u64>, target: String, state: State<AppState>) -> Value {
  match mail::move_messages(&state, &accountId, &mailbox, &uids, &target) { Ok(_) => json!(null), Err(e) => err(&e) }
}

#[tauri::command]
pub fn delete_messages(accountId: String, mailbox: String, uids: Vec<u64>, state: State<AppState>) -> Value {
  match mail::delete_messages(&state, &accountId, &mailbox, &uids) { Ok(_) => json!(null), Err(e) => err(&e) }
}

#[tauri::command]
pub fn send_message(input: Value, state: State<AppState>) -> Value { sender::send_message(&state, &input) }

#[tauri::command]
pub fn download_attachment(accountId: String, mailbox: String, uid: u64, index: u64, state: State<AppState>) -> String {
  match mail::download_attachment(&state, &accountId, &mailbox, uid, index) { Ok(p) => p, Err(e) => format!("下载失败: {}", e) }
}

#[tauri::command]
pub fn search_messages(accountId: String, keyword: String, mailboxes: Vec<String>, state: State<AppState>) -> Value {
  match mail::search_messages(&state, &accountId, &keyword, &mailboxes) { Ok(v) => v, Err(e) => { let _ = e; json!([]) } }
}

#[tauri::command]
pub fn minimize(app: AppHandle) { if let Some(w) = app.get_webview_window("main") { let _ = w.minimize(); } }

#[tauri::command]
pub fn maximize(app: AppHandle) {
  if let Some(w) = app.get_webview_window("main") {
    let _ = if w.is_maximized().unwrap_or(false) { w.unmaximize() } else { w.maximize() };
  }
}

#[tauri::command]
pub fn close(app: AppHandle) { if let Some(w) = app.get_webview_window("main") { let _ = w.close(); } }

#[tauri::command]
pub fn list_plugins() -> Value { plugin::plugin_info() }

#[tauri::command]
pub fn reload_plugins() -> Value { plugin::plugin_info() }

#[tauri::command]
pub fn set_plugin_enabled(id: String, enabled: bool) -> Value {
  let _ = id;
  plugin::set_plugin_enabled(enabled);
  plugin::plugin_info()
}

#[tauri::command]
pub fn open_plugins_dir() -> Value {
  let dir = dirs::data_dir().unwrap_or_default().join("MailHub").join("plugins");
  if let Err(e) = std::fs::create_dir_all(&dir) { return err(&format!("创建插件目录失败: {}", e)); }
  match open::that(&dir) { Ok(_) => json!(null), Err(e) => err(&format!("打开插件目录失败: {}", e)) }
}

#[tauri::command]
pub fn invoke_plugin_command(commandId: String, input: Option<Value>, state: State<AppState>) -> Value {
  plugin::invoke_plugin_command(&state, &commandId, input)
}
