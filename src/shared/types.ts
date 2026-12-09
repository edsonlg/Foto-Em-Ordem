export type TransferMode = 'copy' | 'move'

export interface OrganizeRequest {
  sourceFolders: string[]
  destinationFolder: string
  mode: TransferMode
  extensions: string[]
  deduplicate: boolean
}

export interface OrganizeProgress {
  processed: number
  total: number
  currentFile: string
  phase: 'indexing' | 'organizing'
}

export interface OrganizeResult {
  discovered: number
  copied: number
  moved: number
  skippedNoExif: number
  skippedDuplicates: number
  cancelled: boolean
  errors: string[]
}

export interface PhotoOrganizerApi {
  chooseSourceFolders(): Promise<string[]>
  chooseDestinationFolder(): Promise<string | null>
  organize(request: OrganizeRequest): Promise<OrganizeResult>
  cancelOrganize(): void
  onProgress(callback: (progress: OrganizeProgress) => void): () => void
}
