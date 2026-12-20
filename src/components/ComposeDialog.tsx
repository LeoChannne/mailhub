import React from 'react'
import { PaperPlaneTiltIcon, PaperclipIcon, XIcon } from '@phosphor-icons/react'
import { useMailHub } from '../store'
import { formatSize } from '../utils/format'

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error(`读取附件失败：${file.name}`))
    reader.onload = () => {
      const result = String(reader.result ?? '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.readAsDataURL(file)
  })
}

export default function ComposeDialog(): React.ReactElement | null {
  const compose = useMailHub((s) => s.compose)
  const accounts = useMailHub((s) => s.accounts)
  const patchCompose = useMailHub((s) => s.patchCompose)
  const closeCompose = useMailHub((s) => s.closeCompose)
  const sendCompose = useMailHub((s) => s.sendCompose)
  const [sending, setSending] = React.useState(false)
  const [localError, setLocalError] = React.useState<string | null>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    setLocalError(null)
  }, [compose?.accountId, compose?.to, compose?.subject])

  if (!compose) return null

  const addFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return
    const next = [...compose.attachments]
    for (const file of Array.from(files)) {
      if (file.size > 20 * 1024 * 1024) {
        setLocalError(`附件 ${file.name} 超过 20 MB，已跳过`)
        continue
      }
      next.push({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        content: await fileToBase64(file),
        size: file.size,
      })
    }
    patchCompose({ attachments: next })
  }

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (!compose.accountId) {
      setLocalError('请选择发件账号')
      return
    }
    if (!compose.to.trim()) {
      setLocalError('请填写收件人')
      return
    }
    setSending(true)
    setLocalError(null)
    const ok = await sendCompose()
    setSending(false)
    if (!ok) setLocalError('发送失败，详见顶部提示')
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="写邮件">
      <form className="dialog" onSubmit={(event) => void submit(event)}>
        <div className="dialog-head">
          <PaperPlaneTiltIcon size={18} />
          <h2>写邮件</h2>
          <button type="button" className="icon-button" aria-label="关闭" onClick={closeCompose}>
            <XIcon size={16} />
          </button>
        </div>
        <div className="dialog-body">
          {localError ? <div className="notice notice-error">{localError}</div> : null}
          <div className="field">
            <label htmlFor="compose-from">发件账号</label>
            <select
              id="compose-from"
              value={compose.accountId}
              onChange={(event) => patchCompose({ accountId: event.target.value })}
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}（{account.email}）
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="compose-to">收件人（多个地址用逗号分隔）</label>
            <input
              id="compose-to"
              type="text"
              value={compose.to}
              placeholder="someone@example.com"
              onChange={(event) => patchCompose({ to: event.target.value })}
            />
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="compose-cc">抄送</label>
              <input
                id="compose-cc"
                type="text"
                value={compose.cc}
                onChange={(event) => patchCompose({ cc: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="compose-bcc">密送</label>
              <input
                id="compose-bcc"
                type="text"
                value={compose.bcc}
                onChange={(event) => patchCompose({ bcc: event.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="compose-subject">主题</label>
            <input
              id="compose-subject"
              type="text"
              value={compose.subject}
              onChange={(event) => patchCompose({ subject: event.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="compose-body">正文</label>
            <textarea
              id="compose-body"
              value={compose.text}
              onChange={(event) => patchCompose({ text: event.target.value })}
            />
          </div>
          {compose.attachments.length > 0 ? (
            <div className="attachments" style={{ padding: 0, border: 0 }}>
              {compose.attachments.map((attachment, index) => (
                <span className="attachment" key={`${attachment.filename}-${index}`}>
                  <PaperclipIcon size={14} />
                  <span>
                    {attachment.filename}（{formatSize(attachment.size)}）
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`移除附件 ${attachment.filename}`}
                    onClick={() =>
                      patchCompose({
                        attachments: compose.attachments.filter((_, i) => i !== index),
                      })
                    }
                  >
                    <XIcon size={12} />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="dialog-foot">
          <input
            ref={fileRef}
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => {
              void addFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <button type="button" className="button" onClick={() => fileRef.current?.click()}>
            <PaperclipIcon size={16} />
            添加附件
          </button>
          <span className="grow" />
          <button type="button" className="button" onClick={closeCompose}>
            取消
          </button>
          <button type="submit" className="button button-primary" disabled={sending}>
            <PaperPlaneTiltIcon size={16} />
            {sending ? '发送中…' : '发送'}
          </button>
        </div>
      </form>
    </div>
  )
}
