# MailHub

官网：https://leogame-loamrt.github.io/mailhub-site/ · [隐私权政策](https://leogame-loamrt.github.io/mailhub-site/privacy.html) · [服务条款](https://leogame-loamrt.github.io/mailhub-site/terms.html)

Windows 桌面邮件客户端：多邮箱账号集中管理，支持 IMAP/SMTP 密码（授权码）与 OAuth2 两种接入方式。

## 开发与打包

```bash
npm install
npm run dev        # 开发模式
npm run test       # vitest
npm run typecheck  # tsc --noEmit（node + web 两套配置）
npm run dist       # 打包 Windows 安装包到 release/
```

安装包产物：`release/MailHub-<version>-setup.exe`（NSIS，可选安装目录、创建桌面快捷方式）。

## 添加账号

「添加邮箱账号」里先选厂商，表单会按厂商切换：

- **密码类（163 / 126 / QQ / 新浪 / 搜狐 / 阿里 / 139 / 189 等）**：填邮箱地址 + 授权码。授权码在各厂商网页版的「设置 → POP3/IMAP/SMTP」里开启。
- **微软（Outlook / Hotmail）**：填自己注册的 Azure 应用 Client ID，选账号类型，点「获取授权码」，在浏览器里确认。
- **Gmail**：直接点「开始授权」，用 MailHub 内置的 Google 桌面应用凭据，浏览器确认后自动回调本机；需要用自己的应用时在「高级」里填 Client ID 与 Client Secret。

## Gmail（Google OAuth2）配置

零配置：MailHub 已内置一组 Google 桌面应用凭据（`src/main/mail/google-client.ts`），添加 Gmail 账号时直接点「开始授权」即可，不用填写 Client ID。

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

## 数据存放

- 账号配置、令牌与密码用 Windows DPAPI（当前用户）加密后存放在用户数据目录，MailHub 不上传任何数据。
- 微软令牌落盘时保存 `vendor=google|microsoft` 标记，刷新时按厂商分别走 Google / Microsoft 端点。

## 测试

`tests/` 下覆盖：微软设备码授权参数与错误码翻译、Google PKCE/授权 URL/令牌交换/回环回调集成、解析器、格式化、厂商预设。