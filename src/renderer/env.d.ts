import type { PhotoOrganizerApi } from '../shared/types'

declare global {
  interface Window {
    photoOrganizer: PhotoOrganizerApi
  }
}

export {}
