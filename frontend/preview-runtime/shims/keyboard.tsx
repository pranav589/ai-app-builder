// A keyboard for the preview. The browser has none, so React Native's Keyboard events never fired and the kit's
// KeyboardLift (which lifts a screen's footer above the keyboard) could not be seen working. Focusing a text field now
// slides a keyboard up from the bottom and fires the same events a phone does, with the height that phone's keyboard has.
// The keys type into the field, so the footer, the search key and the lift can all be tried with the mouse.

import * as React from "react"
import { config, createStore, themeStore } from "../bridge"

const IOS = config.platform === "ios"
const { width, height: screenHeight, insets } = config.device

/** What a phone reports: the QWERTY keyboard with its suggestion bar, plus (on iOS) the home indicator area under it. Android reports the keyboard above the navigation bar. */
const HEIGHT = IOS ? (insets.bottom ? 291 : 260) + insets.bottom : 286
const BAR = IOS ? 44 : 48

type Listener = (e: unknown) => void
const listeners = new Map<string, Set<Listener>>()
const state = createStore({ visible: false })

// Android reports the keyboard's height above the navigation bar it covers; iOS reports all of it.
const REPORTED = IOS ? HEIGHT : HEIGHT - insets.bottom

function emit(name: string, shown: boolean) {
  const h = shown ? REPORTED : 0
  const coordinates = { screenX: 0, width, height: h, screenY: screenHeight - (shown ? HEIGHT : 0) }
  for (const l of listeners.get(name) ?? []) l({ duration: 250, easing: "keyboard", isEventFromThisApp: true, endCoordinates: coordinates, startCoordinates: coordinates })
}

// iOS announces before and after the move; Android only once it is done.
function change(shown: boolean) {
  if (state.get().visible === shown) return
  state.set({ visible: shown })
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

document.addEventListener("focusin", (e) => isTextField(e.target as Element) && change(true))
// Focus moves from one field to the next through a moment with none: only a field that stays unfocused hides the keyboard.
document.addEventListener("focusout", () => window.setTimeout(() => !isTextField(document.activeElement) && change(false), 60))

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]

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
  const { visible } = React.useSyncExternalStore(state.subscribe, state.get)
  const dark = React.useSyncExternalStore(themeStore.subscribe, () => themeStore.get().theme.mode === "dark")
  const bg = IOS ? (dark ? "#2b2b2d" : "#d1d3d9") : dark ? "#202124" : "#eceff1"
  const gap = IOS ? 6 : 6
  return (
    <div style={{ position: "fixed", left: 0, right: 0, bottom: 0, height: HEIGHT, background: bg, transform: visible ? "none" : "translateY(100%)", transition: "transform 0.25s cubic-bezier(0.32, 0.72, 0, 1)", zIndex: 1000, pointerEvents: visible ? "auto" : "none", display: "flex", flexDirection: "column", padding: `0 ${IOS ? 3 : 4}px`, boxSizing: "border-box" }}>
      <div style={{ height: BAR, display: "flex", alignItems: "center", justifyContent: "center", color: dark ? "#bbb" : "#666", fontSize: 15, fontFamily: IOS ? '-apple-system, "PV Inter", sans-serif' : '"PV Roboto", sans-serif' }}>Suggestions</div>
      <div style={{ display: "flex", flexDirection: "column", gap: IOS ? 12 : gap }}>
        {ROWS.map((row, i) => (
          <div key={row} style={{ display: "flex", gap, padding: i === 1 ? "0 18px" : 0 }}>
            {i === 2 ? <Key label="⇧" wide={42} dark={dark} onPress={() => {}} /> : null}
            {[...row].map((c) => (
              <Key key={c} label={c} dark={dark} onPress={() => press(c)} />
            ))}
            {i === 2 ? <Key label="⌫" wide={42} dark={dark} onPress={() => press("delete")} /> : null}
          </div>
        ))}
        <div style={{ display: "flex", gap }}>
          <Key label="123" wide={IOS ? 92 : 56} dark={dark} onPress={() => {}} />
          <Key label="space" flex dark={dark} onPress={() => press("space")} />
          <Key label={IOS ? "return" : "⏎"} wide={IOS ? 92 : 56} dark={dark} onPress={() => press("return")} />
        </div>
      </div>
    </div>
  )
}
