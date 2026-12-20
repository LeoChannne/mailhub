import { describe, expect, it } from 'vitest'
import { extractSnippet, parseDetail } from '../src/main/mail/parse'
import type { MessageSummary } from '../src/shared/types'

const envelope: MessageSummary = {
  accountId: 'acc',
  mailbox: 'INBOX',
  uid: 7,
  seq: 1,
  subject: '旧主题',
  from: [{ name: '旧', address: 'old@example.com' }],
  to: [],
  date: null,
  unread: true,
  flagged: false,
  answered: false,
  hasAttachment: false,
  size: 0,
  snippet: '',
}

const CRLF = String.fromCharCode(13, 10)

function build(headers: string[], body: string): Buffer {
  return Buffer.from([...headers, '', body].join(CRLF), 'utf8')
}

const raw = build(
  [
    'From: 张三 <zhang@example.com>',
    'To: 我 <me@163.com>',
    'Cc: 抄送 <cc@example.com>',
    'Subject: 测试主题',
    'Message-ID: <abc@example.com>',
    'In-Reply-To: <parent@example.com>',
    'References: <root@example.com>',
    'Content-Type: text/plain; charset=utf-8',
  ],
  '这是一封测试邮件的正文。',
)

describe('邮件解析', () => {
  it('解析出地址、主题与正文', async () => {
    const detail = await parseDetail(raw, envelope)
    expect(detail.subject).toBe('测试主题')
    expect(detail.from).toEqual([{ name: '张三', address: 'zhang@example.com' }])
    expect(detail.to[0].address).toBe('me@163.com')
    expect(detail.cc[0].address).toBe('cc@example.com')
    expect(detail.messageId).toBe('<abc@example.com>')
    expect(detail.inReplyTo).toBe('<parent@example.com>')
    expect(detail.references).toContain('<root@example.com>')
    expect(detail.text).toContain('这是一封测试邮件的正文')
    expect(detail.hasAttachment).toBe(false)
    expect(detail.size).toBe(raw.length)
  })

  it('无附件时附件列表为空', async () => {
    const detail = await parseDetail(raw, envelope)
    expect(detail.attachments).toEqual([])
  })

  it('带附件时默认不带内容，指定后带 base64', async () => {
    const withFile = build(
      [
        'From: a@b.com',
        'Subject: 附件',
        'Content-Type: multipart/mixed; boundary="BOUND"',
      ],
      [
        '--BOUND',
        'Content-Type: text/plain; charset=utf-8',
        '',
        '正文',
        '--BOUND',
        'Content-Type: application/pdf; name="a.pdf"',
        'Content-Disposition: attachment; filename="a.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        'aGVsbG8=',
        '--BOUND--',
        '',
      ].join(CRLF),
    )
    const lean = await parseDetail(withFile, envelope)
    expect(lean.hasAttachment).toBe(true)
    expect(lean.attachments).toHaveLength(1)
    expect(lean.attachments[0].filename).toBe('a.pdf')
    expect(lean.attachments[0].content).toBeUndefined()
    const full = await parseDetail(withFile, envelope, { includeAttachmentContent: true })
    expect(Buffer.from(full.attachments[0].content ?? '', 'base64').toString('utf8')).toBe('hello')
  })

  it('摘要截断到 160 字', async () => {
    const long = build(['Content-Type: text/plain; charset=utf-8'], '正'.repeat(500))
    expect((await extractSnippet(long)).length).toBe(160)
  })

  it('原文损坏时摘要返回空串', async () => {
    expect(await extractSnippet(Buffer.from([0xff, 0xfe, 0x00, 0x01]))).toBe('')
  })
})