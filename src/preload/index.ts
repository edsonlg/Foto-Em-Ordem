import { contextBridge, ipcRenderer } from 'electron'
import type { OrganizeProgress, OrganizeRequest, OrganizeResult, PhotoOrganizerApi } from '../shared/types'

const api: PhotoOrganizerApi = {
  chooseSourceFolders: () => ipcRenderer.invoke('dialog:choose-sources'),
  chooseDestinationFolder: () => ipcRenderer.invoke('dialog:choose-destination'),
  organize: (request: OrganizeRequest) => ipcRenderer.invoke('photos:organize', request),
  cancelOrganize: () => ipcRenderer.send('photos:cancel'),
  onProgress: (callback: (progress: OrganizeProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: OrganizeProgress) => callback(progress)
    ipcRenderer.on('photos:progress', listener)
    return () => ipcRenderer.removeListener('photos:progress', listener)
  }
}

contextBridge.exposeInMainWorld('photoOrganizer', api)
