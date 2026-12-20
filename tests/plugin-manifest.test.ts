import { describe, expect, it } from 'vitest'
import { isInside, isValidCommandId, parsePluginManifest } from '../src/main/plugin-manifest'

describe('parsePluginManifest', () => {
  it('解析合法清单并给 main 默认值', () => {
    const result = parsePluginManifest(
      JSON.stringify({ id: 'hello-mailhub', name: '问候', version: '1.0.0' }),
      '/plugins/hello',
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.manifest.main).toBe('index.js')
      expect(result.manifest.description).toBe('')
    }
  })

  it('拒绝不是 JSON 的文本', () => {
    const result = parsePluginManifest('not json', '/plugins/x')
    expect(result.ok).toBe(false)
  })

  it('拒绝缺 id / name / version', () => {
    expect(parsePluginManifest(JSON.stringify({ name: 'a', version: '1' }), '/p').ok).toBe(false)
    expect(parsePluginManifest(JSON.stringify({ id: 'a', version: '1' }), '/p').ok).toBe(false)
    expect(parsePluginManifest(JSON.stringify({ id: 'a', name: 'a' }), '/p').ok).toBe(false)
  })

  it('拒绝非法 id 与越界 main', () => {
    expect(parsePluginManifest(JSON.stringify({ id: 'a b', name: 'a', version: '1' }), '/p').ok).toBe(false)
    expect(
      parsePluginManifest(JSON.stringify({ id: 'ok', name: 'a', version: '1', main: '../evil.js' }), '/p').ok,
    ).toBe(false)
  })

  it('允许自定义 main 与 author', () => {
    const result = parsePluginManifest(
      JSON.stringify({ id: 'ok', name: 'a', version: '1', main: 'lib/main.js', author: 'me', description: 'd' }),
      '/p',
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.manifest.main).toBe('lib/main.js')
      expect(result.manifest.author).toBe('me')
    }
  })
})

describe('isInside', () => {
  it('区分目录内与目录外', () => {
    expect(isInside('/plugins/a', '/plugins/a/index.js')).toBe(true)
    expect(isInside('/plugins/a', '/plugins/ab/index.js')).toBe(false)
    expect(isInside('/plugins/a', '/plugins/a/../b.js')).toBe(false)
  })
})

describe('isValidCommandId', () => {
  it('接受简单 id，拒绝带空格的', () => {
    expect(isValidCommandId('greet')).toBe(true)
    expect(isValidCommandId('bad id')).toBe(false)
    expect(isValidCommandId('a:b')).toBe(false)
  })
})

