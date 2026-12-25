import { describe, expect, it } from "vitest"

import { checkGoogleServices } from "../firebase"

const file = (packages: string[], projectId: unknown = "photo-share-1a2b") =>
  JSON.stringify({
    project_info: { project_number: "123", project_id: projectId },
    client: packages.map((package_name) => ({ client_info: { mobilesdk_app_id: "1:123:android:abc", android_client_info: { package_name } } })),
  })

describe("checkGoogleServices", () => {
  it("accepts a file that has an Android app with the app's package", () => {
    expect(checkGoogleServices(file(["com.other.app", "com.asha.photos"]), "com.asha.photos")).toEqual({ projectId: "photo-share-1a2b", problem: null })
  })

  it("names the packages a file is for when the app's isn't one of them", () => {
    const { projectId, problem } = checkGoogleServices(file(["com.asha.photo"]), "com.asha.photos")
    expect(projectId).toBe("photo-share-1a2b")
    expect(problem).toMatch(/for com\.asha\.photo, not com\.asha\.photos/)
  })

  it("refuses what isn't google-services.json: other JSON, an iOS plist, a huge file", () => {
    expect(checkGoogleServices(JSON.stringify({ type: "service_account" }), "com.asha.photos").problem).toMatch(/names no Firebase project/)
    expect(checkGoogleServices('<?xml version="1.0"?><plist></plist>', "com.asha.photos").problem).toMatch(/isn't google-services.json/)
    expect(checkGoogleServices(file(["com.asha.photos"], 42), "com.asha.photos").problem).toMatch(/names no Firebase project/)
    expect(checkGoogleServices(" ".repeat(100_001), "com.asha.photos").problem).toMatch(/isn't google-services.json/)
  })
})
