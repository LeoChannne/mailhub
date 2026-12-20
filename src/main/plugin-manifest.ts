import { resolve, sep } from 'node:path'

/** mailhub-plugin.json 的校验与类型（纯函数，便于单测）。 */
export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  author?: string
  /** 入口文件，相对插件目录，默认 index.js */
  main: string
}

export type ManifestResult =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; error: string }

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 入口路径必须留在插件目录里：拒绝绝对路径、.. 与跨盘符。 */
export function isInside(dir: string, candidate: string): boolean {
  const root = resolve(dir)
  const target = resolve(candidate)
  return target === root || target.startsWith(root + sep)
}

export function parsePluginManifest(text: string, folder: string): ManifestResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'mailhub-plugin.json 不是有效的 JSON' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'mailhub-plugin.json 顶层必须是对象' }
  }
  const obj = raw as Record<string, unknown>
  const id = str(obj.id)
  const name = str(obj.name)
  const version = str(obj.version)
  if (!id) return { ok: false, error: '缺少插件 id' }
  if (!ID_PATTERN.test(id)) return { ok: false, error: `插件 id 只能包含字母、数字、点、横线与下划线：${id}` }
  if (!name) return { ok: false, error: '缺少插件 name' }
  if (!version) return { ok: false, error: '缺少插件 version' }
  const main = str(obj.main) || 'index.js'
  if (main.includes('..') || resolve(folder, main) === resolve(folder)) {
    return { ok: false, error: 'main 必须是插件目录内的文件' }
  }
  const manifest: PluginManifest = {
    id,
    name,
    version,
    description: str(obj.description),
    main,
  }
  const author = str(obj.author)
  if (author) manifest.author = author
  return { ok: true, manifest }
}

/** 插件命令 id 形如 hello-mailhub:打开欢迎页；只允许简单字符。 */
export function isValidCommandId(id: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)
}
