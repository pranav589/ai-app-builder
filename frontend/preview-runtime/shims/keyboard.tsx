// A keyboard for the preview. The browser has none, so React Native's Keyboard events never fired and the kit's
// KeyboardLift (which lifts a screen's footer above the keyboard) could not be seen working. Focusing a text field now
// slides a keyboard up from the bottom and fires the same events a phone does, with the height that phone's keyboard has.
// The keys type into the field, so the footer, the search key and the lift can all be tried with the mouse.

import * as React from "react"
import { config, createStore, onDevice, themeStore } from "../bridge"

let IOS = true
let width = 0
let screenHeight = 0
/** What a phone reports: the QWERTY keyboard with its suggestion bar, plus (on iOS) the home indicator area under it. Android reports the keyboard above the navigation bar. */
let HEIGHT = 0
let BAR = 0
// Android reports the keyboard's height above the navigation bar it covers; iOS reports all of it.
let REPORTED = 0
onDevice(() => {
  IOS = config.platform === "ios"
  const { insets } = config.device
  ;({ width, height: screenHeight } = config.device)
  HEIGHT = IOS ? (insets.bottom ? 291 : 260) + insets.bottom : 286
  BAR = IOS ? 44 : 48
  REPORTED = IOS ? HEIGHT : HEIGHT - insets.bottom
})

type Listener = (e: unknown) => void
const listeners = new Map<string, Set<Listener>>()
// "number" is the pad a numeric field gets; "symbols" is what the 123 key switches to.
type Layout = "letters" | "symbols" | "number"
const state = createStore<{ visible: boolean; layout: Layout }>({ visible: false, layout: "letters" })


function emit(name: string, shown: boolean) {
  const h = shown ? REPORTED : 0
  const coordinates = { screenX: 0, width, height: h, screenY: screenHeight - (shown ? HEIGHT : 0) }
  for (const l of listeners.get(name) ?? []) l({ duration: 250, easing: "keyboard", isEventFromThisApp: true, endCoordinates: coordinates, startCoordinates: coordinates })
}

// iOS announces before and after the move; Android only once it is done.
function change(shown: boolean) {
  if (state.get().visible === shown) return
  state.set({ ...state.get(), visible: shown })
  const name = shown ? "Show" : "Hide"
  if (IOS) emit(`keyboardWill${name}`, shown)
  window.setTimeout(() => emit(`keyboardDid${name}`, shown), IOS ? 250 : 180)
  emit("keyboardDidChangeFrame", shown)
}

export const Keyboard = {
  addListener(name: string, cb: Listener) {
    const set = listeners.get(name) ?? new Set<Listener>()
    listeners.set(name, set.add(cb))
    return { remove: () => void set.delete(cb) }
  },
  removeAllListeners: (name: string) => void listeners.delete(name),
  dismiss: () => (document.activeElement as HTMLElement | null)?.blur?.(),
  isVisible: () => state.get().visible,
  metrics: () => (state.get().visible ? { screenX: 0, width, height: REPORTED, screenY: screenHeight - HEIGHT } : undefined),
  scheduleLayoutAnimation() {},
}

const NO_KEYBOARD = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "file", "color", "image"])
const isTextField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
  (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !NO_KEYBOARD.has(el.type))) && !el.readOnly

const layoutFor = (el: HTMLInputElement | HTMLTextAreaElement): Layout => (el.inputMode === "numeric" || el.inputMode === "decimal" || el.type === "tel" ? "number" : "letters")

/** As a phone does, scrolls a field the keyboard would cover to just above it. Only its own scroller moves: scrollIntoView would drag the whole app. */
function reveal(el: Element) {
  const covered = el.getBoundingClientRect().bottom + 12 - (window.innerHeight - HEIGHT)
  if (covered <= 0) return
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) {
      p.scrollTop += covered
      return
    }
  }
}

document.addEventListener("focusin", (e) => {
  const el = e.target as Element
  if (!isTextField(el)) return
  state.set({ ...state.get(), layout: layoutFor(el) })
  change(true)
  // After the screen has finished lifting for the keyboard: until then there may be nowhere to scroll to.
  window.setTimeout(() => document.activeElement === el && reveal(el), 320)
})
// Focus moves from one field to the next through a moment with none: only a field that stays unfocused hides the keyboard.
document.addEventListener("focusout", () => window.setTimeout(() => !isTextField(document.activeElement) && change(false), 60))

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
const SYMBOL_ROWS = ["1234567890", "-/:;()$&@", ".,?!'#%+="]
const PAD_ROWS = ["123", "456", "789"]

function press(key: string) {
  const el = document.activeElement
  if (!isTextField(el)) return
  if (key === "delete") document.execCommand("delete")
  else if (key === "return" && el instanceof HTMLInputElement) {
    for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", bubbles: true }))
  } else document.execCommand("insertText", false, key === "space" ? " " : key === "return" ? "\n" : key)
}

function Key({ label, wide, dark, flex, onPress }: { label: string; wide?: number; dark: boolean; flex?: boolean; onPress: () => void }) {
  const special = wide !== undefined || flex
  const bg = IOS ? (special ? (dark ? "#4a4a4c" : "#aeb3be") : dark ? "#6b6b6d" : "#ffffff") : special ? (dark ? "#3c4043" : "#dde1e6") : dark ? "#303134" : "#ffffff"
  return (
    <div onMouseDown={(e) => e.preventDefault()} onClick={onPress} style={{ flex: flex ? 1 : wide ? undefined : 1, width: wide, height: IOS ? 42 : 48, borderRadius: IOS ? 5 : 8, background: bg, color: dark ? "#fff" : "#000", boxShadow: IOS ? "0 1px 0 rgba(0,0,0,0.3)" : "none", display: "flex", alignItems: "center", justifyContent: "center", fontSize: IOS ? 22 : 20, fontFamily: IOS ? '-apple-system, "PV Inter", sans-serif' : '"PV Roboto", sans-serif', userSelect: "none", cursor: "pointer" }}>
      {label}
    </div>
  )
}

export function SimulatedKeyboard() {
  const { visible, layout } = React.useSyncExternalStore(state.subscribe, state.get)
  const dark = React.useSyncExternalStore(themeStore.subscribe, () => themeStore.get().theme.mode === "dark")
  const bg = IOS ? (dark ? "#2b2b2d" : "#d1d3d9") : dark ? "#202124" : "#eceff1"
  const gap = 6
  const key = (c: string) => <Key key={c} label={c} dark={dark} onPress={() => press(c)} />
  const erase = <Key label="⌫" wide={layout === "number" ? undefined : 42} dark={dark} onPress={() => press("delete")} />
  const show = (next: Layout) => () => state.set({ ...state.get(), layout: next })
  return (
    <div data-testid="pv-keyboard" style={{ position: "fixed", left: 0, right: 0, bottom: 0, height: HEIGHT, background: bg, transform: visible ? "none" : "translateY(100%)", transition: "transform 0.25s cubic-bezier(0.32, 0.72, 0, 1)", zIndex: 1000, pointerEvents: visible ? "auto" : "none", display: "flex", flexDirection: "column", padding: `0 ${IOS ? 3 : 4}px`, boxSizing: "border-box" }}>
      <div style={{ height: BAR, display: "flex", alignItems: "center", justifyContent: "center", color: dark ? "#bbb" : "#666", fontSize: 15, fontFamily: IOS ? '-apple-system, "PV Inter", sans-serif' : '"PV Roboto", sans-serif' }}>Suggestions</div>
      <div style={{ display: "flex", flexDirection: "column", gap: IOS ? 12 : gap }}>
        {layout === "number" ? (
          <>
            {PAD_ROWS.map((row) => (
              <div key={row} style={{ display: "flex", gap }}>
                {[...row].map(key)}
              </div>
            ))}
            <div style={{ display: "flex", gap }}>
              {key(".")}
              {key("0")}
              {erase}
            </div>
          </>
        ) : (
          <>
            {(layout === "symbols" ? SYMBOL_ROWS : ROWS).map((row, i) => (
              <div key={row} style={{ display: "flex", gap, padding: layout === "letters" && i === 1 ? "0 18px" : 0 }}>
                {layout === "letters" && i === 2 ? <Key label="⇧" wide={42} dark={dark} onPress={() => {}} /> : null}
                {[...row].map(key)}
                {i === 2 ? erase : null}
              </div>
            ))}
            <div style={{ display: "flex", gap }}>
              <Key label={layout === "symbols" ? "ABC" : "123"} wide={IOS ? 92 : 56} dark={dark} onPress={show(layout === "symbols" ? "letters" : "symbols")} />
              <Key label="space" flex dark={dark} onPress={() => press("space")} />
              <Key label={IOS ? "return" : "⏎"} wide={IOS ? 92 : 56} dark={dark} onPress={() => press("return")} />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
