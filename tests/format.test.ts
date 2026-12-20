import { describe, expect, it } from 'vitest'
import {
  displayName,
  formatFullDate,
  formatListDate,
  formatSize,
  forwardSubject,
  initial,
  joinAddresses,
  quoteBody,
  replySubject,
} from '../src/renderer/src/utils/format'

describe('日期格式化', () => {
  it('今天显示时分', () => {
    expect(formatListDate(new Date().toISOString())).toMatch(/^\d{2}:\d{2}$/)
  })

  it('本年显示月日，更早显示完整日期', () => {
    const now = new Date()
    const thisYear = new Date(now.getFullYear(), 0, 2, 10, 30)
    if (now.getMonth() === 0 && now.getDate() === 2) {
      expect(formatListDate(thisYear.toISOString())).toMatch(/^\d{2}:\d{2}$/)
    } else {
      expect(formatListDate(thisYear.toISOString())).toBe('01-02')
    }
    expect(formatListDate('2001-02-03T04:05:06.000Z')).toBe('2001-02-03')
  })

  it('空值与非法值返回空串', () => {
    expect(formatListDate(null)).toBe('')
    expect(formatListDate('not-a-date')).toBe('')
    expect(formatFullDate(null)).toBe('')
  })

  it('完整日期带星期', () => {
    expect(formatFullDate('2001-02-03T04:05:06.000Z')).toMatch(/^2001-02-03 周. \d{2}:\d{2}$/)
  })
})

describe('其他格式化', () => {
  it('文件大小按量级换算', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2.0 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('显示名优先取姓名', () => {
    expect(displayName([{ name: '张三', address: 'a@b.com' }])).toBe('张三')
    expect(displayName([{ name: '', address: 'a@b.com' }])).toBe('a@b.com')
    expect(displayName([])).toBe('（无发件人）')
  })

  it('多个地址用顿号连接', () => {
    expect(
      joinAddresses([
        { name: '甲', address: 'a@b.com' },
        { name: '', address: 'c@d.com' },
      ]),
    ).toBe('甲 <a@b.com>、c@d.com')
    expect(joinAddresses([])).toBe('')
  })

  it('头像取首字符', () => {
    expect(initial('zhangwei')).toBe('Z')
    expect(initial('张三')).toBe('张')
    expect(initial('  ')).toBe('?')
  })

  it('引用正文逐行加前缀', () => {
    expect(quoteBody('a' + String.fromCharCode(10) + 'b')).toBe('> a' + String.fromCharCode(10) + '> b')
    expect(quoteBody('')).toBe('')
  })

  it('回复与转发主题不重复加前缀', () => {
    expect(replySubject('你好')).toBe('Re: 你好')
    expect(replySubject('Re: 你好')).toBe('Re: 你好')
    expect(forwardSubject('你好')).toBe('Fwd: 你好')
    expect(forwardSubject('FWD: 你好')).toBe('FWD: 你好')
  })
})