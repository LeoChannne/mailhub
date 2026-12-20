import React from 'react'
import { PlusIcon, TrashIcon, XIcon } from '@phosphor-icons/react'
import { PROVIDERS, detectProvider, getProvider } from '../../../shared/providers'
import type {
  AccountInput,
  DeviceCodeInfo,
  OAuthTenant,
  ProviderId,
  ServerConfig,
} from '../../../shared/types'
import { useMailHub } from '../store'

interface GrantedToken {
  accessToken: string
  refreshToken?: string
  expiresAt: number
}

const TENANTS: { id: OAuthTenant; label: string }[] = [
  { id: 'consumers', label: '个人 Microsoft 账号（hotmail / outlook / live）' },
  { id: 'organizations', label: '企业 / 学校账号（Microsoft 365）' },
  { id: 'common', label: '通用（个人与企业账号都能登录）' },
]

export default function AddAccountDialog(): React.ReactElement | null {
  // 自检截图用：带 #selfcheck-add-oauth 时直接选中 Outlook，带 #selfcheck-add-google 时选中 Gmail
  // 正常使用不会带这些标记
  const selfcheckOAuth = window.location.hash === '#selfcheck-add-oauth'
  const selfcheckGoogle = window.location.hash === '#selfcheck-add-google'
  const initialProvider: ProviderId = selfcheckGoogle ? 'gmail' : selfcheckOAuth ? 'outlook' : '163'
  const open = useMailHub((s) => s.addOpen)
  const accounts = useMailHub((s) => s.accounts)
  const setAddOpen = useMailHub((s) => s.setAddOpen)
  const addAccount = useMailHub((s) => s.addAccount)
  const removeAccount = useMailHub((s) => s.removeAccount)

  const [providerId, setProviderId] = React.useState<ProviderId>(initialProvider)
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [name, setName] = React.useState('')
  const [imap, setImap] = React.useState<ServerConfig>(getProvider(initialProvider).imap)
  const [smtp, setSmtp] = React.useState<ServerConfig>(getProvider(initialProvider).smtp)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ ok: boolean; text: string } | null>(null)
  const [clientId, setClientId] = React.useState('')
  const [clientSecret, setClientSecret] = React.useState('')
  const [tenant, setTenant] = React.useState<OAuthTenant>('consumers')
  const [device, setDevice] = React.useState<DeviceCodeInfo | null>(null)
  const [token, setToken] = React.useState<GrantedToken | null>(null)

  const oauth = getProvider(providerId).authType === 'oauth2'
  // 微软走设备码，Google 走回环地址 + PKCE，两套流程的表单不一样
  const isGoogle = getProvider(providerId).oauthVendor === 'google'

  const applyProvider = (id: ProviderId): void => {
    const preset = getProvider(id)
    setProviderId(id)
    setImap({ ...preset.imap })
    setSmtp({ ...preset.smtp })
    // 换了厂商就要重新走一遍对应的登录方式
    setDevice(null)
    setToken(null)
  }

  const onEmailChange = (value: string): void => {
    setEmail(value)
    const detected = detectProvider(value)
    if (detected && detected.id !== providerId) applyProvider(detected.id)
  }

  const reset = (): void => {
    setEmail('')
    setPassword('')
    setName('')
    setNotice(null)
    setClientId('')
    setClientSecret('')
    setTenant('consumers')
    setDevice(null)
    setToken(null)
    applyProvider('163')
  }

  const buildInput = (): AccountInput => ({
    providerId,
    name: name.trim() || email.split('@')[0] || email.trim(),
    email: email.trim().toLowerCase(),
    password: oauth ? '' : password,
    authType: oauth ? 'oauth2' : 'password',
    ...(oauth ? { oauthVendor: getProvider(providerId).oauthVendor ?? 'microsoft' } : {}),
    ...(oauth && token
      ? {
          // Google 走内置凭据：不填就留空，由主进程用内置的 Client ID/Secret
          ...(isGoogle
            ? {
                ...(clientId.trim() ? { clientId: clientId.trim() } : {}),
                ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
              }
            : { clientId: clientId.trim(), tenant }),
          accessToken: token.accessToken,
          accessTokenExpiresAt: token.expiresAt,
          refreshToken: token.refreshToken,
        }
      : {}),
    imap,
    smtp,
  })

  /** Google 回环授权：主进程起本地服务，浏览器授权后把回调打回来。 */
  const startGoogleOAuth = async (): Promise<void> => {
    setBusy(true)
    setNotice(null)
    setToken(null)
    try {
      // 不传就是用 MailHub 内置的 Google 桌面应用凭据
      const result = await window.mailhub.startGoogleOAuth({
        ...(clientId.trim() ? { clientId: clientId.trim() } : {}),
        ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
      })
      setToken({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        expiresAt: result.expiresAt,
      })
      setNotice({ ok: true, text: 'Google 授权成功，现在可以测试连接或添加账号。' })
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  /** 设备码授权：拿到 userCode 后轮询，等用户在浏览器里确认。 */
  const startOAuth = async (): Promise<void> => {
    if (!clientId.trim()) {
      setNotice({ ok: false, text: '请先填写 Azure 应用的 Client ID' })
      return
    }
    setBusy(true)
    setNotice(null)
    setToken(null)
    try {
      const info = await window.mailhub.startOAuth({ clientId: clientId.trim(), tenant })
      setDevice(info)
      setNotice({ ok: true, text: '已生成授权码，请在打开的微软页面里输入并确认。' })
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  React.useEffect(() => {
    if (!device) return
    let cancelled = false
    let timer: number | undefined
    let wait = Math.max(5, device.interval) * 1000
    const tick = async (): Promise<void> => {
      try {
        const result = await window.mailhub.pollOAuth({
          clientId: clientId.trim(),
          deviceCode: device.deviceCode,
          tenant,
        })
        if (cancelled) return
        if (result.status === 'ok' && result.accessToken) {
          setToken({
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            expiresAt: result.expiresAt ?? Date.now() + 3600 * 1000,
          })
          setDevice(null)
          setNotice({ ok: true, text: '微软授权成功，现在可以测试连接或添加账号。' })
          return
        }
        if (result.slowDown) wait += 5000
        timer = window.setTimeout(() => void tick(), wait)
      } catch (err) {
        if (cancelled) return
        setDevice(null)
        setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
      }
    }
    timer = window.setTimeout(() => void tick(), wait)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
    }
  }, [device, clientId, tenant])

  const check = (requireSecret: boolean): string | null => {
    if (!email.trim()) return '请先填写邮箱地址'
    if (oauth) {
      if (!isGoogle && !clientId.trim()) return '请填写 Azure 应用的 Client ID'
      if (requireSecret && !token) return isGoogle ? '请先完成 Google 授权' : '请先完成 Microsoft 授权'
      return null
    }
    if (!password) return '请填写授权码 / 应用密码'
    return null
  }

  const test = async (): Promise<void> => {
    const problem = check(true)
    if (problem) {
      setNotice({ ok: false, text: problem })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const result = await window.mailhub.testAccount(buildInput())
      setNotice({ ok: result.ok, text: result.message })
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const problem = check(true)
    if (problem) {
      setNotice({ ok: false, text: problem })
      return
    }
    if (!imap.host || !smtp.host) {
      setNotice({ ok: false, text: '请填写 IMAP 与 SMTP 服务器地址' })
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const result = await window.mailhub.testAccount(buildInput())
      if (!result.ok) {
        setNotice({ ok: false, text: result.message })
        return
      }
      await addAccount(buildInput())
      reset()
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  const preset = getProvider(providerId)

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="添加邮箱账号">
      <form className="dialog" onSubmit={(event) => void submit(event)}>
        <div className="dialog-head">
          <PlusIcon size={18} />
          <h2>添加邮箱账号</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭"
            onClick={() => setAddOpen(false)}
          >
            <XIcon size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <div className="field-row">
            <div className="field">
              <label htmlFor="account-email">邮箱地址</label>
              <input
                id="account-email"
                type="email"
                value={email}
                placeholder="name@163.com"
                autoComplete="username"
                onChange={(event) => onEmailChange(event.target.value)}
              />
            </div>
            {oauth ? (
              isGoogle ? (
                <div className="field">
                  <label>应用凭据</label>
                  <p className="field-inline">
                    使用 MailHub 内置的 Google 桌面应用凭据，无需填写 Client ID。
                  </p>
                </div>
              ) : (
                <div className="field">
                  <label htmlFor="account-client-id">Azure 应用 Client ID</label>
                  <input
                    id="account-client-id"
                    type="text"
                    value={clientId}
                    placeholder="00000000-0000-0000-0000-000000000000"
                    onChange={(event) => setClientId(event.target.value)}
                  />
                </div>
              )
            ) : (
              <div className="field">
                <label htmlFor="account-password">授权码 / 应用密码</label>
                <input
                  id="account-password"
                  type="password"
                  value={password}
                  autoComplete="current-password"
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            )}
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="account-provider">邮箱厂商</label>
              <select
                id="account-provider"
                value={providerId}
                onChange={(event) => applyProvider(event.target.value as ProviderId)}
              >
                {PROVIDERS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="account-name">显示名称（可选）</label>
              <input
                id="account-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>
          <div className="hint">{preset.authHint}</div>
          {oauth ? (
            <>
              <div className="field-row">
                {isGoogle ? (
                  <div className="field">
                    <label>授权方式</label>
                    <p className="field-inline">
                      浏览器授权：点击右侧按钮后会打开 Google 授权页，授权完成自动回到 MailHub。
                    </p>
                  </div>
                ) : (
                  <div className="field">
                    <label htmlFor="account-tenant">微软账号类型</label>
                    <select
                      id="account-tenant"
                      value={tenant}
                      onChange={(event) => setTenant(event.target.value as OAuthTenant)}
                    >
                      {TENANTS.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="field">
                  <label>授权</label>
                  <button
                    type="button"
                    className="button"
                    disabled={busy || Boolean(device)}
                    onClick={() => void (isGoogle ? startGoogleOAuth() : startOAuth())}
                  >
                    {token ? '重新获取授权' : isGoogle ? '开始授权' : '获取授权码'}
                  </button>
                </div>
              </div>
              {device ? (
                <div className="notice notice-ok">
                  <div>在浏览器打开下面的页面，输入这串代码并用微软账号登录：</div>
                  <div className="device-code">{device.userCode}</div>
                  <div>
                    <a href={device.verificationUri} target="_blank" rel="noreferrer">
                      {device.verificationUri}
                    </a>
                  </div>
                </div>
              ) : null}
              {token ? (
                <div className="notice notice-ok">
                  已获得{isGoogle ? 'Google' : '微软'}授权，有效期到 {new Date(token.expiresAt).toLocaleTimeString()}，之后自动续期。
                </div>
              ) : null}
              {isGoogle ? (
                <details className="advanced">
                  <summary>高级：改用自己的 Google 应用</summary>
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor="account-google-client-id">Google 应用 Client ID</label>
                      <input
                        id="account-google-client-id"
                        type="text"
                        value={clientId}
                        placeholder="1234567890-abcdef.apps.googleusercontent.com"
                        onChange={(event) => setClientId(event.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="account-google-client-secret">Client Secret</label>
                      <input
                        id="account-google-client-secret"
                        type="password"
                        value={clientSecret}
                        autoComplete="off"
                        placeholder="GOCSPX-..."
                        onChange={(event) => setClientSecret(event.target.value)}
                      />
                    </div>
                  </div>
                </details>
              ) : null}
              <p className="field-inline">
                {isGoogle
                  ? '默认使用 MailHub 内置的 Google 桌面应用凭据；授权令牌用 Windows 凭据加密后存在本机。'
                  : 'Client ID 来自你自己在 Azure 门户注册的应用；MailHub 不保存任何第三方凭据，授权令牌用 Windows 凭据加密后存在本机。'}
              </p>
            </>
          ) : null}
          <div className="field-row">
            <div className="field">
              <label htmlFor="imap-host">IMAP 服务器</label>
              <input
                id="imap-host"
                type="text"
                value={imap.host}
                placeholder="imap.example.com"
                onChange={(event) => setImap({ ...imap, host: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="imap-port">IMAP 端口</label>
              <input
                id="imap-port"
                type="number"
                value={imap.port}
                onChange={(event) => setImap({ ...imap, port: Number(event.target.value) || 993 })}
              />
              <label className="field-inline">
                <input
                  type="checkbox"
                  checked={imap.secure}
                  onChange={(event) => setImap({ ...imap, secure: event.target.checked })}
                />
                使用 SSL/TLS
              </label>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="smtp-host">SMTP 服务器</label>
              <input
                id="smtp-host"
                type="text"
                value={smtp.host}
                placeholder="smtp.example.com"
                onChange={(event) => setSmtp({ ...smtp, host: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="smtp-port">SMTP 端口</label>
              <input
                id="smtp-port"
                type="number"
                value={smtp.port}
                onChange={(event) => setSmtp({ ...smtp, port: Number(event.target.value) || 465 })}
              />
              <label className="field-inline">
                <input
                  type="checkbox"
                  checked={smtp.secure}
                  onChange={(event) => setSmtp({ ...smtp, secure: event.target.checked })}
                />
                使用 SSL/TLS（587 端口请关闭）
              </label>
            </div>
          </div>
          {notice ? (
            <div className={notice.ok ? 'notice notice-ok' : 'notice notice-error'}>{notice.text}</div>
          ) : null}
          {accounts.length > 0 ? (
            <div className="field">
              <label>已添加的账号</label>
              {accounts.map((account) => (
                <div className="field-inline" key={account.id} style={{ justifyContent: 'space-between' }}>
                  <span>
                    {account.name}（{account.email}）
                  </span>
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => {
                      if (window.confirm(`移除账号 ${account.email}？本机保存的授权码会一并删除。`)) {
                        void removeAccount(account.id)
                      }
                    }}
                  >
                    <TrashIcon size={14} />
                    移除
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {!oauth ? (
            <p className="field-inline">
              授权码使用 Windows 凭据加密后保存在本机，不会上传到任何服务器。
            </p>
          ) : null}
        </div>
        <div className="dialog-foot">
          <span className="grow" />
          <button type="button" className="button" disabled={busy} onClick={() => void test()}>
            测试连接
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? '处理中…' : '添加账号'}
          </button>
        </div>
      </form>
    </div>
  )
}
