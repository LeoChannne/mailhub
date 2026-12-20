/// <reference types="vite/client" />
import type { MailHubApi } from '../../shared/api'

declare global {
  interface Window {
    mailhub: MailHubApi
  }
}

export {}
