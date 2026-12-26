// The app's <Stack> (a native stack on the phone) drawn by expo-router's JS stack: on the web the native stack has
// no transitions, while the JS stack slides and presents like the phone being shown.

import * as React from "react"
import { Stack as JSStack, TransitionPresets } from "expo-router/js-stack"

import { config } from "../bridge"
import { INSETS, InsetsContext } from "../shims/ui"

type Options = Record<string, unknown>
type OptionsProp = Options | ((args: never) => Options) | undefined

const SHEETS = new Set(["modal", "formSheet", "pageSheet"])
const TRANSPARENT = new Set(["transparentModal", "containedTransparentModal"])

function transition(presentation: string, animation: unknown) {
  if (animation === "none") return null
  if (animation === "fade" || TRANSPARENT.has(presentation)) return TransitionPresets.ModalFadeTransition
  // On Android only a form sheet differs from a push: modal, page sheet and full-screen modal all open as a screen.
  if (config.platform === "android") return presentation === "formSheet" ? TransitionPresets.BottomSheetAndroid : TransitionPresets.FadeFromRightAndroid
  if (SHEETS.has(presentation)) return TransitionPresets.ModalPresentationIOS
  if (presentation === "fullScreenModal" || animation === "slide_from_bottom") return TransitionPresets.ModalSlideFromBottomIOS
  return TransitionPresets.SlideFromRightIOS
}

/** Native-stack options as JS-stack options. Only what was given is translated, so a screen's own options still override the layout's. */
function translate(o: Options, isDefault: boolean): Options {
  const { contentStyle, presentation, animation, ...rest } = o
  // "float" also keeps each card scrolling inside the phone: in "screen" mode a stack that fills the window lets the page scroll instead.
  const out: Options = { ...(isDefault ? { headerMode: "float" } : {}), ...rest, gestureEnabled: false }
  if (contentStyle !== undefined) out.cardStyle = contentStyle
  if (isDefault || presentation !== undefined || animation !== undefined) {
    const p = String(presentation ?? "card")
    const sheet = config.platform === "android" ? p === "formSheet" : SHEETS.has(p)
    const preset = transition(p, animation)
    Object.assign(out, preset ?? {}, { presentation: TRANSPARENT.has(p) ? "transparentModal" : sheet ? "modal" : "card", animation: preset ? "default" : "none" })
  }
  return out
}

function translated(options: OptionsProp, isDefault: boolean): OptionsProp {
  if (typeof options === "function") return (args: never) => translate(options(args) ?? {}, isDefault)
  return options || isDefault ? translate(options ?? {}, isDefault) : options
}

type ScreenProps = { name?: string; options?: OptionsProp; [k: string]: unknown }

/** Inside a screen it sets that screen's options; as a layout's child, PreviewStack swaps it for expo-router's Screen. */
function StackScreen({ options, ...props }: ScreenProps) {
  const json = JSON.stringify(typeof options === "function" ? null : options, (_k, v) => (typeof v === "function" ? String(v).length : v))
  const value = React.useMemo(() => translated(options, false), [json]) // eslint-disable-line react-hooks/exhaustive-deps
  return <JSStack.Screen {...props} options={value as never} />
}

function asLayoutChildren(children: React.ReactNode): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (!React.isValidElement(child)) return child
    const props = child.props as ScreenProps & { children?: React.ReactNode }
    if (child.type === StackScreen) return <JSStack.Screen {...props} options={translated(props.options, false) as never} />
    if (child.type === JSStack.Protected) return React.cloneElement(child, undefined, asLayoutChildren(props.children))
    return child
  })
}

type LayoutArgs = { children: React.ReactNode; options: Options; route: { key: string }; navigation: { getState(): { routes: { key: string }[] } } }

// A sheet over another screen sits below the status bar, so its content has no top inset. Opened on its own it is
// the whole screen.
function screenLayout({ children, options, route, navigation }: LayoutArgs) {
  const sheet = options.presentation === "modal" && navigation.getState().routes[0]?.key !== route.key
  return sheet ? <InsetsContext.Provider value={{ ...INSETS, top: 0 }}>{children}</InsetsContext.Provider> : children
}

function Stack({ screenOptions, children, ...props }: { screenOptions?: OptionsProp; children?: React.ReactNode; [k: string]: unknown }) {
  return (
    <JSStack {...props} screenOptions={translated(screenOptions, true) as never} screenLayout={screenLayout as never}>
      {asLayoutChildren(children)}
    </JSStack>
  )
}

export const PreviewStack = Object.assign(Stack, { Screen: StackScreen, Protected: JSStack.Protected })
