export type MyProject = {
  id: string
  name: string
  prompt: string | null
  status: string | null
  assetCount: number
  createdAt: string
  updatedAt: string
  themeColor: string | null
  isPublic: boolean
  publicSlug: string | null
}

export type PublicProject = {
  id: string
  name: string
  tagline: string | null
  themeColor: string | null
  previewScreens: unknown
  publicSlug: string
  isTemplate: boolean
}
