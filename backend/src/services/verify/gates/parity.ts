// Looks that a phone draws and the browser preview cannot: the preview is react-native-web, so these render
// differently there, and the person judging the app by its preview would be judging something else. The kit avoids
// them; this tells the coder when a screen reaches for one anyway. Warnings, not errors: the app still builds.

import type { Diagnostic } from "@app/shared/verify/types"

const PROPS: { code: string; re: RegExp; message: string }[] = [
  { code: "parity_blur_method", re: /\b(experimentalBlurMethod|blurMethod|BlurTargetView)\b/, message: "experimentalBlurMethod, blurMethod and BlurTargetView change how an Android phone blurs, and the preview cannot show it. Leave BlurView at its default." },
  { code: "parity_ripple", re: /\bandroid_ripple\b/, message: "android_ripple draws a touch ripple on Android phones only; the preview shows none. Use PressableScale from @/motion, which looks the same everywhere." },
  { code: "parity_elevation", re: /\belevation\s*:/, message: "elevation is Android's shadow and the preview draws none. Use boxShadow, which both draw." },
]

// The preview ships only Ionicons' glyphs; another family would be drawn as the nearest Ionicons glyph there.
const OTHER_ICON_FAMILY = /import\s*\{([^}]*)\}\s*from\s*["']@expo\/vector-icons["']/g

export function parityDiagnostics(file: string, code: string): Diagnostic[] {
  const out: Diagnostic[] = PROPS.filter((p) => p.re.test(code)).map((p) => ({ gate: "policy", code: p.code, severity: "warning", file, message: p.message }))
  for (const m of code.matchAll(OTHER_ICON_FAMILY)) {
    const others = m[1].split(",").map((n) => n.trim().split(/\s+as\s+/)[0]).filter((n) => n && n !== "Ionicons")
    if (others.length)
      out.push({ gate: "policy", code: "parity_icon_family", severity: "warning", file, message: `${others.join(", ")} from @expo/vector-icons is drawn as an Ionicons look-alike in the preview. Use Ionicons so the preview and the phone show the same icon.` })
  }
  return out
}
