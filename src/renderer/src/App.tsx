import React from 'react'
import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import AddAccountDialog from './components/AddAccountDialog'
import ComposeDialog from './components/ComposeDialog'
import MessageList from './components/MessageList'
import PluginsDialog from './components/PluginsDialog'
import Reader from './components/Reader'
import Sidebar from './components/Sidebar'
import TitleBar from './components/TitleBar'
import { useMailHub } from './store'

export default function App(): React.ReactElement {
  const init = useMailHub((s) => s.init)
  const error = useMailHub((s) => s.error)
  const toast = useMailHub((s) => s.toast)
  const setError = useMailHub((s) => s.setError)
  const showToast = useMailHub((s) => s.showToast)

  // 插件通过主进程发来的提示 / 状态变化
  React.useEffect(() => {
    return window.mailhub.onPluginEvent((event) => {
      if (event.type === 'toast' && event.message) showToast(event.message)
      if (event.type === 'changed') void useMailHub.getState().loadPlugins()
    })
  }, [showToast])

  React.useEffect(() => {
    void init().then(() => {
      // 自检截图用：按地址栏标记自动打开正文或弹层，正常使用不会带这些标记
      const state = useMailHub.getState()
      const flag = window.location.hash.replace('#selfcheck-', '')
      if (flag === 'open' && state.messages[0]) void state.openMessage(state.messages[0])
      if (flag === 'add') state.setAddOpen(true)
      if (flag === 'add-oauth' || flag === 'add-google') state.setAddOpen(true)
      if (flag === 'compose') state.openCompose()
      if (flag === 'plugins') state.setPluginsOpen(true)
    })
  }, [init])

  return (
    <div className="app">
      <TitleBar />
      {error ? (
        <div className="banner" role="alert">
          <WarningCircleIcon size={16} />
          <span>{error}</span>
          <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => setError(null)}>
            <XIcon size={14} />
          </button>
        </div>
      ) : null}
      <main className="workspace">
        <Sidebar />
        <MessageList />
        <Reader />
      </main>
      <ComposeDialog />
      <AddAccountDialog />
      <PluginsDialog />
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  )
}
