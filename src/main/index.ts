import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { createHash } from 'node:crypto'
import { constants as fsConstants, createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import exifr from 'exifr'
import type { OrganizeRequest, OrganizeResult } from '../shared/types'

const activeOperations = new Map<number, AbortController>()

function isInside(parent: string, child: string): boolean {
  const pathFromParent = relative(parent, child)
  return pathFromParent === '' || (!isAbsolute(pathFromParent) && !pathFromParent.startsWith(`..${sep}`) && pathFromParent !== '..')
}

async function collectImages(sourceFolders: string[], extensions: Set<string>, excludedFolder?: string, signal?: AbortSignal): Promise<string[]> {
  const files: string[] = []
  const visited = new Set<string>()
  const excludedPath = excludedFolder ? resolve(excludedFolder) : null

  async function visit(folder: string): Promise<void> {
    if (signal?.aborted) return
    const normalized = resolve(folder)
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
    if (visited.has(key) || (excludedPath && isInside(excludedPath, normalized))) return
    visited.add(key)

    let entries
    try {
      entries = await readdir(normalized, { withFileTypes: true })
    } catch (error) {
      throw new Error(`Não foi possível ler a pasta ${normalized}: ${String(error)}`)
    }

    for (const entry of entries) {
      if (signal?.aborted) return
      const path = join(normalized, entry.name)
      if (entry.isDirectory()) {
        await visit(path)
      } else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
        files.push(path)
      }
    }
  }

  for (const folder of sourceFolders) await visit(folder)
  return files
}

function dateFromExifValue(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value
  if (typeof value !== 'string') return null

  const match = value.match(/^(\d{4})[:/-](\d{2})[:/-](\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/)
  if (!match) return null

  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) return null
  return date
}

async function captureDate(filePath: string): Promise<Date | null> {
  try {
    const metadata = await exifr.parse(filePath, {
      pick: ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized']
    })
    if (!metadata) return null
    return dateFromExifValue(metadata.DateTimeOriginal)
      ?? dateFromExifValue(metadata.CreateDate)
      ?? dateFromExifValue(metadata.DateTimeDigitized)
  } catch {
    return null
  }
}

async function contentHash(filePath: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(filePath)
  const abortStream = () => stream.destroy(new Error('Cancelamento solicitado.'))
  signal.addEventListener('abort', abortStream, { once: true })
  try {
    for await (const chunk of stream) {
      if (signal.aborted) throw new Error('Cancelamento solicitado.')
      hash.update(chunk)
    }
  } finally {
    signal.removeEventListener('abort', abortStream)
  }
  return hash.digest('hex')
}

async function hashIfFile(filePath: string, signal: AbortSignal): Promise<string | null> {
  try {
    if (!(await stat(filePath)).isFile()) return null
    return await contentHash(filePath, signal)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function organize(request: OrganizeRequest, window: BrowserWindow, signal: AbortSignal): Promise<OrganizeResult> {
  if (!Array.isArray(request.sourceFolders) || request.sourceFolders.length === 0) {
    throw new Error('Selecione pelo menos uma pasta de origem.')
  }
  if (!request.destinationFolder) throw new Error('Selecione uma pasta de destino.')

  const extensions = new Set(
    request.extensions
      .map((extension) => extension.trim().toLowerCase())
      .filter(Boolean)
      .map((extension) => extension.startsWith('.') ? extension : `.${extension}`)
  )
  const result: OrganizeResult = {
    discovered: 0,
    copied: 0,
    moved: 0,
    skippedNoExif: 0,
    skippedDuplicates: 0,
    cancelled: false,
    errors: []
  }
  const images = await collectImages(request.sourceFolders, extensions, request.destinationFolder, signal)
  result.discovered = images.length
  if (signal.aborted) {
    result.cancelled = true
    return result
  }

  const knownHashes = new Set<string>()
  if (request.deduplicate) {
    const destinationImages = await collectImages([request.destinationFolder], extensions, undefined, signal)
    for (let index = 0; index < destinationImages.length; index += 1) {
      if (signal.aborted) break
      const filePath = destinationImages[index]
      window.webContents.send('photos:progress', {
        processed: index,
        total: destinationImages.length,
        currentFile: basename(filePath),
        phase: 'indexing'
      })
      try {
        knownHashes.add(await contentHash(filePath, signal))
      } catch (error) {
        if (signal.aborted) break
        throw error
      }
    }
  }

  if (signal.aborted) {
    result.cancelled = true
    return result
  }

  for (let index = 0; index < images.length; index += 1) {
    if (signal.aborted) {
      result.cancelled = true
      break
    }
    const sourcePath = images[index]
    window.webContents.send('photos:progress', {
      processed: index,
      total: images.length,
      currentFile: basename(sourcePath),
      phase: 'organizing'
    })

    try {
      let hash = request.deduplicate ? await contentHash(sourcePath, signal) : null
      if (signal.aborted) {
        result.cancelled = true
        break
      }
      if (hash && knownHashes.has(hash)) {
        result.skippedDuplicates += 1
        continue
      }

      const date = await captureDate(sourcePath)
      if (signal.aborted) {
        result.cancelled = true
        break
      }
      if (!date) {
        result.skippedNoExif += 1
        continue
      }

      const year = String(date.getFullYear())
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const targetFolder = join(request.destinationFolder, year, month)
      let targetPath = join(targetFolder, basename(sourcePath))
      const existingHash = await hashIfFile(targetPath, signal)
      if (signal.aborted) {
        result.cancelled = true
        break
      }

      if (existingHash !== null) {
        hash ??= await contentHash(sourcePath, signal)
        if (signal.aborted) {
          result.cancelled = true
          break
        }
        if (existingHash === hash) {
          result.skippedDuplicates += 1
          continue
        }

        targetPath = join(targetFolder, '_colisoes', hash, basename(sourcePath))
        const conflictHash = await hashIfFile(targetPath, signal)
        if (signal.aborted) {
          result.cancelled = true
          break
        }
        if (conflictHash === hash) {
          result.skippedDuplicates += 1
          continue
        }
        if (conflictHash !== null) throw new Error('Conflito inesperado no arquivo de destino com o mesmo hash.')
      }

      await mkdir(dirname(targetPath), { recursive: true })
      await copyFile(sourcePath, targetPath, fsConstants.COPYFILE_EXCL)
      if (hash) knownHashes.add(hash)
      if (request.mode === 'move') {
        await unlink(sourcePath)
        result.moved += 1
      } else {
        result.copied += 1
      }
    } catch (error) {
      if (signal.aborted) {
        result.cancelled = true
        break
      }
      result.errors.push(`${sourcePath}: ${String(error)}`)
    }
  }

  if (signal.aborted) result.cancelled = true

  window.webContents.send('photos:progress', {
    processed: images.length,
    total: images.length,
    currentFile: '',
    phase: 'organizing'
  })
  return result
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 760,
    minHeight: 620,
    backgroundColor: '#f4f3ee',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

ipcMain.handle('dialog:choose-sources', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'multiSelections'] })
  return result.canceled ? [] : result.filePaths
})

ipcMain.handle('dialog:choose-destination', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
  return result.canceled ? null : result.filePaths[0] ?? null
})

ipcMain.handle('photos:organize', async (event, request: OrganizeRequest) => {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) throw new Error('A janela da aplicação não está disponível.')
  if (activeOperations.has(event.sender.id)) throw new Error('Já existe uma organização em andamento.')

  const controller = new AbortController()
  activeOperations.set(event.sender.id, controller)
  event.sender.once('destroyed', () => controller.abort())
  try {
    return await organize(request, window, controller.signal)
  } finally {
    activeOperations.delete(event.sender.id)
  }
})

ipcMain.on('photos:cancel', (event) => {
  activeOperations.get(event.sender.id)?.abort()
})

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
