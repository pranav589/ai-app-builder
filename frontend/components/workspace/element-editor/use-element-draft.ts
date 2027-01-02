import * as React from "react"

import type { ThemeColorKey } from "@app/shared/app-runtime/theme"
import { hasInk, takesStyle } from "@app/shared/preview/kit-props"
import type { ElementEdit, SelectedElement } from "@app/shared/preview/protocol"
import { useAppTheme } from "../app-runtime"
import { SHADOW_KEYS } from "./constants"
import type { PendingEdit, Shadow, SizeMode, Vals } from "./types"
import { initialValues, parseShadow, px, themeHex } from "./utils"

/**
 * What the selected element shows now, and every way to change it. One for the
 * toolbar and the full panel, so each opens on what was changed in the other.
 * Every change shows in the screen immediately (`onChange`).
 */
export function useElementDraft(element: SelectedElement, onChange: (edit: ElementEdit) => void) {
  const theme = useAppTheme()
  const eid = element.eid

  const orig = React.useRef<Vals>(initialValues(element.styles))
  const origText = React.useRef(element.text ?? "")
  const origImage = React.useRef<string>(element.imageSrc ?? "")
  const origShadow = React.useRef(parseShadow(element.styles.boxShadow))
  const [text, setText] = React.useState(origText.current)
  const [vals, setVals] = React.useState<Vals>(orig.current)
  /** Which theme token each color was picked as, so the chip can name it. */
  const [tokens, setTokens] = React.useState<Record<string, string | undefined>>({})
  const [shadow, setShadow] = React.useState<Shadow>(origShadow.current)
  const [sizeMode, setSizeMode] = React.useState<{ width: SizeMode; height: SizeMode }>({ width: "auto", height: "auto" })
  const [cornersEach, setCornersEach] = React.useState(() => new Set([orig.current.borderTopLeftRadius, orig.current.borderTopRightRadius, orig.current.borderBottomRightRadius, orig.current.borderBottomLeftRadius]).size > 1)
  const [dirty, setDirty] = React.useState(false)
  /** A kit component's own choices: its variant, tone... */
  const [choices, setChoices] = React.useState(element.props)

  const [currentImage, setCurrentImage] = React.useState<string>(element.imageSrc ?? "")
  const imageTouched = React.useRef(false)

  const touched = React.useRef(new Set<string>())
  const textTouched = React.useRef(false)

  // `from` is the text as the element showed it when picked, so the save
  // (on Done) edits exactly that text in the source and refuses rather than guess.
  const apply = (edit: PendingEdit) =>
    onChange({ eid, ...edit, from: edit.text !== undefined ? (element.text ?? undefined) : undefined })

  const applyImageSrc = (newUrl: string) => {
    setCurrentImage(newUrl)
    imageTouched.current = true
    setDirty(true)
    apply({ imageSrc: newUrl })
  }

  const revertImage = () => {
    applyImageSrc(origImage.current)
    imageTouched.current = false
  }

  /** Sets style properties: shown now, saved shortly. Values may be "theme:<token>:<hex>". */
  const set = (style: Record<string, string>) => {
    for (const k of Object.keys(style)) touched.current.add(k)
    setDirty(true)
    setVals((v) => {
      const next = { ...v }
      for (const [k, val] of Object.entries(style)) {
        const tok = /^theme:[A-Za-z]+:(#[0-9a-fA-F]{3,8})$/.exec(val)
        next[k] = tok ? tok[1].toLowerCase() : val
      }
      return next
    })
    apply({ style })
  }
  const setPx = (key: string, n: number) => set({ [key]: `${n}px` })
  const n = (key: string) => px(vals[key])

  const setColor = (key: string, c: { hex: string; token?: ThemeColorKey }) => {
    setTokens((t) => ({ ...t, [key]: c.token }))
    set({ [key]: c.token ? `theme:${c.token}:${c.hex}` : c.hex })
  }
  const applyShadow = (s: Shadow) => {
    setShadow(s)
    set(
      s.opacity > 0
        ? { shadowColor: "#000", shadowOffset: `0,${s.y}`, shadowOpacity: String(s.opacity), shadowRadius: String(s.blur), elevation: String(Math.max(1, Math.round(s.blur / 2))) }
        : { shadowOffset: "0,0", shadowOpacity: "0", shadowRadius: "0", elevation: "0" }
    )
  }

  const choose = (prop: string, value: string) => {
    setChoices((c) => ({ ...c, [prop]: value }))
    setDirty(true)
    apply({ props: { [prop]: value } })
  }

  const setSize = (key: "width" | "height", mode: SizeMode) => {
    setSizeMode((m) => ({ ...m, [key]: mode }))
    set({ [key]: mode === "auto" ? "auto" : mode === "fill" ? "100%" : `${Math.max(1, Math.round(element.rect[key]))}px` })
  }

  const changeText = (v: string) => {
    setText(v)
    textTouched.current = true
    setDirty(true)
    apply({ text: v })
  }

  const reset = () => {
    const style: Record<string, string> = {}
    for (const k of touched.current) {
      if (SHADOW_KEYS.includes(k)) continue
      const v = orig.current[k]
      // A property the source never set is put back to what it was showing.
      style[k] = v === "" ? "0px" : v
    }
    const hadShadow = SHADOW_KEYS.some((k) => touched.current.has(k))
    setVals(orig.current)
    setTokens({})
    setSizeMode({ width: "auto", height: "auto" })
    touched.current.clear()
    setDirty(false)
    if (Object.keys(style).length) apply({ style })
    if (hadShadow) {
      const s = origShadow.current
      setShadow(s)
      apply({
        style: s.opacity > 0
          ? { shadowColor: "#000", shadowOffset: `0,${s.y}`, shadowOpacity: String(s.opacity), shadowRadius: String(s.blur), elevation: String(Math.max(1, Math.round(s.blur / 2))) }
          : { shadowOffset: "0,0", shadowOpacity: "0", shadowRadius: "0", elevation: "0" },
      })
    }
    const chosen = Object.fromEntries(Object.entries(element.props).filter(([k, v]) => choices[k] !== v))
    if (Object.keys(chosen).length) apply({ props: chosen })
    setChoices(element.props)
    if (textTouched.current) {
      setText(origText.current)
      apply({ text: origText.current })
      textTouched.current = false
    }
    if (imageTouched.current) revertImage()
  }

  const setBorderWidth = (v: number) => {
    // A border with no color set would come out black: start from the theme's border color.
    const borderHex = themeHex(theme?.colors.border)
    if (v > 0 && n("borderWidth") === 0 && !touched.current.has("borderColor")) {
      setTokens((t) => ({ ...t, borderColor: borderHex ? "border" : undefined }))
      set({ borderWidth: `${v}px`, borderColor: borderHex ? `theme:border:${borderHex}` : vals.borderColor })
    } else setPx("borderWidth", v)
  }

  return {
    element, canStyle: !element.kit || takesStyle(element.tag), hasText: element.kit ? hasInk(element.tag) : element.text !== null, text, changeText, vals, set, setPx, n, tokens, setColor, shadow, applyShadow, sizeMode, setSize, choices, choose, cornersEach, setCornersEach,
    setBorderWidth, currentImage, origImage: origImage.current, applyImageSrc, revertImage, dirty, reset,
  }
}

export type ElementDraft = ReturnType<typeof useElementDraft>
