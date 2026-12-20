import React from 'react'
import { ArrowClockwiseIcon, FolderOpenIcon, PuzzlePieceIcon, XIcon } from '@phosphor-icons/react'
import type { PluginCommandField, PluginInfo } from '../../../shared/types'
import { useMailHub } from '../store'

/** 插件管理弹窗（beta）：列出 <userData>/plugins 里的插件，启用/停用、重载、执行命令。 */
export default function PluginsDialog(): React.ReactElement | null {
  const open = useMailHub((s) => s.pluginsOpen)
  const plugins = useMailHub((s) => s.plugins)
  const pluginsDir = useMailHub((s) => s.pluginsDir)
  const pluginOutput = useMailHub((s) => s.pluginOutput)
  const setPluginsOpen = useMailHub((s) => s.setPluginsOpen)
  const loadPlugins = useMailHub((s) => s.loadPlugins)
  const reloadPlugins = useMailHub((s) => s.reloadPlugins)
  const setPluginEnabled = useMailHub((s) => s.setPluginEnabled)
  const openPluginsDir = useMailHub((s) => s.openPluginsDir)
  const runPluginCommand = useMailHub((s) => s.runPluginCommand)
  const setPluginOutput = useMailHub((s) => s.setPluginOutput)
  const [busy, setBusy] = React.useState(false)
  const [active, setActive] = React.useState<{ plugin: PluginInfo; commandId: string } | null>(null)
  const [form, setForm] = React.useState<Record<string, string>>({})
  const [formError, setFormError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (open) void loadPlugins()
  }, [open, loadPlugins])

  if (!open) return null

  const reload = async (): Promise<void> => {
    setBusy(true)
    try {
      await reloadPlugins()
    } finally {
      setBusy(false)
    }
  }

  const activePlugin = active ? plugins.find((p) => p.id === active.plugin.id) : undefined
  const activeCommand = activePlugin?.commands.find((c) => c.id === active?.commandId)
  const fields: PluginCommandField[] = activeCommand?.fields ?? []

  const openCommand = (plugin: PluginInfo, commandId: string): void => {
    setActive({ plugin, commandId })
    setForm({})
    setFormError(null)
    setPluginOutput(null)
  }

  const submitForm = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!active || !activeCommand) return
    const input: Record<string, string> = {}
    for (const field of fields) {
      const value = (form[field.key] ?? '').trim()
      if (field.required && !value) {
        setFormError(`请填写「${field.label}」`)
        return
      }
      input[field.key] = form[field.key] ?? ''
    }
    setFormError(null)
    await runPluginCommand(activeCommand.id, fields.length > 0 ? input : undefined)
    if (activeCommand.interactive) setForm({})
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="插件">
      <div className="dialog dialog-wide">
        <div className="dialog-head">
          <PuzzlePieceIcon size={18} />
          <h2>插件</h2>
          <span className="badge badge-beta">beta</span>
          <button type="button" className="icon-button" aria-label="关闭" onClick={() => setPluginsOpen(false)}>
            <XIcon size={16} />
          </button>
        </div>
        <div className="dialog-body">
          <p className="hint">
            插件放在这个文件夹里，每个插件一个子文件夹，内含 mailhub-plugin.json 和入口脚本：
          </p>
          <div className="plugin-dir">
            <code>{pluginsDir || '…'}</code>
            <button type="button" className="button button-small" onClick={() => void openPluginsDir()}>
              <FolderOpenIcon size={14} />
              打开文件夹
            </button>
          </div>
          {plugins.length === 0 ? (
            <div className="state">
              <PuzzlePieceIcon size={28} />
              <p>还没有插件。把一个插件文件夹放进上面的目录，然后点「重新扫描」。</p>
            </div>
          ) : (
            <ul className="plugin-list">
              {plugins.map((plugin) => (
                <li className="plugin-card" key={plugin.id}>
                  <div className="plugin-head">
                    <div className="plugin-title">
                      <strong>{plugin.name}</strong>
                      <span className="plugin-version">v{plugin.version || '?'}</span>
                      {plugin.enabled ? <span className="badge badge-ok">已启用</span> : <span className="badge">已停用</span>}
                    </div>
                    <label className="switch" aria-label={`启用 ${plugin.name}`}>
                      <input
                        type="checkbox"
                        checked={plugin.enabled}
                        onChange={(event) => void setPluginEnabled(plugin.id, event.target.checked)}
                      />
                      <span className="switch-track" />
                    </label>
                  </div>
                  <p className="plugin-desc">{plugin.description || '（没有描述）'}</p>
                  <p className="plugin-id">
                    {plugin.id} {plugin.author ? `· ${plugin.author}` : ''}
                  </p>
                  {plugin.error ? <div className="notice notice-error">{plugin.error}</div> : null}
                  {plugin.commands.length > 0 ? (
                    <div className="plugin-commands">
                      {plugin.commands.map((command) => (
                        <button
                          type="button"
                          className="button button-small"
                          key={command.id}
                          title={command.description}
                          disabled={!plugin.loaded}
                          onClick={() => openCommand(plugin, command.id)}
                        >
                          {command.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {active && activeCommand ? (
            <form className="plugin-panel" onSubmit={(event) => void submitForm(event)}>
              <div className="plugin-panel-head">
                <strong>{activeCommand.name}</strong>
                <span className="plugin-id">{active.plugin.name}</span>
                <span className="grow" />
                <button
                  type="button"
                  className="icon-button"
                  aria-label="关闭面板"
                  onClick={() => setActive(null)}
                >
                  <XIcon size={14} />
                </button>
              </div>
              {activeCommand.description ? <p className="hint">{activeCommand.description}</p> : null}
              {fields.map((field) => (
                <div className="field" key={field.key}>
                  <label htmlFor={`plugin-field-${field.key}`}>{field.label}</label>
                  {field.type === 'select' ? (
                    <select
                      id={`plugin-field-${field.key}`}
                      value={form[field.key] ?? ''}
                      onChange={(event) => setForm((s) => ({ ...s, [field.key]: event.target.value }))}
                    >
                      {(field.options ?? []).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`plugin-field-${field.key}`}
                      type={field.type === 'password' ? 'password' : field.type === 'url' ? 'url' : 'text'}
                      value={form[field.key] ?? ''}
                      placeholder={field.placeholder}
                      autoComplete="off"
                      onChange={(event) => setForm((s) => ({ ...s, [field.key]: event.target.value }))}
                    />
                  )}
                </div>
              ))}
              {formError ? <div className="notice notice-error">{formError}</div> : null}
              {pluginOutput ? (
                <div className={pluginOutput.ok ? 'plugin-output' : 'plugin-output plugin-output-error'}>
                  {pluginOutput.message}
                </div>
              ) : null}
              <div className="plugin-actions">
                <button type="submit" className="button button-primary" disabled={!active.plugin.loaded}>
                  {fields.length > 0 ? '提交' : '执行'}
                </button>
                {pluginOutput?.actions?.map((action) => (
                  <button
                    type="button"
                    key={action.id}
                    className={action.danger ? 'button button-danger' : 'button'}
                    disabled={!active.plugin.loaded}
                    onClick={() => void runPluginCommand(activeCommand.id, { action: action.id })}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </form>
          ) : null}
          <p className="hint">
            插件以普通 Node.js 脚本运行在本机，能读写本机文件。只安装你信任的插件。
          </p>
        </div>
        <div className="dialog-foot">
          <button type="button" className="button" disabled={busy} onClick={() => void reload()}>
            <ArrowClockwiseIcon size={14} />
            重新扫描
          </button>
          <button type="button" className="button button-primary" onClick={() => setPluginsOpen(false)}>
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
