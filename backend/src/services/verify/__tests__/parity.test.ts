import { describe, expect, it } from "vitest"
import { parityDiagnostics } from "@/lib/verify/gates/parity"

const codes = (code: string) => parityDiagnostics("app/home.tsx", code).map((d) => d.code)

describe("preview parity warnings", () => {
  it("warns about looks the preview cannot draw", () => {
    expect(codes(`<BlurView experimentalBlurMethod="dimezisBlurView" />`)).toContain("parity_blur_method")
    expect(codes(`<BlurView blurMethod="dimezisBlurViewSdk31Plus" />`)).toContain("parity_blur_method")
    expect(codes(`<Pressable android_ripple={{ color: "#fff" }} />`)).toContain("parity_ripple")
    expect(codes(`const s = { elevation: 4 }`)).toContain("parity_elevation")
  })

  it("warns about icon families the preview does not ship, not Ionicons", () => {
    expect(codes(`import { Ionicons, Feather } from "@expo/vector-icons"`)).toEqual(["parity_icon_family"])
    expect(codes(`import { Ionicons } from "@expo/vector-icons"`)).toEqual([])
  })

  it("only warns, so the build is not blocked", () => {
    expect(parityDiagnostics("app/home.tsx", `const s = { elevation: 4 }`).every((d) => d.severity === "warning")).toBe(true)
  })
})
