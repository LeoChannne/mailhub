import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const agent = require('../examples/plugins/mail-agent/lib/agent.js')
const plugin = require('../examples/plugins/mail-agent/index.js')

describe('mail-agent 纯函数', () => {
  it('normalizeBaseUrl 接受 /v1 与 /chat/completions，去掉查询与末尾斜杠', () => {
    expect(agent.normalizeBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1')
    expect(agent.normalizeBaseUrl('https://api.deepseek.com/v1/chat/completions?x=1')).toBe(
      'https://api.deepseek.com/v1',
    )
    expect(agent.chatCompletionsUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1/chat/completions')
  })

  it('normalizeBaseUrl 拒绝空值、非 http 协议与内嵌凭据', () => {
    expect(() => agent.normalizeBaseUrl('')).toThrow()
    expect(() => agent.normalizeBaseUrl('ftp://example.com')).toThrow()
    expect(() => agent.normalizeBaseUrl('https://user:pass@example.com/v1')).toThrow()
  })

  it('sanitizeKey 去空白并拒绝含空白字符的令牌', () => {
    expect(agent.sanitizeKey('  sk-abc  ')).toBe('sk-abc')
    expect(() => agent.sanitizeKey('sk abc')).toThrow()
    expect(() => agent.sanitizeKey('')).toThrow()
  })

  it('parseAction 解析裸 JSON 与代码块里的工具调用', () => {
    expect(agent.parseAction('{"action":"list_accounts","args":{}}')).toEqual({
      action: 'list_accounts',
      args: {},
    })
    expect(agent.parseAction('```json\n{"action":"read_message","args":{"uid":3}}\n```')).toEqual({
      action: 'read_message',
      args: { uid: 3 },
    })
    expect(agent.parseAction('普通回答，不是 JSON')).toBeNull()
    expect(agent.parseAction('{"foo":"bar"}')).toBeNull()
  })

  it('describeHttpError 给出中文提示且不泄露请求细节', () => {
    expect(agent.describeHttpError(401, '{"error":{"message":"bad key"}}')).toContain('认证失败')
    expect(agent.describeHttpError(429, '')).toContain('限流')
    expect(agent.describeHttpError(500, '')).toContain('暂时不可用')
    expect(agent.describeHttpError(400, '{"error":{"message":"model not found"}}')).toContain('model not found')
  })

  it('stripHtml 去掉标签和脚本', () => {
    expect(agent.stripHtml('<style>a{}</style><p>你好 &amp; <b>世界</b></p><script>x</script>')).toBe('你好 & 世界')
  })
})

function createApi() {
  const storage: Record<string, unknown> = {}
  const secrets: Record<string, string> = {}
  const commands: Record<string, any> = {}
  const calls: unknown[] = []
  const api = {
    log: () => undefined,
    storage: {
      get: (key: string) => storage[key],
      set: (key: string, value: unknown) => {
        storage[key] = value
      },
    },
    secrets: {
      get: (key: string) => secrets[key] ?? null,
      set: (key: string, value: string | null) => {
        if (value === null) delete secrets[key]
        else secrets[key] = value
        return true
      },
    },
    commands: {
      register: (command: any) => {
        commands[command.id] = command
        return true
      },
    },
    mail: {
      listAccounts: async () => [{ id: 'a1', name: '工作', email: 'me@example.com' }],
      listMailboxes: async () => [{ path: 'INBOX', name: '收件箱', unread: 2, total: 5 }],
      listMessages: async () => ({
        total: 1,
        messages: [
          {
            uid: 9,
            unread: true,
            subject: '测试',
            from: [{ name: 'A', address: 'a@example.com' }],
            date: '2026-12-20T00:00:00.000Z',
            snippet: '内容',
          },
        ],
      }),
      getMessage: async () => ({
        uid: 9,
        subject: '测试',
        from: [],
        to: [],
        cc: [],
        date: '2026-12-20T00:00:00.000Z',
        text: '正文',
        html: '',
        attachments: [],
      }),
      search: async () => [],
      setFlags: async (...args: unknown[]) => {
        calls.push(['setFlags', ...args])
      },
      move: async (...args: unknown[]) => {
        calls.push(['move', ...args])
      },
      delete: async (...args: unknown[]) => {
        calls.push(['delete', ...args])
      },
      send: async (input: unknown) => {
        calls.push(['send', input])
        return { ok: true }
      },
    },
  }
  plugin.activate(api)
  return { commands, calls, storage, secrets }
}

describe('mail-agent 插件命令', () => {
  it('配置命令保存地址与模型，令牌只进 secrets', async () => {
    const { commands, storage, secrets } = createApi()
    const result = await commands.configure.run({
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test-123',
      model: 'deepseek-chat',
    })
    expect(result.ok).toBe(true)
    expect(storage.settings).toEqual({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' })
    expect(secrets.apiKey).toBe('sk-test-123')
    expect(JSON.stringify(storage)).not.toContain('sk-test-123')
  })

  it('配置命令留空令牌时保留旧令牌', async () => {
    const { commands, secrets } = createApi()
    await commands.configure.run({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-old', model: 'gpt-4o-mini' })
    const result = await commands.configure.run({ baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o' })
    expect(result.ok).toBe(true)
    expect(secrets.apiKey).toBe('sk-old')
  })

  it('没有令牌时问 Mail Agent 给出配置提示', async () => {
    const { commands } = createApi()
    const result = await commands.ask.run({ message: '看看邮件' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('还没有配置 AI 令牌')
  })
})
