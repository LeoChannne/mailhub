import { describe, expect, it } from 'vitest'
import {
  MS_SCOPES,
  buildBody,
  describeOAuthError,
  deviceCodeUrl,
  isClientId,
  tokenUrl,
} from '../src/main/mail/oauth'

describe('微软设备码授权参数', () => {
  it('租户决定端点地址', () => {
    expect(deviceCodeUrl('consumers')).toBe(
      'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode',
    )
    expect(tokenUrl('organizations')).toBe(
      'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
    )
  })

  it('申请令牌时带上 IMAP、SMTP 与离线刷新权限', () => {
    expect(MS_SCOPES).toContain('https://outlook.office.com/IMAP.AccessAsUser.All')
    expect(MS_SCOPES).toContain('https://outlook.office.com/SMTP.Send')
    expect(MS_SCOPES).toContain('offline_access')
  })

  it('请求体按表单编码，空格转成 +', () => {
    const body = buildBody({ client_id: 'abc', scope: MS_SCOPES.join(' ') })
    const parsed = new URLSearchParams(body)
    expect(parsed.get('client_id')).toBe('abc')
    expect(parsed.get('scope')).toBe(MS_SCOPES.join(' '))
    expect(body).not.toContain(' ')
  })

  it('Client ID 必须是 GUID 形态', () => {
    expect(isClientId('11111111-2222-3333-4444-555555555555')).toBe(true)
    expect(isClientId(' 11111111-2222-3333-4444-555555555555 ')).toBe(true)
    expect(isClientId('1234')).toBe(false)
    expect(isClientId('11111111222233334444555555555555')).toBe(false)
    expect(isClientId('')).toBe(false)
  })
})

describe('微软错误码翻译', () => {
  it('无效应用标识给出可操作提示', () => {
    const text = describeOAuthError('unauthorized_client', 'AADSTS700038: xxx is not a valid application identifier')
    expect(text).toMatch(/Client ID 无效/)
  })

  it('未开启公共客户端流时指向 Azure 设置项', () => {
    const text = describeOAuthError('invalid_client', 'AADSTS7000218: The request body must contain client_assertion')
    expect(text).toMatch(/公共客户端/)
  })

  it('设备码过期与用户拒绝分别提示', () => {
    expect(describeOAuthError('expired_token', '')).toMatch(/设备码已过期/)
    expect(describeOAuthError('access_denied', '')).toMatch(/拒绝/)
  })

  it('刷新令牌失效时要求重新授权', () => {
    expect(describeOAuthError('invalid_grant', '')).toMatch(/重新授权/)
  })

  it('缺少权限时指向 Azure 权限配置', () => {
    expect(describeOAuthError('invalid_scope', '')).toMatch(/IMAP.AccessAsUser.All/)
  })

  it('未知错误保留微软原文首行，不编造原因', () => {
    const text = describeOAuthError('weird_error', 'AADSTS99999: something happened\r\ntrace id: abc')
    expect(text).toBe('AADSTS99999: something happened')
    expect(describeOAuthError('weird_error', '')).toBe('微软授权失败（weird_error）')
  })

  it('租户与账号不匹配时提示改用通用租户', () => {
    const text = describeOAuthError('invalid_request', 'AADSTS50020: user account is not in tenant')
    expect(text).toMatch(/通用\(common\)/)
  })

  it('租户未分配应用时指向门户或通用租户', () => {
    const text = describeOAuthError('unauthorized_client', 'AADSTS50002: app is not authorized for this tenant')
    expect(text).toMatch(/分配给该租户/)
    expect(text).toMatch(/通用\(common\)/)
  })
})
