import { ImageResponse } from "next/og"

export const alt = "Tendril: AI mobile app builder"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

/** The card shown when a Tendril link is shared. */
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: "#1c1c1c", color: "#f1f1ef" }}>
        <div style={{ display: "flex", fontSize: 40, color: "#c3d2c1" }}>Tendril</div>
        <div style={{ display: "flex", fontSize: 88, lineHeight: 1.05, letterSpacing: "-0.035em", maxWidth: 960 }}>Turn a prompt into a phone app</div>
        <div style={{ display: "flex", fontSize: 32, color: "#b9bab5" }}>Real React Native code. Scan a QR code to run it.</div>
      </div>
    ),
    size
  )
}
