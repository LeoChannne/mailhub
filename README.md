# MailHub 0.2.R-pre (Rust / Tauri 2)

Rust/Tauri 2 重构版 MailHub。保留 React UI，邮件核心、OAuth、插件与本地存储由 Rust 实现。

- 对外版本：0.2.R-pre
- 内部 semver：0.2.0-R-pre
- Windows 安装包：MailHub-0.2.R-pre-setup.exe（见 Release）
- 数据文件：%APPDATA%/MailHub/accounts-rust.json（与 Electron 版 accounts.json 隔离）

## 构建

前置：Node.js、Rust MSVC toolchain、Visual Studio Build Tools 2022、WebView2。

```powershell
npm install
npm run build
npx tauri build
```

调试构建可先执行 `cargo build`，产物为 `src-tauri/target/debug/tauri-min.exe`。

## 模块

- `src-tauri/src/store.rs` 账户持久化 + DPAPI 加密
- `src-tauri/src/mail.rs` IMAP 收信、邮件解析、搜索、附件
- `src-tauri/src/sender.rs` SMTP 发信、OAuth2/XOAUTH2
- `src-tauri/src/oauth.rs` Google/Azure OAuth 流程
- `src-tauri/src/plugin.rs` Rust 原生 mail-agent 插件
- `src-tauri/src/commands.rs` 24 个 Tauri 命令

此分支是 Rust 重构主线；原 Electron 实现保留在 main 分支。
