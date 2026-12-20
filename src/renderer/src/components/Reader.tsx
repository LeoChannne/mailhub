import React from 'react'
import {
  ArrowBendUpLeftIcon,
  ArrowBendUpRightIcon,
  DownloadSimpleIcon,
  EnvelopeOpenIcon,
  PaperclipIcon,
  StarIcon,
  TrashIcon,
  TrayIcon,
} from '@phosphor-icons/react'
import type { MessageDetail, MessageSummary } from '../../../shared/types'
import { useMailHub } from '../store'
import {
  displayName,
  formatFullDate,
  formatSize,
  forwardSubject,
  initial,
  joinAddresses,
  quoteBody,
  replySubject,
} from '../utils/format'

/** 邮件 HTML 放进受限 iframe：禁止脚本与顶层导航，外链图片允许显示。 */
function buildSrcDoc(html: string): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>',
    'html,body{margin:0;padding:16px;font-family:Segoe UI,Microsoft YaHei,system-ui,sans-serif;font-size:14px;line-height:1.6;color:#1f2933;word-break:break-word;}',
    'img{max-width:100%;height:auto;}',
    'table{max-width:100%;}',
    'blockquote{margin:0 0 0 8px;padding-left:12px;border-left:2px solid #d7e6e8;color:#475569;}',
    'a{color:#0d9488;}',
    '</style></head><body>',
    html,
    '</body></html>',
  ].join('')
}

export default function Reader(): React.ReactElement {
  const current = useMailHub((s) => s.current)
  const detail = useMailHub((s) => s.detail)
  const loadingDetail = useMailHub((s) => s.loadingDetail)
  const accounts = useMailHub((s) => s.accounts)
  const openCompose = useMailHub((s) => s.openCompose)
  const toggleFlag = useMailHub((s) => s.toggleFlag)
  const markRead = useMailHub((s) => s.markRead)
  const remove = useMailHub((s) => s.remove)
  const showToast = useMailHub((s) => s.showToast)
  const setError = useMailHub((s) => s.setError)
  const [saving, setSaving] = React.useState<number | null>(null)

  const account = accounts.find((a) => a.id === current?.accountId)

  const download = async (message: MessageDetail, index: number): Promise<void> => {
    setSaving(index)
    try {
      const path = await window.mailhub.downloadAttachment(message.accountId, message.mailbox, message.uid, index)
      showToast(`已保存到 ${path}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(null)
    }
  }

  const reply = (message: MessageSummary, body: MessageDetail | null): void => {
    openCompose({
      accountId: message.accountId,
      to: message.from.map((item) => item.address).join(', '),
      subject: replySubject(message.subject),
      text: quoteBody(body?.text ?? ''),
      inReplyTo: body?.messageId || undefined,
      references: body?.references || body?.messageId || undefined,
    })
  }

  const forward = (message: MessageSummary, body: MessageDetail | null): void => {
    const header = [
      '---------- 转发邮件 ----------',
      `发件人：${joinAddresses(message.from)}`,
      `主题：${message.subject}`,
      `日期：${formatFullDate(message.date)}`,
      `收件人：${joinAddresses(message.to)}`,
      '',
    ].join('\n')
    openCompose({
      accountId: message.accountId,
      subject: forwardSubject(message.subject),
      text: header + (body?.text ?? ''),
    })
  }

  if (!current) {
    return (
      <section className="reader" aria-label="邮件正文">
        <div className="state" style={{ height: '100%' }}>
          <TrayIcon size={44} />
          <p>选择一封邮件查看内容</p>
        </div>
      </section>
    )
  }

  const fromName = displayName(current.from)
  const fromAddress = current.from[0]?.address ?? ''

  return (
    <section className="reader" aria-label="邮件正文">
      <header className="reader-head">
        <h1 className="reader-subject">{current.subject || '（无主题）'}</h1>
        <div className="reader-meta">
          <div className="avatar" style={{ background: account?.color ?? '#0d9488' }} aria-hidden="true">
            {initial(fromName)}
          </div>
          <div className="reader-from">
            <div className="reader-from-name">{fromName}</div>
            <div className="reader-from-address">{fromAddress}</div>
            {detail ? (
              <>
                <div className="reader-line">收件人：{joinAddresses(detail.to) || '（无）'}</div>
                {detail.cc.length > 0 ? <div className="reader-line">抄送：{joinAddresses(detail.cc)}</div> : null}
              </>
            ) : null}
          </div>
          <div className="reader-date">{formatFullDate(current.date)}</div>
        </div>
        <div className="reader-actions">
          <button type="button" className="button" disabled={!detail} onClick={() => reply(current, detail)}>
            <ArrowBendUpLeftIcon size={16} />
            回复
          </button>
          <button type="button" className="button" disabled={!detail} onClick={() => forward(current, detail)}>
            <ArrowBendUpRightIcon size={16} />
            转发
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void markRead([current.uid], current.unread)}
          >
            <EnvelopeOpenIcon size={16} />
            {current.unread ? '标为已读' : '标为未读'}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => void toggleFlag(current)}
          >
            <StarIcon size={16} weight={current.flagged ? 'fill' : 'regular'} />
            {current.flagged ? '取消星标' : '加星标'}
          </button>
          <button type="button" className="button button-danger" onClick={() => void remove([current.uid])}>
            <TrashIcon size={16} />
            删除
          </button>
        </div>
      </header>

      {detail && detail.attachments.length > 0 ? (
        <div className="attachments">
          {detail.attachments.map((attachment, index) => (
            <button
              type="button"
              className="attachment"
              key={`${attachment.filename}-${index}`}
              disabled={saving === index}
              title={`保存到下载目录（${formatSize(attachment.size)}）`}
              onClick={() => void download(detail, index)}
            >
              <PaperclipIcon size={14} />
              <span>{attachment.filename}</span>
              <DownloadSimpleIcon size={14} />
            </button>
          ))}
        </div>
      ) : null}

      <div className="reader-body">
        {loadingDetail ? (
          <div className="state" style={{ flex: 1 }}>
            <span className="spinner" aria-hidden="true" />
            <p>正在读取正文…</p>
          </div>
        ) : detail ? (
          detail.html ? (
            <iframe
              title={`邮件正文：${current.subject || '无主题'}`}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="no-referrer"
              srcDoc={buildSrcDoc(detail.html)}
            />
          ) : (
            <pre className="reader-text">{detail.text || '（这封邮件没有正文）'}</pre>
          )
        ) : (
          <div className="state" style={{ flex: 1 }}>
            <p>正文读取失败，请重试</p>
          </div>
        )}
      </div>
    </section>
  )
}
