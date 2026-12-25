// The creator's google-services.json: Android delivers pushes through Firebase, and the file ties the build to their
// Firebase project. Expo holds the matching Firebase key; Tendril never sees it.

export const GOOGLE_SERVICES_PATH = "google-services.json"
const MAX_LENGTH = 100_000

type GoogleServices = {
  project_info?: { project_id?: unknown }
  client?: { client_info?: { android_client_info?: { package_name?: unknown } } }[]
}

export type GoogleServicesCheck = { projectId: string | null; problem: string | null }

/** The Firebase project the file is for, and what is wrong with it for an app with this Android package. */
export function checkGoogleServices(text: string, androidPackage: string): GoogleServicesCheck {
  let file: GoogleServices
  try {
    if (text.length > MAX_LENGTH) throw new Error("too long")
    file = JSON.parse(text) as GoogleServices
  } catch {
    return { projectId: null, problem: "That isn't google-services.json. In Firebase, open Project settings, pick your Android app and download google-services.json." }
  }
  const projectId = typeof file.project_info?.project_id === "string" ? file.project_info.project_id : null
  if (!projectId) return { projectId: null, problem: "That isn't google-services.json: it names no Firebase project." }
  const packages = (Array.isArray(file.client) ? file.client : []).map((c) => c.client_info?.android_client_info?.package_name).filter((p): p is string => typeof p === "string")
  if (!packages.includes(androidPackage)) {
    return {
      projectId,
      problem: `This file is for ${packages.join(", ") || "no Android app"}, not ${androidPackage}. In Firebase, add an Android app with the package ${androidPackage}, then download google-services.json again.`,
    }
  }
  return { projectId, problem: null }
}
