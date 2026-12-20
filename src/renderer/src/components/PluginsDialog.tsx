import React from 'react'
import { ArrowClockwiseIcon, FolderOpenIcon, PuzzlePieceIcon, XIcon } from '@phosphor-icons/react'
import { useMailHub } from '../store'

/** 插件管理弹窗（beta）：列出 <userData>/plugins 里的插件，启用/停用、重载、执行命令。 */
export default function PluginsDialog(): React.ReactElement | null {
  const open = useMailHub((s) => s.pluginsOpen)
  const plugins = useMailHub((s) => s.plugins)
  const pluginsDir = useMailHub((s) => s.pluginsDir)
  const setPluginsOpen = useMailHub((s) => s.setPluginsOpen)
  const loadPlugins = useMailHub((s) => s.loadPlugins)
  const reloadPlugins = useMailHub((s) => s.reloadPlugins)
  const setPluginEnabled = useMailHub((s) => s.setPluginEnabled)
  const openPluginsDir = useMailHub((s) => s.openPluginsDir)
  const runPluginCommand = useMailHub((s) => s.runPluginCommand)
  const [busy, setBusy] = React.useState(false)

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
                          onClick={() => void runPluginCommand(command.id)}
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
