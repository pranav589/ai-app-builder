import type { DataModel } from "./data-model-types"

/** A value an "image" field can hold as-is: a web URL, or a local picked file/data URI. */
const IMAGE_REF = /^(https?|file|content|asset|data|blob):/i

/**
 * What the model writes in an "image" seed field before a photo is found: "<subject>, <setting>", e.g.
 * "flat white, ceramic cup on a wooden table". It always has a space and is never a URL, which is how it is
 * told apart from a real value; it must never reach the app.
 */
export function isImageDescription(v: unknown): v is string {
  if (typeof v !== "string") return false
  const t = v.trim()
  return /\s/.test(t) && !IMAGE_REF.test(t)
}

/** The model with every leftover image description replaced by "", so a screen never shows one as a broken photo. */
export function blankImageDescriptions(model: DataModel): DataModel {
  let changed = false
  const collections = model.collections.map((c) => {
    const imageFields = c.fields.filter((f) => f.type === "image").map((f) => f.name)
    if (!imageFields.length) return c
    const seed = c.seed.map((r) => {
      const hit = imageFields.filter((f) => isImageDescription(r[f]))
      if (!hit.length) return r
      changed = true
      return { ...r, ...Object.fromEntries(hit.map((f) => [f, ""])) }
    })
    return { ...c, seed }
  })
  return changed ? { ...model, collections } : model
}
