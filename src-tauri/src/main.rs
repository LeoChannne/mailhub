#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod store;
mod mail;
mod sender;
mod oauth;
mod plugin;

fn main() {
  tauri::Builder::default()
    .manage(store::AppState::new())
    .invoke_handler(tauri::generate_handler![
      commands::list_accounts, commands::add_account, commands::remove_account,
      commands::test_account, commands::oauth_start, commands::oauth_poll,
      commands::oauth_google_start, commands::sync_mailboxes, commands::list_messages,
      commands::get_message, commands::set_flags, commands::move_messages,
      commands::delete_messages, commands::send_message, commands::download_attachment,
      commands::search_messages, commands::minimize, commands::maximize, commands::close,
      commands::list_plugins, commands::reload_plugins, commands::set_plugin_enabled,
      commands::open_plugins_dir, commands::invoke_plugin_command,
    ])
    .run(tauri::generate_context!())
    .expect("error while running MailHub");
}