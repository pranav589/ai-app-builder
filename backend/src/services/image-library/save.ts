import { db, imageLibrary } from "@/db"
import { isImageLibraryCategory } from "@app/shared/image-library/categories"
import { tokenizeQuery } from "./match"

/**
 * Adds a generated photo to the library so the next app that needs the same thing matches it instead of
 * generating another. Only the model's generic description is stored, never anything from the user's prompt.
 */
export async function saveGeneratedImage(image: { jobId: string; imagekitFileId: string; url: string; description: string; category?: string | null }): Promise<void> {
  await db
    .insert(imageLibrary)
    .values({
      id: `img_${image.jobId}`,
      imagekitFileId: image.imagekitFileId,
      url: image.url,
      category: isImageLibraryCategory(image.category) ? image.category : "general",
      description: image.description,
      tags: tokenizeQuery(image.description, ""),
    })
    .onConflictDoNothing()
}
