import React from 'react'
import { ArrowsClockwiseIcon, EnvelopeSimpleIcon, MagnifyingGlassIcon, PuzzlePieceIcon } from '@phosphor-icons/react'
import { useMailHub } from '../store'

/** 顶栏：整条可拖动，右侧留给系统窗口控制按钮。 */
export default function TitleBar(): React.ReactElement {
  const keyword = useMailHub((s) => s.keyword)
  const setKeyword = useMailHub((s) => s.setKeyword)
  const runSearch = useMailHub((s) => s.runSearch)
  const syncing = useMailHub((s) => s.syncing)
  const selection = useMailHub((s) => s.selection)
  const refreshMailboxes = useMailHub((s) => s.refreshMailboxes)
  const setPluginsOpen = useMailHub((s) => s.setPluginsOpen)

  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <EnvelopeSimpleIcon size={18} weight="duotone" />
        <span>MailHub</span>
      </div>
      <form
        className="titlebar-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          void runSearch()
        }}
      >
        <MagnifyingGlassIcon size={16} />
        <input
          type="search"
          value={keyword}
          placeholder="搜索当前邮箱：主题、发件人、正文"
          aria-label="搜索邮件"
          onChange={(event) => setKeyword(event.target.value)}
        />
        {keyword ? (
          <button type="button" className="icon-button" aria-label="清空搜索" onClick={() => { setKeyword(''); void runSearch() }}>
            ×
          </button>
        ) : null}
      </form>
      <button
        type="button"
        className="icon-button"
        aria-label="刷新当前账号的邮箱列表"
        title="刷新邮箱列表"
        disabled={!selection || syncing}
        onClick={() => {
          if (selection) void refreshMailboxes(selection.accountId)
        }}
      >
        <ArrowsClockwiseIcon size={16} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="插件管理（beta）"
        title="插件（beta）"
        onClick={() => setPluginsOpen(true)}
      >
        <PuzzlePieceIcon size={16} />
      </button>
    </header>
  )
}
