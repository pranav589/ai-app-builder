// What the router draws around the app's own route files: each one loads inside an error boundary, a screen's
// content carries the marker the render checks read (pv-screen-body), and a route with no file yet gets a
// "not built yet" screen instead of a crash.

import * as React from "react"
import * as RN from "react-native-web"
import { router, useNavigation, usePathname } from "expo-router"

import { config, moduleStore, post } from "../bridge"
import { PreviewModuleError, requireModule } from "../modules"
import { useTheme } from "../shims/theme"
import { INSETS, icons } from "../shims/ui"

const Icon = icons.Ionicons

export const useModulesVersion = () => React.useSyncExternalStore(moduleStore.subscribe, () => moduleStore.get().version)

const pretty = (s: string) =>
  s
    .replace(/^\/|\(.*?\)\/?/g, "")
    .replace(/[-_/]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim() || "Home"

function loadDefault(file: string): React.ComponentType<object> {
  const mod = requireModule("./" + file, "") as { default?: React.ComponentType<object> }
  if (typeof mod?.default !== "function" && typeof mod?.default !== "object")
    throw new PreviewModuleError(`${file} must export a component as its default export.`, file)
  return mod.default
}

/** The file's current default export: after an edit it is a new component, so what it drew mounts again. */
function Loaded({ file, props }: { file: string; props: object }) {
  const Component = loadDefault(file)
  return <Component {...props} />
}

function Notice({ icon, title, body, action }: { icon: string; title: string; body: string; action?: { label: string; onPress: () => void } }) {
  const t = useTheme()
  return (
    <RN.View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 36, paddingBottom: 60, backgroundColor: t.colors.background }}>
      <RN.View style={{ width: 64, height: 64, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: t.colors.primarySoft, marginBottom: 20 }}>
        <Icon name={icon} size={28} color={t.colors.primary} />
      </RN.View>
      <RN.Text style={{ fontSize: 22, fontWeight: "600", color: t.colors.text, textAlign: "center", letterSpacing: -0.3 }}>{title}</RN.Text>
      <RN.Text style={{ marginTop: 8, fontSize: 15, lineHeight: 22, color: t.colors.textMuted, textAlign: "center" }}>{body}</RN.Text>
      {action && (
        <RN.Pressable
          onPress={action.onPress}
          style={({ pressed }: { pressed: boolean }) => ({ marginTop: 28, height: 48, paddingHorizontal: 28, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: t.colors.primary, opacity: pressed ? 0.75 : 1 })}
        >
          <RN.Text style={{ color: t.colors.onPrimary, fontSize: 16, fontWeight: "600" }}>{action.label}</RN.Text>
        </RN.Pressable>
      )}
    </RN.View>
  )
}

/** The app's +not-found route when it has none: a screen still being built, or one the app doesn't have. */
export function NotFound() {
  const pathname = usePathname()
  const planned = moduleStore.get().planned.find((p) => p.pathname === pathname)
  // Not router.canGoBack(): it throws when this is the first screen drawn, as it is while an app is being built.
  const canBack = useNavigation().canGoBack()
  const action = { label: canBack ? "Go back" : "Back to start", onPress: () => (canBack ? router.back() : router.replace(config.route as never)) }
  const notice =
    planned && planned.state !== "ready" && planned.state !== "error" ? (
      <Notice icon="hourglass-outline" title={planned.state === "generating" ? `Building ${planned.name}` : `${planned.name} is up next`} body="This screen is still being built. It opens here as soon as it's ready." action={action} />
    ) : planned?.state === "error" ? (
      <Notice icon="alert-circle-outline" title={`${planned.name} didn't build`} body="Ask the agent in chat to retry it." action={action} />
    ) : (
      <Notice icon="construct-outline" title="This screen isn't built yet" body={`"${pretty(pathname)}" isn't part of this app yet. Ask the agent in chat to add it, and it will open from here.`} action={action} />
    )
  return (
    <RN.View style={{ flex: 1 }} testID="pv-screen-body">
      {notice}
    </RN.View>
  )
}

/** The project file a crash came from: from the stack, else the route being shown. */
function crashFile(error: Error, fallback?: string) {
  if (error instanceof PreviewModuleError && error.file) return error.file
  const m = /project:\/\/\/([^\s:)]+\.(?:tsx|ts|jsx|js))/.exec(error.stack ?? "")
  return m?.[1] ?? fallback
}

export class ErrorBoundary extends React.Component<{ children?: React.ReactNode; resetKey?: unknown; file?: string }, { error: Error | null; key?: unknown }> {
  state: { error: Error | null; key?: unknown } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  static getDerivedStateFromProps(props: { resetKey?: unknown }, state: { error: Error | null; key?: unknown }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }
  componentDidCatch(error: Error) {
    post({ kind: "error", message: error.message, file: crashFile(error, this.props.file) })
  }
  render() {
    if (!this.state.error) return this.props.children
    return <ErrorScreen error={this.state.error} onRetry={() => this.setState({ error: null })} />
  }
}

function ErrorScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const t = useTheme()
  return (
    <RN.View style={{ flex: 1, paddingTop: INSETS.top + 24, paddingHorizontal: 24, backgroundColor: t.colors.background }}>
      <RN.View style={{ padding: 18, borderRadius: 16, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
        <RN.View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="bug-outline" size={20} color={t.colors.danger} />
          <RN.Text style={{ fontSize: 17, fontWeight: "600", color: t.colors.text }}>This screen hit an error</RN.Text>
        </RN.View>
        <RN.Text style={{ marginTop: 10, fontSize: 13, lineHeight: 19, color: t.colors.textMuted, fontFamily: "ui-monospace, Menlo, monospace" }} testID="pv-error-message">
          {error.message}
        </RN.Text>
        <RN.Pressable onPress={onRetry} style={{ marginTop: 14, alignSelf: "flex-start" }}>
          <RN.Text style={{ color: t.colors.primary, fontSize: 15, fontWeight: "600" }}>Try again</RN.Text>
        </RN.Pressable>
      </RN.View>
    </RN.View>
  )
}

/** A route file as expo-router sees it: a component that stays the same across edits, so the route tree does too. */
export function liveRoute(file: string, kind: "layout" | "screen"): React.ComponentType<object> {
  function LiveRoute(props: object) {
    const version = useModulesVersion()
    const content = (
      <ErrorBoundary resetKey={version} file={file}>
        <Loaded file={file} props={props} />
      </ErrorBoundary>
    )
    // Only a screen's own content: the render checks read it without a header or a tab bar around it.
    return kind === "screen" ? (
      <RN.View style={{ flex: 1 }} testID="pv-screen-body">
        {content}
      </RN.View>
    ) : (
      content
    )
  }
  LiveRoute.displayName = `Route(${file})`
  return LiveRoute
}
