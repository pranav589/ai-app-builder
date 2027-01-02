// Messages between the workspace (host) and a preview frame running a
// generated React Native app on react-native-web. Shared by both sides.
//
// The frame is sandboxed without same-origin access: it has no storage or
// network of its own. App data, auth, file storage and native system UI all
// go through these messages to the host, which talks to the app's backend
// (local storage, or the provider the creator connected).

import type { AppTheme } from "@app/shared/app-runtime/theme"
import type { EditableProps } from "@app/shared/preview/kit-props"

/** On a pin with no map to stand on yet: unseen in the map's corner, so a layout check skips it. */
export const WAITING_PIN_TEST_ID = "pv-waiting-pin"

export const BRIDGE_TAG = "anything-preview/1"

/** A global the frame sets where every screen has to be seen, whoever it is for (read by the app's lib/roles.ts). */
export const EVERY_ROLE_FLAG = "__EVERY_ROLE__"

export type PreviewMode = "static" | "interactive"

export type RuntimeSnapshot = {
  collections: Record<string, Record<string, unknown>[]>
  settings: Record<string, unknown>
  user: { name: string; email: string; avatar?: string } | null
  signedIn: boolean
}

/** Planned screens, so the app can say "still being built" instead of "missing". */
export type PlannedRoute = { pathname: string; name: string; state: "pending" | "generating" | "ready" | "error" }

/** The phone a frame pretends to be: what the app reads as its window, insets, status bar and font size. */
export type DeviceMetrics = {
  width: number
  height: number
  insets: { top: number; bottom: number }
  /** 1 normally; above 1 when the preview is showing the phone's large-text setting. */
  fontScale: number
}

export type FrameConfig = {
  mode: PreviewMode
  /** Pathname the app opens on, e.g. "/home". */
  route: string
  platform: "ios" | "android"
  appName: string
  device: DeviceMetrics
  /** The person has every role the app gives people: the build's checks open each screen. Always so in a static frame. */
  everyRole?: boolean
}

/** What an element keeps its distance from when the phone is another size: the left or top side, the right or bottom one, the middle, or both sides. */
export type Pin = "start" | "center" | "end" | "stretch"
/** Null on an axis where the layout decides. */
export type Pins = { x: Pin | null; y: Pin | null }

/** Lining elements up with each other (or one with what it's in), or putting the same space between them. */
export type Align = "left" | "center" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y"

/** What the inline editor learns about a picked element. */
export type SelectedElement = {
  /** "file:line:Type", e.g. "app/(tabs)/home.tsx:42:Text". Points at the JSX in the source. */
  eid: string
  tag: string
  /** The element's one piece of text (its own, or a kit component's label/title), or null when it has none or several. */
  text: string | null
  /** A @/kit component used at this line. */
  kit: boolean
  /** The choices it was written with, of those it has (kit-props.ts): its variant, tone... */
  props: Record<string, string>
  /** It was put where it is by hand, and can go back to its place in the layout. */
  placed: boolean
  pins: Pins
  rect: { x: number; y: number; width: number; height: number }
  styles: Record<string, string>
  /** The tag of the nearest editable element around this one, or null at the top: what "select parent" would pick. */
  parent: string | null
  /** For image elements: the current image source URL if available */
  imageSrc?: string | null
}

/** A selected element as the chat and the AI agent see it: enough to find it again in the source. */
export type ElementRef = {
  /** "file:line:Type", the JSX the element came from. */
  eid: string
  tag: string
  /** What it shows, when it has one piece of text. */
  text: string | null
  screenId?: string
  screenName?: string
}

/** One child of a JSX element: the parent's eid and the child's position among its children, as React counts them. */
export type SlotRef = { eid: string; index: number }

export type ElementEdit = {
  eid: string
  text?: string
  /** The text being replaced, as it currently is in the source: picks the right element/prop when a line has several. */
  from?: string
  style?: Record<string, string>
  /** The new image source URL to write into JSX (for Image / ExpoImage components) */
  imageSrc?: string
  /** Kit component props (a Text's variant, an icon's size): what resizing one changes. */
  props?: EditableProps
  /**
   * The element's children from now on, in order; `count` is how many its source has. A child can come from another
   * element (it moves here), and one no element lists anymore is deleted. An eid that names a copy (eid.ts) duplicates it.
   */
  children?: { count: number; order: SlotRef[] }
  /** The element `eid` is a duplicate of: it starts with the unsaved changes made to that one so far. Not sent to the server. */
  copyOf?: string
}

/** Frame -> host. */
export type FrameMessage =
  | { kind: "ready" }
  | { kind: "rpc"; id: number; method: string; args: Record<string, unknown> }
  | { kind: "route"; pathname: string }
  | { kind: "error"; message: string; file?: string }
  | { kind: "select"; element: SelectedElement }
  /** Several elements are selected, or the box around them moved. */
  | { kind: "select-many"; count: number; rect: SelectedElement["rect"] }
  /** Edit Mode: a drag began. From here the host passes the pointer on when it leaves the frame. */
  | { kind: "drag-start" }
  | { kind: "drag-end" }
  /** Edit Mode: Shift went down or up. The toolbar steps aside, so what's under it can be selected too. */
  | { kind: "shift"; held: boolean }
  /** Edit Mode: a change made on the screen, which already shows it. Several with the same step are undone together. */
  | { kind: "edit"; edits: ElementEdit[]; step: string }
  /** Edit Mode: the shortcut was pressed inside the frame. */
  | { kind: "undo" }
  | { kind: "redo" }
  /** Edit Mode: a tap on nothing editable. */
  | { kind: "deselect" }
  /** The selected element moved or resized (after an edit, or a scroll inside the app). */
  | { kind: "element-rect"; eid: string; rect: SelectedElement["rect"] }

/** Host -> frame. */
export type HostMessage =
  | { kind: "rpc-result"; id: number; result?: unknown; error?: string }
  /** Compiled CommonJS modules by project path; JSON files are sent raw. */
  | { kind: "modules"; modules: Record<string, string>; planned: PlannedRoute[] }
  | { kind: "theme"; theme: AppTheme; themes: AppTheme[] }
  | { kind: "data"; data: RuntimeSnapshot }
  | { kind: "reset"; route: string }
  /** `scale` is how big the frame is shown, so what Edit Mode draws can keep its size. `free`: a drag places things anywhere, not within the layout. */
  | { kind: "inspect"; enabled: boolean; scale: number; free: boolean }
  | { kind: "apply-edit"; edit: ElementEdit; step: string }
  | { kind: "undo"; step: string }
  | { kind: "redo"; step: string }
  /** A key pressed outside the frame while it's in Edit Mode. */
  | { kind: "key"; key: string; shift: boolean; mod: boolean }
  /** The pointer, in the frame's own pixels, while a drag is outside it; `up` when released. */
  | { kind: "pointer"; x: number; y: number; shift: boolean; alt: boolean; up: boolean }
  /** Clears the current selection but keeps Edit Mode on. */
  | { kind: "deselect" }
  /** Gives the selected element back to the layout. */
  | { kind: "unplace" }
  /** Lines up what's selected. */
  | { kind: "align"; how: Align }
  /** Changes what the selected element keeps its distance from. */
  | { kind: "pin"; axis: "x" | "y"; to: Pin }
  /** Selects the editable element around the current selection. */
  | { kind: "select-parent" }
  /** The person tapped a notification drawn by the host. */
  | { kind: "open-notification"; id: string }
  /** Runs the app as someone with this role, or none, from its start. Only an app without a backend can. */
  | { kind: "view-as"; role: string | null }
  /** The person allowed notifications from the host's own panel. */
  | { kind: "permissions-changed" }
  /** Switches the phone being drawn without reloading the bundle (the responsive gate checks every size in one page). Follow with a reset. */
  | { kind: "device"; platform: FrameConfig["platform"]; device: DeviceMetrics }
