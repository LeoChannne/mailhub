import React from 'react'
import {
  CheckSquareIcon,
  EnvelopeIcon,
  EnvelopeOpenIcon,
  PaperclipIcon,
  SquareIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react'
import { useMailHub } from '../store'
import { displayName, formatListDate } from '../utils/format'

export default function MessageList(): React.ReactElement {
  const selection = useMailHub((s) => s.selection)
  const mailboxes = useMailHub((s) => s.mailboxes)
  const accounts = useMailHub((s) => s.accounts)
  const messages = useMailHub((s) => s.messages)
  const total = useMailHub((s) => s.total)
  const hasMore = useMailHub((s) => s.hasMore)
  const current = useMailHub((s) => s.current)
  const checked = useMailHub((s) => s.checked)
  const keyword = useMailHub((s) => s.keyword)
  const loadingList = useMailHub((s) => s.loadingList)
  const openMessage = useMailHub((s) => s.openMessage)
  const toggleFlag = useMailHub((s) => s.toggleFlag)
  const toggleChecked = useMailHub((s) => s.toggleChecked)
  const setChecked = useMailHub((s) => s.setChecked)
  const markRead = useMailHub((s) => s.markRead)
  const moveTo = useMailHub((s) => s.moveTo)
  const remove = useMailHub((s) => s.remove)
  const loadMore = useMailHub((s) => s.loadMore)
  const runSearch = useMailHub((s) => s.runSearch)

  const account = accounts.find((a) => a.id === selection?.accountId)
  const boxes = selection ? mailboxes[selection.accountId] ?? [] : []
  const currentBox = boxes.find((b) => b.path === selection?.mailbox)
  const allChecked = messages.length > 0 && checked.length === messages.length

  if (!selection) {
    return (
      <section className="list" aria-label="邮件列表">
        <div className="state">
          <TrayIcon size={40} />
          <p>选择左侧邮箱查看邮件</p>
        </div>
      </section>
    )
  }

  return (
    <section className="list" aria-label="邮件列表">
      <div className="list-toolbar">
        <button
          type="button"
          className="icon-button"
          aria-label={allChecked ? '取消全选' : '全选本页'}
          disabled={messages.length === 0}
          onClick={() => setChecked(allChecked ? [] : messages.map((m) => m.uid))}
        >
          {allChecked ? <CheckSquareIcon size={18} /> : <SquareIcon size={18} />}
        </button>
        <div className="list-title">
          <strong>{currentBox?.name ?? selection.mailbox}</strong>
          <span className="list-count">{keyword.trim() ? `找到 ${total} 封` : `共 ${total} 封`}</span>
        </div>
        {keyword.trim() ? (
          <button type="button" className="button button-ghost" onClick={() => { useMailHub.getState().setKeyword(''); void runSearch() }}>
            清除搜索
          </button>
        ) : null}
      </div>

      {checked.length > 0 ? (
        <div className="list-bulk">
          <span>已选 {checked.length} 封</span>
          <button type="button" className="button" onClick={() => void markRead(checked, false)}>
            <EnvelopeOpenIcon size={16} />
            已读
          </button>
          <button type="button" className="button" onClick={() => void markRead(checked, true)}>
            <EnvelopeIcon size={16} />
            未读
          </button>
          <select
            className="list-select"
            value=""
            aria-label="移动到"
            onChange={(event) => {
              const target = event.target.value
              if (target) void moveTo(checked, target)
            }}
          >
            <option value="">移动到…</option>
            {boxes
              .filter((box) => box.path !== selection.mailbox)
              .map((box) => (
                <option key={box.path} value={box.path}>
                  {box.name}
                </option>
              ))}
          </select>
          <button type="button" className="button button-danger" onClick={() => void remove(checked)}>
            <TrashIcon size={16} />
            删除
          </button>
        </div>
      ) : null}

      <div className="list-scroll">
        {loadingList && messages.length === 0 ? (
          <div className="state">
            <span className="spinner" aria-hidden="true" />
            <p>正在读取 {account?.email ?? ''} 的邮件…</p>
          </div>
        ) : null}
        {!loadingList && messages.length === 0 ? (
          <div className="state">
            <TrayIcon size={40} />
            <p>{keyword.trim() ? '没有匹配的邮件' : '这个邮箱里没有邮件'}</p>
          </div>
        ) : null}
        {messages.map((message) => (
          <div
            key={`${message.accountId}:${message.mailbox}:${message.uid}`}
            className={[
              'row',
              message.unread ? 'unread' : '',
              current?.uid === message.uid ? 'selected' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => void openMessage(message)}
          >
            <div className="row-check" onClick={(event) => event.stopPropagation()}>
              <input
                type="checkbox"
                checked={checked.includes(message.uid)}
                aria-label={`选择「${message.subject || '（无主题）'}」`}
                onChange={() => toggleChecked(message.uid)}
              />
            </div>
            <div className="row-body">
              <div className="row-head">
                <span className="row-from">{displayName(message.from)}</span>
                <span className="row-meta">
                  {message.hasAttachment ? <PaperclipIcon size={14} /> : null}
                  <button
                    type="button"
                    className={message.flagged ? 'icon-button active' : 'icon-button'}
                    aria-label={message.flagged ? '取消星标' : '加星标'}
                    onClick={(event) => {
                      event.stopPropagation()
                      void toggleFlag(message)
                    }}
                  >
                    <StarIcon size={14} weight={message.flagged ? 'fill' : 'regular'} />
                  </button>
                </span>
                <span className="row-date">{formatListDate(message.date)}</span>
              </div>
              <div className="row-subject">
                {message.unread ? <span className="unread-dot" aria-label="未读" /> : null}
                <span>{message.subject || '（无主题）'}</span>
              </div>
              <div className="row-snippet">{message.snippet}</div>
            </div>
          </div>
        ))}
        {hasMore ? (
          <div className="list-more">
            <button type="button" className="button" disabled={loadingList} onClick={() => void loadMore()}>
              {loadingList ? '加载中…' : '加载更多'}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  )
}
