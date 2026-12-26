// Entry point of the preview runtime (bundled to public/preview/runtime.js by
// scripts/build-preview.mjs). Runs inside a sandboxed iframe and renders the
// generated Expo app with react-native-web.

import * as React from "react"
import { createRoot } from "react-dom/client"

import { post } from "./bridge"
import "./inspect"
import { RouterRoot } from "./router/root"

const css = `
html,body{height:100%;margin:0;overflow:hidden;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
#root{display:flex;flex-direction:column;height:100%;overflow:hidden}
input,textarea{caret-color:auto}
.pv-ios-spin{animation:pv-steps 1s steps(12) infinite}
.pv-md-spin{animation:pv-turn 1.4s linear infinite}
.pv-md-arc{animation:pv-arc 1.4s ease-in-out infinite}
@keyframes pv-steps{to{transform:rotate(360deg)}}
@keyframes pv-turn{to{transform:rotate(360deg)}}
@keyframes pv-arc{0%{stroke-dasharray:1 126;stroke-dashoffset:0}50%{stroke-dasharray:80 126;stroke-dashoffset:-30}100%{stroke-dasharray:80 126;stroke-dashoffset:-124}}
::-webkit-scrollbar{display:none}
*{scrollbar-width:none}
`
const style = document.createElement("style")
style.textContent = css
document.head.appendChild(style)

window.addEventListener("error", (e) => post({ kind: "error", message: e.message }))
window.addEventListener("unhandledrejection", (e) => {
  const reason = (e as PromiseRejectionEvent).reason
  post({ kind: "error", message: reason instanceof Error ? reason.message : String(reason) })
})

createRoot(document.getElementById("root")!).render(<RouterRoot />)
post({ kind: "ready" })
