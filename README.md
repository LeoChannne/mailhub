# MailHub 0.2.R-pre (Rust / Tauri 2)

官网：https://leochannne.github.io/mailhub/ · 隐私权政策：https://leochannne.github.io/mailhub/privacy.html · 服务条款：https://leochannne.github.io/mailhub/terms.html

Windows 桌面邮件客户端：多邮箱账号集中管理，支持 IMAP/SMTP 密码（授权码）与 OAuth2 两种接入方式。当前预发布版已用 Rust / Tauri 2 重构，保留 React UI，邮件核心、OAuth、插件与本地存储由 Rust 实现。

## 下载

- 预发布版：MailHub 0.2.R-pre（Rust / Tauri 2）
- Windows 安装包（NSIS，3.79 MiB）：https://github.com/LeoChannne/mailhub/releases/download/v0.2.R-pre/MailHub-0.2.R-pre-setup.exe
- 源码：`rust-0.2.R-pre` 分支；`main` 分支保留原 Electron 实现。
- 安装包未签名，首次运行 Windows SmartScreen 提示时点「更多信息 → 仍要运行」。

## 开发与打包（Rust 版）

前置：Node.js、Rust（MSVC toolchain）、Visual Studio Build Tools 2022、WebView2。

```powershell
npm install
npm run build      # 构建 React 前端到 dist/
npx tauri build    # 打包 NSIS 到 src-tauri/target/release/bundle/nsis/
```

调试构建可执行 `cargo build`，产物 `src-tauri/target/debug/tauri-min.exe`。内部 semver 为 `0.2.0-R-pre`，对外产品名与安装包版本为 `0.2.R-pre`。

## 添加账号

「添加邮箱账号」里先选厂商，表单会按厂商切换：

- **密码类（163 / 126 / QQ / 新浪 / 搜狐 / 阿里 / 139 / 189 等）**：填邮箱地址 + 授权码。授权码在各厂商网页版的「设置 → POP3/IMAP/SMTP」里开启。
- **微软（Outlook / Hotmail）**：填自己注册的 Azure 应用 Client ID，选账号类型，点「获取授权码」，在浏览器里确认。
- **Gmail**：直接点「开始授权」，用 MailHub 内置的 Google 桌面应用凭据，浏览器确认后自动回调本机；需要用自己的应用时在「高级」里填 Client ID 与 Client Secret。

## Gmail（Google OAuth2）配置

零配置：MailHub 已内置一组 Google 桌面应用凭据（`src-tauri/src/oauth.rs`），添加 Gmail 账号时直接点「开始授权」即可，不用填写 Client ID。

内置凭据的边界（要先知道再用）：

- 这组凭据属于 Google Cloud 项目 `mailhub-518212`。同意屏处于「测试」状态时，只有被加为测试用户的 Google 账号能授权，且刷新令牌 7 天过期，届时需重新授权；要给他人使用需把同意屏发布到生产并通过验证。
- 桌面应用类型的 client_secret 按 Google 的客户端模型不算机密（任何分发的客户端都能被提取），所以内置在安装包里是可以接受的；同理它也无法阻止他人使用这组凭据。
- 想要自己的应用（独立配额、独立测试用户、长期有效的刷新令牌），在添加账号窗口展开「高级：改用自己的 Google 应用」，填 Client ID 与 Client Secret 即可覆盖内置值。

自带应用时的配置步骤：

1. 打开 [Google Cloud 控制台](https://console.cloud.google.com/) → 选项目 → 「API 和服务」→「OAuth 同意屏幕」。
   - 应用类型选「外部」。
   - 填写应用名称、开发者邮箱。
   - 在「测试用户」里把自己的 Google 账号加进去。
2. 「凭据」→「创建凭据」→「OAuth 客户端 ID」→ 应用类型选「**桌面应用**」。
   - 下载 JSON，里面有 `client_id` 与 `client_secret`。
3. 回到 MailHub 添加账号窗口，展开「高级」，填入 JSON 里的 `client_id`（形如 `xxxx.apps.googleusercontent.com`）与 `client_secret`，再点「开始授权」。浏览器里选择账号并同意，授权页会提示「授权成功，可以关闭此页面回到 MailHub」。

注意事项：

- 权限范围固定为 `https://mail.google.com/`，因为 IMAP/SMTP 登录不支持更窄的 Gmail 范围。
- 自己填的 Client Secret 与令牌一起用 Windows DPAPI 加密落盘在本机；用内置凭据时不落盘 Client Secret。
- 回环地址固定 `127.0.0.1`，端口由系统分配，无需在控制台登记。
- 中国大陆网络环境下 `accounts.google.com` / `oauth2.googleapis.com` 可能无法直连，需要可用的网络环境。

## 微软（Azure）配置

1. [Azure 门户](https://portal.azure.com/) → 「Microsoft Entra ID」→「应用注册」→ 新建应用。
2. 「身份验证」里新增 Web 平台重定向 URI（桌面客户端也可留空），并把「允许公共客户端流」设为「是」。
3. 「API 权限」里添加委托权限：`IMAP.AccessAsUser.All`、`SMTP.Send`、`offline_access`、`User.Read`。
4. 「应用注册 → 概述」复制「应用程序(客户端) ID」填进 MailHub。
5. 账号类型按实际选择：个人 Microsoft 账号用 `consumers`，企业/学校账号用 `organizations`，不确定时用 `common`。
6. 在 Azure 门户「企业应用程序」里把自己加为应用的用户，否则会报 AADSTS50002。

## 插件系统（beta，Rust 原生）

Rust 版取消了 Electron 版的 Node CommonJS 插件宿主。`mail-agent` 已用 Rust 原生实现并内置在客户端里，不需要复制插件文件夹，也不运行第三方 JS 脚本。

在「插件」弹窗点「配置 AI」，填写 Base URL（如 `https://api.openai.com/v1`、`https://api.deepseek.com/v1`）、AI 令牌与模型名；令牌用 Windows DPAPI 加密保存。点「问 Mail Agent」输入自然语言，例如「看看今天有哪些未读邮件」「总结最近 5 封邮件」「帮我给张三起草一封请假邮件」。

支持的工具：`list_accounts`、`list_mailboxes`、`list_messages`、`read_message`、`search`、`mark`、`move`、`delete`、`send`。发送、移动、删除会先生成待确认操作，点「确认发送 / 确认移动 / 确认删除」后才执行。对话记录保存在本地配置中，可用「清空对话」清除。

原 Electron 版的 `hello-mailhub` 等 CommonJS 插件不适用于 Rust 版。

## 数据存放

- 账号配置、令牌与密码用 Windows DPAPI（当前用户）加密后存放在 `%APPDATA%/MailHub/accounts-rust.json`，与 Electron 版 `accounts.json` 隔离，MailHub 不上传任何数据。
- 微软令牌落盘时保存 vendor 标记，刷新时按厂商分别走 Google / Microsoft 端点。

## 测试

`tests/` 下保留的是原 Electron 版的 vitest 测试（微软设备码授权、Google PKCE/令牌交换/回环回调、解析器、格式化、厂商预设）。Rust 版源码在 `rust-0.2.R-pre` 分支，暂不包含该测试套件。
