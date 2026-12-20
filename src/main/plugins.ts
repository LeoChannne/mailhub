import { app, shell } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import type { PluginCommandInfo, PluginEvent, PluginInfo, PluginListResult } from '../shared/types'
import { isInside, isValidCommandId, parsePluginManifest, type PluginManifest } from './plugin-manifest'
import { listAccounts } from './store'

/**
 * 插件宿主（beta）：从 <userData>/plugins/<目录>/mailhub-plugin.json 读取清单，
 * 用 CommonJS 方式加载入口文件，把一份受限的 api 传给插件的 activate(api)。
 * 任何一步失败都记到 PluginInfo.error 上，不影响应用其余部分。
 */

const requireFromHere = createRequire(__filename)

interface PluginCommandDef {
  id: string
  name: string
  description?: string
  run: () => unknown
}

type PluginHandler = (payload: unknown) => unknown

interface PluginRecord {
  folder: string
  id: string
  manifest: PluginManifest | null
  enabled: boolean
  loaded: boolean
  error?: string
  commands: Map<string, PluginCommandDef>
  handlers: Map<string, PluginHandler[]>
  storage: Record<string, unknown> | null
}

interface PluginHost {
  dir: string
  statePath: string
  records: PluginRecord[]
  broadcast: (event: PluginEvent) => void
}

let host: PluginHost | null = null
const logPrefix = '[plugins]'

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function readDisabled(path: string): string[] {
  try {
    if (!existsSync(path)) return []
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { disabled?: unknown }).disabled)) {
      return ((parsed as { disabled: unknown[] }).disabled).filter((v): v is string => typeof v === 'string')
    }
  } catch {
    /* 状态文件损坏时按全部启用处理 */
  }
  return []
}

function writeDisabled(path: string, disabled: string[]): void {
  try {
    writeFileSync(path, JSON.stringify({ disabled }, null, 2), 'utf8')
  } catch (err) {
    console.warn(logPrefix, '保存插件状态失败', errorText(err))
  }
}

function storagePath(id: string): string {
  const dir = join(app.getPath('userData'), 'plugin-data')
  mkdirSync(dir, { recursive: true })
  return join(dir, `${id}.json`)
}

function readStorage(id: string): Record<string, unknown> {
  try {
    const text = readFileSync(storagePath(id), 'utf8')
    const parsed: unknown = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    /* 首次使用还没有数据文件 */
  }
  return {}
}

function toast(message: string): void {
  if (!host) return
  host.broadcast({ type: 'toast', message: String(message) })
}

function createApi(rec: PluginRecord): Record<string, unknown> {
  const manifest = rec.manifest!
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    log: (...args: unknown[]) => console.log(`[plugin:${manifest.id}]`, ...args),
    toast: (message: string) => toast(message),
    commands: {
      register: (command: { id?: string; name?: string; description?: string; run?: () => unknown }) => {
        if (!command || typeof command !== 'object') return false
        const rawId = typeof command.id === 'string' ? command.id.trim() : ''
        const name = typeof command.name === 'string' ? command.name.trim() : ''
        if (!rawId || !name || typeof command.run !== 'function') {
          console.warn(logPrefix, manifest.id, '命令缺少 id / name / run，已忽略')
          return false
        }
        if (!isValidCommandId(rawId)) {
          console.warn(logPrefix, manifest.id, '命令 id 不合法', rawId)
          return false
        }
        const fullId = `${manifest.id}:${rawId}`
        rec.commands.set(fullId, {
          id: fullId,
          name,
          ...(typeof command.description === 'string' ? { description: command.description } : {}),
          run: command.run,
        })
        return true
      },
    },
    events: {
      on: (name: string, handler: PluginHandler) => {
        if (typeof name !== 'string' || typeof handler !== 'function') return () => undefined
        const list = rec.handlers.get(name) ?? []
        list.push(handler)
        rec.handlers.set(name, list)
        return () => {
          const now = rec.handlers.get(name) ?? []
          rec.handlers.set(name, now.filter((fn) => fn !== handler))
        }
      },
    },
    storage: {
      get: (key: string) => {
        if (!rec.storage) rec.storage = readStorage(manifest.id)
        return rec.storage[key]
      },
      set: (key: string, value: unknown) => {
        if (!rec.storage) rec.storage = readStorage(manifest.id)
        rec.storage[key] = value
        try {
          writeFileSync(storagePath(manifest.id), JSON.stringify(rec.storage, null, 2), 'utf8')
        } catch (err) {
          console.warn(logPrefix, manifest.id, '保存插件数据失败', errorText(err))
        }
      },
    },
    mail: {
      listAccounts: () => listAccounts().map((a) => ({ id: a.id, name: a.name, email: a.email })),
    },
  }
}

function clearRecord(rec: PluginRecord): void {
  rec.loaded = false
  rec.commands.clear()
  rec.handlers.clear()
  rec.error = undefined
}

async function loadRecord(rec: PluginRecord): Promise<void> {
  if (!rec.manifest) return
  const entry = resolve(rec.folder, rec.manifest.main)
  if (!isInside(rec.folder, entry) || !existsSync(entry)) {
    rec.error = `找不到入口文件：${rec.manifest.main}`
    return
  }
  try {
    const resolved = requireFromHere.resolve(entry)
    delete requireFromHere.cache[resolved]
    const loaded: unknown = requireFromHere(entry)
    const candidate = loaded && typeof loaded === 'object' && 'default' in loaded ? (loaded as { default: unknown }).default : loaded
    const api = createApi(rec)
    if (typeof candidate === 'function') {
      await (candidate as (a: unknown) => unknown)(api)
    } else if (candidate && typeof candidate === 'object' && typeof (candidate as { activate?: unknown }).activate === 'function') {
      await (candidate as { activate: (a: unknown) => unknown }).activate(api)
    } else {
      throw new Error('入口文件需要导出 activate(api) 函数，或直接导出函数')
    }
    rec.loaded = true
    rec.error = undefined
  } catch (err) {
    rec.loaded = false
    rec.error = errorText(err)
  }
}

function scan(hostRef: PluginHost): PluginRecord[] {
  const records: PluginRecord[] = []
  const disabled = new Set(readDisabled(hostRef.statePath))
  let entries: string[] = []
  try {
    entries = readdirSync(hostRef.dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    /* 目录不存在时当作没有插件 */
  }
  const seen = new Set<string>()
  for (const folder of entries) {
    const folderPath = join(hostRef.dir, folder)
    const manifestPath = join(folderPath, 'mailhub-plugin.json')
    const record: PluginRecord = {
      folder: folderPath,
      id: folder,
      manifest: null,
      enabled: !disabled.has(folder),
      loaded: false,
      commands: new Map(),
      handlers: new Map(),
      storage: null,
    }
    if (!existsSync(manifestPath)) {
      record.error = '缺少 mailhub-plugin.json'
      records.push(record)
      continue
    }
    const parsed = parsePluginManifest(readFileSync(manifestPath, 'utf8'), folderPath)
    if (!parsed.ok) {
      record.error = parsed.error
      records.push(record)
      continue
    }
    record.manifest = parsed.manifest
    record.id = parsed.manifest.id
    record.enabled = !disabled.has(parsed.manifest.id)
    if (seen.has(record.id)) {
      record.error = `插件 id 重复：${record.id}`
      records.push(record)
      continue
    }
    seen.add(record.id)
    records.push(record)
  }
  return records
}

function publicInfo(rec: PluginRecord): PluginInfo {
  const commands: PluginCommandInfo[] = [...rec.commands.values()].map((c) => ({
    id: c.id,
    name: c.name,
    ...(c.description ? { description: c.description } : {}),
  }))
  return {
    id: rec.id,
    name: rec.manifest?.name ?? rec.id,
    version: rec.manifest?.version ?? '',
    description: rec.manifest?.description ?? '',
    ...(rec.manifest?.author ? { author: rec.manifest.author } : {}),
    enabled: rec.enabled,
    loaded: rec.loaded,
    ...(rec.error ? { error: rec.error } : {}),
    commands,
  }
}

function snapshot(hostRef: PluginHost): PluginListResult {
  return { plugins: hostRef.records.map(publicInfo), dir: hostRef.dir }
}

function ensureHost(): PluginHost {
  if (host) return host
  const dir = join(app.getPath('userData'), 'plugins')
  mkdirSync(dir, { recursive: true })
  host = { dir, statePath: join(app.getPath('userData'), 'plugins-state.json'), records: [], broadcast: () => undefined }
  return host
}

/** 启动时调用：建目录、扫描插件并加载已启用的。 */
export async function initPluginHost(broadcast: (event: PluginEvent) => void): Promise<void> {
  const h = ensureHost()
  h.broadcast = broadcast
  h.records = scan(h)
  for (const rec of h.records) {
    if (rec.enabled && rec.manifest) await loadRecord(rec)
  }
}

export function listPlugins(): PluginListResult {
  return snapshot(ensureHost())
}

export async function reloadPlugins(): Promise<PluginListResult> {
  const h = ensureHost()
  h.records = scan(h)
  for (const rec of h.records) {
    if (rec.enabled && rec.manifest) await loadRecord(rec)
  }
  return snapshot(h)
}

export async function setPluginEnabled(id: string, enabled: boolean): Promise<PluginListResult> {
  const h = ensureHost()
  const rec = h.records.find((r) => r.id === id)
  if (!rec) return snapshot(h)
  rec.enabled = enabled
  const disabled = new Set(readDisabled(h.statePath))
  if (enabled) disabled.delete(rec.id)
  else disabled.add(rec.id)
  writeDisabled(h.statePath, [...disabled])
  if (enabled && rec.manifest) {
    clearRecord(rec)
    await loadRecord(rec)
  } else {
    rec.loaded = false
    rec.commands.clear()
    rec.handlers.clear()
  }
  return snapshot(h)
}

export async function openPluginsDir(): Promise<void> {
  const h = ensureHost()
  await shell.openPath(h.dir)
}

export async function invokePluginCommand(commandId: string): Promise<{ ok: boolean; message: string }> {
  const h = ensureHost()
  for (const rec of h.records) {
    const command = rec.commands.get(commandId)
    if (!command) continue
    if (!rec.loaded) return { ok: false, message: `插件 ${rec.id} 未加载` }
    try {
      const result = await command.run()
      const message = typeof result === 'string' && result ? result : `已执行：${command.name}`
      return { ok: true, message }
    } catch (err) {
      return { ok: false, message: `命令执行失败：${errorText(err)}` }
    }
  }
  return { ok: false, message: '找不到插件命令' }
}

/** 主进程在 interesting 的时刻调用：把事件发给所有已加载插件的监听器。 */
export function emitPluginEvent(name: string, payload: unknown): void {
  if (!host) return
  for (const rec of host.records) {
    if (!rec.loaded) continue
    const handlers = rec.handlers.get(name) ?? []
    for (const handler of handlers) {
      try {
        const result = handler(payload)
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          void (result as Promise<unknown>).catch((err: unknown) => console.warn(`[plugin:${rec.id}]`, errorText(err)))
        }
      } catch (err) {
        console.warn(`[plugin:${rec.id}]`, errorText(err))
      }
    }
  }
}
