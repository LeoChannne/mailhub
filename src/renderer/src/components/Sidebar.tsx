import React from 'react'
import {
  ArchiveIcon,
  CaretDownIcon,
  CaretRightIcon,
  EnvelopeSimpleIcon,
  FolderSimpleIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  StarIcon,
  TrashIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { SpecialUse } from '../../../shared/types'
import { useMailHub } from '../store'

function mailboxIcon(specialUse: SpecialUse): React.ReactElement {
  switch (specialUse) {
    case 'inbox':
      return <EnvelopeSimpleIcon size={16} />
    case 'sent':
      return <PaperPlaneTiltIcon size={16} />
    case 'drafts':
      return <PencilSimpleIcon size={16} />
    case 'trash':
      return <TrashIcon size={16} />
    case 'junk':
      return <WarningCircleIcon size={16} />
    case 'archive':
      return <ArchiveIcon size={16} />
    case 'flagged':
      return <StarIcon size={16} />
    default:
      return <FolderSimpleIcon size={16} />
  }
}

export default function Sidebar(): React.ReactElement {
  const accounts = useMailHub((s) => s.accounts)
  const mailboxes = useMailHub((s) => s.mailboxes)
  const selection = useMailHub((s) => s.selection)
  const openCompose = useMailHub((s) => s.openCompose)
  const setAddOpen = useMailHub((s) => s.setAddOpen)
  const selectMailbox = useMailHub((s) => s.selectMailbox)
  const [collapsed, setCollapsed] = React.useState<Record<string, boolean>>({})

  return (
    <nav className="sidebar" aria-label="账号与邮箱">
      <div className="sidebar-top">
        <button type="button" className="button button-primary" onClick={() => openCompose()} disabled={accounts.length === 0}>
          <PencilSimpleIcon size={16} />
          写邮件
        </button>
      </div>
      <div className="sidebar-scroll">
        {accounts.length === 0 ? (
          <div className="sidebar-empty">
            <p>还没有账号</p>
            <button type="button" className="button" onClick={() => setAddOpen(true)}>
              <PlusIcon size={16} />
              添加邮箱账号
            </button>
          </div>
        ) : null}
        {accounts.map((account) => {
          const boxes = mailboxes[account.id] ?? []
          const isCollapsed = collapsed[account.id] === true
          return (
            <section className="account" key={account.id}>
              <button
                type="button"
                className="account-header"
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed((state) => ({ ...state, [account.id]: !isCollapsed }))}
              >
                {isCollapsed ? <CaretRightIcon size={14} /> : <CaretDownIcon size={14} />}
                <span className="account-dot" style={{ background: account.color }} aria-hidden="true" />
                <span className="account-name">
                  {account.name}
                  <span className="account-email">{account.email}</span>
                </span>
              </button>
              {isCollapsed
                ? null
                : boxes.length === 0
                  ? (
                    <div className="mailbox" aria-disabled="true">
                      <span className="mailbox-name">正在读取邮箱…</span>
                    </div>
                  )
                  : boxes.map((box) => (
                    <button
                      type="button"
                      key={box.path}
                      className={
                        selection && selection.accountId === account.id && selection.mailbox === box.path
                          ? 'mailbox selected'
                          : 'mailbox'
                      }
                      aria-current={
                        selection && selection.accountId === account.id && selection.mailbox === box.path ? 'true' : undefined
                      }
                      onClick={() => void selectMailbox(account.id, box.path)}
                    >
                      {mailboxIcon(box.specialUse)}
                      <span className="mailbox-name">{box.name}</span>
                      {box.unread > 0 ? <span className="mailbox-unread">{box.unread}</span> : null}
                    </button>
                  ))}
            </section>
          )
        })}
        {accounts.length > 0 ? (
          <button type="button" className="button button-ghost" style={{ width: '100%' }} onClick={() => setAddOpen(true)}>
            <PlusIcon size={16} />
            添加账号
          </button>
        ) : null}
      </div>
    </nav>
  )
}
