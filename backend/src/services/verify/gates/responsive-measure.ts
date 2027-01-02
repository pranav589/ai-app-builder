// The in-page half of the responsive gate: a script, run inside Chromium on a mounted screen, that reports where the
// layout doesn't fit this phone. It is a string because the backend has no DOM typings and Playwright serialises it
// anyway. It returns { issues: { code, text, eid, amount }[] } and touches nothing.
//
// Seven problems it finds, all things a person sees on a small phone and the jsdom render gate cannot:
//   overflow   an element reaches past the screen's left or right edge (and isn't inside a horizontal scroller);
//   clipped    text that an ancestor with overflow hidden cuts off;
//   under_bar  something tappable inside the status bar, or one that cannot scroll away inside the home indicator area;
//   overlap    text mostly hidden behind another box that scrolls with it;
//   broken_word  a word split across two lines because its box is too narrow.
//   under_fab  a row's own control (a check, a toggle, a button) mostly under the floating action button at rest.
//   tab_bar    a tab of the app's own tab bar that is off screen, too small to tap, or covered.

import { TAB_BAR_TEST_ID } from "@app/shared/manifest/tab-bar"
import { WAITING_PIN_TEST_ID } from "@app/shared/preview/protocol"

export const MEASURE_SCRIPT = `({ width, height, top, bottom }) => {
  const body = document.querySelector('[data-testid="pv-screen-body"]')
  if (!body) return { issues: [] }
  const SLACK = 2
  const issues = []
  const eidOf = (el) => { const e = el.closest("[data-eid]"); return e ? e.getAttribute("data-eid") : null }
  const labelOf = (el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).replace(/\\s+/g, " ").trim().slice(0, 40)
  // A swipeable pager (top tabs) keeps its other pages laid out beside the one showing, hidden from assistive tech: a hidden
  // box wholly off screen isn't seen. One that reaches onto the screen (a decorative icon past the edge) is, so it is still measured.
  const onHiddenPage = (el) => {
    for (let p = el.closest('[aria-hidden="true"]'); p; p = p.parentElement && p.parentElement.closest('[aria-hidden="true"]')) {
      const pr = p.getBoundingClientRect()
      if (pr.right <= SLACK || pr.left >= width - SLACK) return true
    }
    return false
  }
  // No map loads in this page, so its pins wait unseen in the corner, often under the status bar: on a phone they are on the map.
  const waitingPin = (el) => !!el.closest('[data-testid="${WAITING_PIN_TEST_ID}"]')
  const visible = (el, cs, r) => r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0" && !waitingPin(el) && !onHiddenPage(el)
  const inHScroller = (el) => {
    for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX
      if (o === "auto" || o === "scroll") return true
    }
    return false
  }
  const inVScroller = (el) => {
    for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY
      if (o === "auto" || o === "scroll") return true
    }
    return false
  }
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
  const interactive = (el) => el.matches('[role="button"], a, input, textarea, [role="tab"]')

  // What a screen draws behind itself (the kit's backdrop) is cut at the screen on purpose: a soft shape runs off the edge.
  const over = new Set()
  for (const el of body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (!visible(el, cs, r) || cs.position === "fixed" || inHScroller(el) || el.closest('[data-testid="kit-backdrop"]')) continue
    // What shows is what an ancestor that clips doesn't cut away (a progress fill slid out of its track is not overflow).
    let left = r.left
    let right = r.right
    for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX === "visible") continue
      const pr = p.getBoundingClientRect()
      // A box as wide as the screen (the scroll area, the app root) cutting something off is the very bug; only a smaller box excuses it.
      if (pr.width >= width - SLACK) continue
      left = Math.max(left, pr.left)
      right = Math.min(right, pr.right)
    }
    if (right > width + SLACK || left < -SLACK) over.add(el)
  }
  // Report the outermost element that overflows: its children overflow only because it does.
  for (const el of over) {
    if (over.has(el.parentElement)) continue
    const r = el.getBoundingClientRect()
    issues.push({ code: "overflow", text: labelOf(el), eid: eidOf(el), amount: Math.round(Math.max(r.right - width, -r.left)) })
  }

  for (const el of body.querySelectorAll("*")) {
    if (!ownText(el)) continue
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (!visible(el, cs, r)) continue
    // Content inside a scroller may run past everything above it on that axis; only the other axis can cut it.
    let scrollsX = false
    let scrollsY = false
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const pc = getComputedStyle(p)
      const sx = pc.overflowX === "auto" || pc.overflowX === "scroll"
      const sy = pc.overflowY === "auto" || pc.overflowY === "scroll"
      scrollsX = scrollsX || sx
      scrollsY = scrollsY || sy
      if (pc.overflowX === "visible" && pc.overflowY === "visible") continue
      // numberOfLines clips on purpose (an ellipsis), whatever the box's height.
      if (pc.webkitLineClamp && pc.webkitLineClamp !== "none") continue
      const pr = p.getBoundingClientRect()
      const clipX = pc.overflowX !== "visible" && !scrollsX
      const clipY = pc.overflowY !== "visible" && !scrollsY
      const cutY = clipY ? Math.max(r.bottom - pr.bottom, pr.top - r.top) : 0
      const cutX = clipX ? Math.max(r.right - pr.right, pr.left - r.left) : 0
      const cut = Math.max(cutX, cutY)
      if (cut > SLACK) {
        // Which side it's cut on decides the fix: a height can't help text that a fixed width cuts.
        issues.push({ code: "clipped", text: labelOf(el), eid: eidOf(el), amount: Math.round(cut), axis: cutX > cutY ? "x" : "y" })
        break
      }
    }
  }

  for (const el of body.querySelectorAll("*")) {
    // The tab bar is the platform's own chrome and carries the home-indicator inset itself, so it is not the app's layout.
    if (!interactive(el) || el.matches('[role="tab"]')) continue
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (!visible(el, cs, r)) continue
    // Rows of a scrolling list run past the bottom at rest by design; only what cannot scroll away is judged there.
    const underBottom = r.bottom > height - bottom + SLACK && !inVScroller(el)
    if (r.top < top - SLACK || underBottom)
      issues.push({ code: "under_bar", text: labelOf(el), eid: eidOf(el), amount: Math.round(Math.max(top - r.top, underBottom ? r.bottom - (height - bottom) : 0)) })
  }
  const scrollerOf = (el) => {
    for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY
      if (o === "auto" || o === "scroll") return p
    }
    return null
  }
  const paints = (el) => {
    const cs = getComputedStyle(el)
    const m = cs.backgroundColor.match(/[\\d.]+/g)
    const alpha = m ? (m.length > 3 ? Number(m[3]) : 1) : 0
    return alpha > 0.5 || cs.backgroundImage !== "none" || /^(img|canvas|svg|video)$/i.test(el.tagName)
  }
  // What hides the text at a point: the box under the pointer if it paints or has text of its own (a transparent wrapper hides nothing).
  const coverOf = (hit, el) => {
    for (let b = hit; b && !b.contains(el); b = b.parentElement) if (paints(b) || ownText(b)) return b
    return null
  }

  // overlap: text mostly hidden behind another box that scrolls with it (a card pulled up over a title with a negative margin, two texts on one spot).
  // Fixed bars, floating buttons and scrims are other layers and sit outside this: they are in another scroller, or let the pointer through.
  for (const el of body.querySelectorAll("*")) {
    if (!ownText(el)) continue
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (!visible(el, cs, r) || cs.pointerEvents === "none" || r.bottom <= 0 || r.top >= height) continue
    // An icon glyph, initials or a count sit under a badge or an action on purpose; the bug is a sentence or a title going missing.
    const own = el.textContent.trim()
    if (own.length <= 3 || /^[\uE000-\uF8FF]+$/.test(own)) continue
    const y = Math.min(Math.max(r.top + r.height / 2, 1), height - 1)
    const home = scrollerOf(el)
    let valid = 0
    let covered = 0
    let other = null
    for (const f of [0.2, 0.5, 0.8]) {
      const x = r.left + r.width * f
      if (x < 0 || x >= width) continue
      valid++
      const hit = document.elementFromPoint(x, y)
      if (!hit || el.contains(hit) || waitingPin(hit)) continue
      const box = coverOf(hit, el)
      if (!box || scrollerOf(box) !== home || getComputedStyle(box).position === "fixed") continue
      covered++
      other = other || labelOf(box)
    }
    if (valid && covered * 2 > valid) issues.push({ code: "overlap", text: labelOf(el), other, eid: eidOf(el), amount: Math.round((100 * covered) / valid) })
  }

  // under_fab: a small control mostly under the floating button, so a tap there hits the fab. A whole-width row is fine: the
  // rest of it is still tappable, and the kit pads the list so the last row scrolls clear.
  const fab = document.querySelector('[data-testid="kit-fab"]')
  if (fab) {
    const f = fab.getBoundingClientRect()
    for (const el of body.querySelectorAll('[role="button"], [role="switch"], [role="checkbox"], input')) {
      if (fab.contains(el) || el.contains(fab)) continue
      const r = el.getBoundingClientRect()
      if (!visible(el, getComputedStyle(el), r) || r.width > width * 0.6) continue
      const ix = Math.max(0, Math.min(r.right, f.right) - Math.max(r.left, f.left)) * Math.max(0, Math.min(r.bottom, f.bottom) - Math.max(r.top, f.top))
      if (ix > 0.4 * r.width * r.height) issues.push({ code: "under_fab", text: labelOf(el), eid: eidOf(el), amount: Math.round((100 * ix) / (r.width * r.height)) })
    }
  }

  // broken_word: a word split across two lines because its box is too narrow (a stat cell, a chip). Hyphens and slashes may break, and a clamped text is cut on purpose.
  // The page has no network, so it lays text out in a system font that is narrower than the app's own (a serif display face runs 5-10% wider): widen the letters a little so a box that only just holds a word here is not trusted to hold it on a phone.
  const wider = document.createElement("style")
  wider.textContent = "* { letter-spacing: 0.05em !important }"
  document.head.appendChild(wider)
  for (const el of body.querySelectorAll("*")) {
    if (!ownText(el)) continue
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    if (!visible(el, cs, r) || cs.wordBreak === "break-all" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none")) continue
    let broken = null
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || broken) continue
      const re = /[^\\s\\-\\/]{4,}/g
      let m
      for (let i = 0; i < 60 && !broken && (m = re.exec(n.textContent)); i++) {
        const range = document.createRange()
        range.setStart(n, m.index)
        range.setEnd(n, m.index + m[0].length)
        const tops = [...range.getClientRects()].filter((q) => q.height > 0).map((q) => q.top)
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 3) broken = m[0]
      }
    }
    if (broken) issues.push({ code: "broken_word", text: broken, eid: eidOf(el), amount: broken.length })
  }
  wider.remove()

  // tab_bar: the app's own bar lies outside the screen's body, so nothing above has looked at it.
  const bar = document.querySelector('[data-testid="${TAB_BAR_TEST_ID}"]')
  for (const el of bar ? bar.querySelectorAll('[role="tab"]') : []) {
    const r = el.getBoundingClientRect()
    if (!visible(el, getComputedStyle(el), r)) continue
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const text = [...el.querySelectorAll("*")].find((c) => ownText(c) && !/^[\uE000-\uF8FF]+$/.test(c.textContent.trim()) && (c.getBoundingClientRect().left < -SLACK || c.getBoundingClientRect().right > width + SLACK))
    const problem =
      r.left < -SLACK || r.right > width + SLACK || text ? "runs past the edge of the screen"
      : r.bottom > height - bottom + SLACK ? "reaches into the home indicator or navigation bar area"
      : r.width < 44 - SLACK || r.height < 44 - SLACK ? "is only " + Math.round(r.width) + "x" + Math.round(r.height) + "pt, too small to tap"
      : !hit || !el.contains(hit) ? "is covered by something else, so it can't be tapped"
      : null
    if (problem) issues.push({ code: "tab_bar", text: labelOf(el), other: problem, eid: eidOf(el), amount: 0 })
  }

  return { issues }
}`
