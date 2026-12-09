import './style.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/600.css'
import '@fontsource/dm-sans/700.css'
import '@fontsource/dm-mono/400.css'
import '@fontsource/dm-mono/500.css'
import '@fontsource/playfair-display/600.css'
import type { OrganizeProgress, OrganizeResult, TransferMode } from '../shared/types'

const sourceButton = document.querySelector<HTMLButtonElement>('#choose-sources')!
const destinationButton = document.querySelector<HTMLButtonElement>('#choose-destination')!
const sourceList = document.querySelector<HTMLDivElement>('#source-list')!
const destinationLabel = document.querySelector<HTMLElement>('#destination-label')!
const runButton = document.querySelector<HTMLButtonElement>('#run-organize')!
const cancelButton = document.querySelector<HTMLButtonElement>('#cancel-organize')!
const extensionsInput = document.querySelector<HTMLInputElement>('#extensions')!
const deduplicateInput = document.querySelector<HTMLInputElement>('#deduplicate')!
const progressCopy = document.querySelector<HTMLDivElement>('#progress-copy')!
const progressCount = document.querySelector<HTMLDivElement>('#progress-count')!
const progressBar = document.querySelector<HTMLSpanElement>('#progress-bar')!
const results = document.querySelector<HTMLElement>('#results')!

let sourceFolders: string[] = []
let destinationFolder: string | null = null
let mode: TransferMode = 'copy'
let busy = false
let cancelRequested = false

function renderSources(): void {
  sourceList.replaceChildren()
  if (sourceFolders.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = 'Nenhuma pasta selecionada'
    sourceList.append(empty)
    return
  }

  for (const [index, folder] of sourceFolders.entries()) {
    const row = document.createElement('div')
    row.className = 'folder-row'
    const icon = document.createElement('span')
    icon.className = 'folder-row-icon'
    icon.textContent = '▱'
    const path = document.createElement('span')
    path.className = 'folder-path'
    path.title = folder
    path.textContent = folder
    const removeButton = document.createElement('button')
    removeButton.type = 'button'
    removeButton.className = 'remove-folder'
    removeButton.title = 'Remover pasta selecionada'
    removeButton.setAttribute('aria-label', `Remover pasta ${folder}`)
    removeButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" /></svg>'
    removeButton.disabled = busy
    removeButton.addEventListener('click', () => {
      if (busy) return
      sourceFolders.splice(index, 1)
      renderSources()
      updateRunButton()
    })
    row.append(icon, path, removeButton)
    sourceList.append(row)
  }
}

function updateRunButton(): void {
  runButton.disabled = busy || sourceFolders.length === 0 || !destinationFolder
  sourceList.querySelectorAll<HTMLButtonElement>('.remove-folder').forEach((button) => {
    button.disabled = busy
  })
}

function setProgress(progress: OrganizeProgress): void {
  const percentage = progress.total === 0 ? 0 : Math.round((progress.processed / progress.total) * 100)
  progressBar.style.width = `${percentage}%`
  progressCount.textContent = progress.total > 0 ? `${progress.processed} / ${progress.total}` : ''
  if (cancelRequested) return
  if (progress.total > 0 && progress.currentFile) {
    progressCopy.textContent = progress.phase === 'indexing'
      ? `Verificando destino: ${progress.currentFile}`
      : `Analisando ${progress.currentFile}`
  } else if (progress.total > 0) {
    progressCopy.textContent = 'Finalizando organização'
  }
}

function showResults(result: OrganizeResult): void {
  results.replaceChildren()
  results.hidden = false

  const heading = document.createElement('h2')
  heading.textContent = result.cancelled ? 'Processamento cancelado' : 'Organização concluída'
  const summary = document.createElement('p')
  const transferred = mode === 'move' ? result.moved : result.copied
  const foundText = `${result.discovered} ${result.discovered === 1 ? 'imagem encontrada' : 'imagens encontradas'}`
  summary.textContent = `${foundText} · ${transferred} ${mode === 'move' ? 'movidas' : 'copiadas'} · ${result.skippedDuplicates} duplicadas evitadas · ${result.skippedNoExif} sem data EXIF · ${result.errors.length} com erro`
  results.append(heading, summary)

  if (result.errors.length > 0) {
    const details = document.createElement('details')
    const label = document.createElement('summary')
    label.textContent = 'Ver arquivos com erro'
    const list = document.createElement('ul')
    for (const error of result.errors.slice(0, 20)) {
      const item = document.createElement('li')
      item.textContent = error
      list.append(item)
    }
    details.append(label, list)
    results.append(details)
  }
}

sourceButton.addEventListener('click', async () => {
  const selected = await window.photoOrganizer.chooseSourceFolders()
  if (selected.length > 0) sourceFolders = [...new Set([...sourceFolders, ...selected])]
  renderSources()
  updateRunButton()
})

destinationButton.addEventListener('click', async () => {
  const selected = await window.photoOrganizer.chooseDestinationFolder()
  if (selected) {
    destinationFolder = selected
    destinationLabel.textContent = selected
    destinationLabel.title = selected
    destinationButton.classList.add('has-selection')
  }
  updateRunButton()
})

document.querySelectorAll<HTMLButtonElement>('.mode-button').forEach((button) => {
  button.addEventListener('click', () => {
    mode = button.dataset.mode as TransferMode
    document.querySelectorAll('.mode-button').forEach((candidate) => {
      const active = candidate === button
      candidate.classList.toggle('active', active)
      candidate.setAttribute('aria-pressed', String(active))
    })
  })
})

const removeProgressListener = window.photoOrganizer.onProgress(setProgress)
window.addEventListener('beforeunload', removeProgressListener)

runButton.addEventListener('click', async () => {
  if (!destinationFolder || sourceFolders.length === 0 || busy) return
  const extensions = extensionsInput.value.split(',').map((extension) => extension.trim()).filter(Boolean)
  if (extensions.length === 0) {
    progressCopy.textContent = 'Informe ao menos uma extensão de imagem.'
    extensionsInput.focus()
    return
  }

  busy = true
  cancelRequested = false
  cancelButton.hidden = false
  cancelButton.disabled = false
  results.hidden = true
  progressBar.style.width = '0%'
  progressCount.textContent = ''
  progressCopy.textContent = 'Procurando imagens…'
  runButton.querySelector('span')!.textContent = 'Organizando…'
  updateRunButton()

  try {
    const result = await window.photoOrganizer.organize({
      sourceFolders,
      destinationFolder,
      mode,
      extensions,
      deduplicate: deduplicateInput.checked
    })
    showResults(result)
    progressCopy.textContent = result.cancelled ? 'Processamento cancelado' : 'Organização concluída'
    if (!result.cancelled) progressBar.style.width = '100%'
  } catch (error) {
    progressCopy.textContent = error instanceof Error ? error.message : 'Não foi possível organizar as imagens.'
  } finally {
    busy = false
    cancelRequested = false
    cancelButton.hidden = true
    cancelButton.disabled = false
    runButton.querySelector('span')!.textContent = 'Organizar fotos'
    updateRunButton()
  }
})

cancelButton.addEventListener('click', () => {
  if (!busy || cancelRequested) return
  cancelRequested = true
  cancelButton.disabled = true
  progressCopy.textContent = 'Cancelando após a operação atual…'
  window.photoOrganizer.cancelOrganize()
})
