"use client"

import * as React from "react"
import { LayoutGrid, MessageSquare, Smartphone } from "lucide-react"
import { cn } from "cn"

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable"
import { CanvasPanel, type InlineEditing } from "./canvas-panel"
import { ChatPanel } from "./chat-panel"
import type { BackendConfig } from "@app/shared/app-runtime/app-doc"
import { homeScreenId } from "@app/shared/manifest/compile"
import { canViewAs } from "@app/shared/manifest/roles"
import { AppRuntimeProvider, type FrameHandle, type SelectedGroup } from "./app-runtime"
import { appFileTree } from "./app-files"
import { SCREEN_GAP, SCREEN_WIDTH } from "./dummy-data"
import { PreviewPanel, type PreviewTab } from "./preview-panel"
import { sendsPush, type IntegrationsFocus } from "./project-integrations"
import { PushSetupNote } from "./push-setup"
import { StageLayers } from "./stage-layers"
import type { ChatMessage, ScreenNode, WorkspaceProject } from "./types"
import { useAgent } from "./use-agent"
import { useCanvasEdits } from "./use-canvas-edits"
import { useProjectStatusStream } from "@/hooks/use-project-status-stream"
import { StageTabs, type StageTab } from "./stage-tabs"
import { WorkspaceHeader } from "./workspace-header"
import type { ElementRef, HostMessage, SelectedElement } from "@app/shared/preview/protocol"

type Pane = "chat" | "canvas" | "preview"

function useIsDesktop() {
  const [desktop, setDesktop] = React.useState(true)
  React.useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)")
    const update = () => setDesktop(mql.matches)
    update()
    mql.addEventListener("change", update)
    return () => mql.removeEventListener("change", update)
  }, [])
  return desktop
}

/** The chat's push prompt stays dismissed per project, in this browser. */
function usePushNoteDismissal(projectId: string) {
  const key = `tendril:push-note-dismissed:${projectId}`
  // Starts dismissed so the prompt doesn't flash before storage is read.
  const [dismissed, setDismissed] = React.useState(true)
  React.useEffect(() => setDismissed(localStorage.getItem(key) === "1"), [key])
  return {
    dismissed,
    dismiss: () => {
      localStorage.setItem(key, "1")
      setDismissed(true)
    },
  }
}

/** The account Integrations page links here with `?integrations=push`: open the panel there, once, and tidy the address. */
function useOpenFromQuery(open: (focus: IntegrationsFocus) => void) {
  React.useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get("integrations") !== "push") return
    open("push")
    url.searchParams.delete("integrations")
    window.history.replaceState(null, "", url.toString())
  }, [open])
}

export function WorkspaceShell({
  project,
  initialMessages,
}: {
  project: WorkspaceProject
  initialMessages: ChatMessage[]
}) {
  const isDesktop = useIsDesktop()
  const agent = useAgent({
    projectId: project.id,
    initialPhase: project.phase,
    initialMessages,
    initialScreens: project.screens,
    initialName: project.name,
    initialDesignDoc: project.designDoc,
    initialThemes: project.themes,
    initialData: project.dataModel,
    initialFiles: project.files ?? {},
    initialBackend: project.backendInfo,
    initialProviders: project.backendProviders,
  })
  useProjectStatusStream(project.id)

  // The stage is the right column on desktop: the phone preview, the screen canvas, the code or the changes.
  const [stageTab, setStageTab] = React.useState<StageTab>("preview")
  const [pane, setPane] = React.useState<Pane>(project.phase === "draft" || project.phase === "planning" ? "chat" : "canvas")
  // On desktop canvas and preview are both always on screen; on mobile only the active pane is.
  const appActive = isDesktop || pane !== "chat"
  const [positions, setPositions] = React.useState<Record<string, { x: number; y: number }>>({})
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [previewPick, setPreviewPick] = React.useState<string | null>(null)
  const [editTargetId, setEditTargetId] = React.useState<string | null>(null)
  const [integrations, setIntegrations] = React.useState<IntegrationsFocus | null>(null)
  const pushNote = usePushNoteDismissal(project.id)
  useOpenFromQuery(setIntegrations)
  const chatInputRef = React.useRef<HTMLTextAreaElement>(null)
  // The app runs on its connected provider once the backend is ready (live, without a reload); otherwise on-device storage.
  const ready = agent.backend?.status === "ready" && agent.backend.projectId ? agent.backend : null
  const readyProvider = ready?.provider ?? null
  const readyRef = ready?.projectId ?? null
  const readyDirect = !!ready?.direct
  const backendConfig = React.useMemo<BackendConfig>(
    () => (readyProvider && readyRef ? { provider: readyProvider, projectRef: readyRef, ...(readyDirect ? { direct: true as const } : {}) } : { provider: "local" }),
    [readyProvider, readyRef, readyDirect]
  )
  const files = React.useMemo(
    () => appFileTree({ files: agent.files, screens: agent.screens, backend: backendConfig }),
    [agent.files, agent.screens, backendConfig]
  )
  // What the preview runs: every project file plus each finished screen
  // (a screen still streaming in isn't complete code yet).
  const readyCode = agent.screens.map((s) => (s.state === "ready" && s.code && s.path ? `${s.path}:${s.code.length}:${s.code.slice(-64)}` : "")).join("|")
  const projectFiles = React.useMemo(() => {
    const out: Record<string, string> = { ...agent.files }
    for (const s of agent.screens) if (s.state === "ready" && s.code && s.path) out[s.path] = s.code
    return out
  }, [agent.files, readyCode]) // eslint-disable-line react-hooks/exhaustive-deps
  const plannedKey = agent.screens.map((s) => `${s.id}:${s.state}`).join(",")
  const planned = React.useMemo(
    () => agent.screens.map((s) => ({ pathname: `/${s.id}`, name: s.name, state: s.state })),
    [plannedKey] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const themeList = React.useMemo(() => agent.themes?.themes ?? [], [agent.themes])
  const activeTheme = agent.themes?.themes.find((t) => t.id === agent.themes?.activeId) ?? agent.themes?.themes[0] ?? null

  // Screens come from the agent; where they sit on the canvas is local.
  const nodes: ScreenNode[] = React.useMemo(
    () => agent.screens.map((s, i) => ({ ...s, ...(positions[s.id] ?? { x: i * (SCREEN_WIDTH + SCREEN_GAP), y: 0 }) })),
    [agent.screens, positions]
  )
  const setNodes = React.useCallback(
    (updater: (prev: ScreenNode[]) => ScreenNode[]) => {
      const next = updater(nodes)
      setPositions((p) => {
        const out = { ...p }
        for (const n of next) out[n.id] = { x: n.x, y: n.y }
        return out
      })
    },
    [nodes]
  )

  // While building, the preview follows the screen being designed.
  const followId = agent.phase === "generating" ? agent.activeScreenId : null
  const pick = followId ?? previewPick
  // With nothing picked, the preview launches the app the way a phone does (app/index.tsx: sign-in for someone signed
  // out). The first screen in the list may be sign-in, which would look like being signed out on every reload.
  const home = homeScreenId(agent.files["app/index.tsx"])
  const picked = nodes.some((s) => s.id === pick)
  const homeId = nodes.find((s) => s.id === home && s.state === "ready")?.id
  const previewId = picked ? pick : (homeId ?? nodes.find((s) => s.state === "ready")?.id ?? nodes[0]?.id ?? null)
  const editTarget = nodes.find((s) => s.id === editTargetId) ?? null

  const select = React.useCallback((id: string | null) => {
    setSelectedId(id)
    if (id) setPreviewPick(id)
  }, [])

  const editScreen = (screen: ScreenNode) => {
    setEditTargetId(screen.id)
    if (!isDesktop) setPane("chat")
    requestAnimationFrame(() => chatInputRef.current?.focus())
  }

  // ---- Inline editing (Edit Mode on a canvas screen)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [element, setElement] = React.useState<SelectedElement | null>(null)
  const [elementKey, setElementKey] = React.useState(0)
  /** Several elements selected at once, in place of one. */
  const [group, setGroup] = React.useState<SelectedGroup | null>(null)
  const frameRef = React.useRef<FrameHandle>(null)
  const sendToFrame = React.useCallback((msg: HostMessage) => frameRef.current?.send(msg), [])
  const [advanced, setAdvanced] = React.useState(false)
  /** A message that waits in the chat box because the edits before it couldn't be saved. */
  const [unsent, setUnsent] = React.useState<{ text: string } | null>(null)
  const [saveProblem, setSaveProblem] = React.useState<string | null>(null)
  const [codeJump, setCodeJump] = React.useState<{ path: string; line: number; nonce: number } | null>(null)
  const editingScreen = nodes.find((s) => s.id === editingId) ?? null

  const deselect = React.useCallback(() => {
    setElement(null)
    setGroup(null)
    sendToFrame({ kind: "deselect" })
  }, [sendToFrame])

  // Element changes show in the screen right away but only reach the server
  // when Edit Mode is closed with Done: one merged edit per element, all sent
  // in one canvas-edit request.
  const canvasEdits = useCanvasEdits(sendToFrame)
  const { pending: pendingEdits, clear: clearEdits, hasEdits } = canvasEdits
  const [savingId, setSavingId] = React.useState<string | null>(null)

  const applyElementEdits = agent.applyElementEdits
  /**
   * Saves the open edits, with Edit Mode closed meanwhile so none are added.
   * Gives the new ids of the elements that moved, or null when nothing was
   * saved: then the screen is back in Edit Mode as it was, to fix and retry.
   */
  const saveEdits = React.useCallback(
    async (screenId: string | null): Promise<Record<string, string> | null> => {
      setSaveProblem(null)
      const edits = pendingEdits()
      if (!edits.length) {
        clearEdits()
        return {}
      }
      setEditingId(null)
      setSavingId(screenId)
      const r = await applyElementEdits(edits)
      setSavingId(null)
      if (!r.saved && !r.resynced) {
        setSaveProblem(`Not saved yet, your changes are still here. ${r.error}`)
        setEditingId(screenId)
        return null
      }
      clearEdits()
      // A resync (e.g. an already-built project picking up a kit fix) reloads
      // the screen without the edits, so what failed has to be made again.
      if (r.error) setSaveProblem(`Some changes weren't saved. ${r.resynced ? "The preview updated behind the scenes, so make that change again." : r.error}`)
      return r.moved ?? {}
    },
    [applyElementEdits, clearEdits, pendingEdits]
  )

  // Unsaved edits live only in this tab until Done.
  React.useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (hasEdits()) e.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [hasEdits])

  const toggleEdit = React.useCallback(
    async (screen: ScreenNode) => {
      setElement(null)
      setGroup(null)
      // Done on this screen, or Edit on another: either way the open edits are finished.
      if (!(await saveEdits(editingId))) return
      setEditingId(editingId === screen.id ? null : screen.id)
      select(screen.id)
    },
    [editingId, saveEdits, select]
  )
  const selectElement = React.useCallback((_screenId: string, el: SelectedElement) => {
    setElement(el)
    setGroup(null)
    setElementKey((k) => k + 1)
  }, [])
  const selectGroup = React.useCallback((g: SelectedGroup) => {
    setElement(null)
    setGroup(g)
  }, [])
  const moveElement = React.useCallback(
    (eid: string, rect: SelectedElement["rect"]) => setElement((el) => (el && el.eid === eid ? { ...el, rect } : el)),
    []
  )
  // A screen that stops being ready (e.g. rebuilt) can't be edited in place,
  // and its unsaved edits point at code that's being replaced.
  React.useEffect(() => {
    if (editingId && editingScreen?.state !== "ready") {
      clearEdits()
      setEditingId(null)
      setElement(null)
      setGroup(null)
    }
  }, [editingId, editingScreen?.state, clearEdits])
  React.useEffect(() => {
    if (!saveProblem) return
    const t = setTimeout(() => setSaveProblem(null), 12_000)
    return () => clearTimeout(t)
  }, [saveProblem])

  // The selected element rides along with the next chat message, so "make this button blue" is unambiguous.
  const attached = React.useMemo<ElementRef | null>(
    () =>
      element && editingScreen
        ? { eid: element.eid, tag: element.tag, text: element.text, screenId: editingScreen.id, screenName: editingScreen.name }
        : null,
    [element, editingScreen]
  )

  const viewElementInCode = () => {
    const m = element && /^(.*):(\d+):[^:]+$/.exec(element.eid)
    if (!m) return
    setCodeJump({ path: m[1], line: Number(m[2]), nonce: Date.now() })
    setStageTab("code")
    if (!isDesktop) setPane("preview")
  }

  // The AI edits the saved code, so unsaved canvas edits are saved first.
  const askAboutElement = async (instruction: string) => {
    if (!attached || !instruction) return
    deselect()
    const moved = await saveEdits(editingId)
    if (!moved) return setUnsent({ text: instruction })
    setEditingId(editingId)
    agent.sendMessage(instruction, attached.screenId, { ...attached, eid: moved[attached.eid] ?? attached.eid })
  }

  const inline: InlineEditing = {
    screenId: editingId,
    element,
    elementKey,
    group,
    onSelectMany: selectGroup,
    frameRef,
    advanced,
    onAdvancedChange: setAdvanced,
    onToggle: (screen) => void toggleEdit(screen),
    onSelectElement: selectElement,
    onDeselect: deselect,
    onSelectParent: () => sendToFrame({ kind: "select-parent" }),
    onUnplace: () => sendToFrame({ kind: "unplace" }),
    onAlign: (how) => sendToFrame({ kind: "align", how }),
    onPin: (axis, to) => sendToFrame({ kind: "pin", axis, to }),
    onKey: (key, mod = false) => sendToFrame({ kind: "key", key, shift: false, mod }),
    onRect: moveElement,
    onChange: canvasEdits.change,
    onScreenEdits: canvasEdits.add,
    history: canvasEdits,
    savingId,
    onViewCode: viewElementInCode,
    onAskAI: (instruction) => void askAboutElement(instruction),
    aiDisabled: agent.busy,
  }

  const send = async (text: string) => {
    const screenId = attached?.screenId ?? editTarget?.id
    const element = attached ?? undefined
    if (attached) deselect()
    const moved = await saveEdits(editingId)
    if (!moved) return setUnsent({ text })
    setEditingId(editingId)
    setEditTargetId(null)
    agent.sendMessage(text, screenId, element && { ...element, eid: moved[element.eid] ?? element.eid })
  }

  // On small screens, jump to the canvas when the build starts.
  const prevPhase = React.useRef(agent.phase)
  React.useEffect(() => {
    if (!isDesktop && prevPhase.current !== "generating" && agent.phase === "generating") setPane("canvas")
    prevPhase.current = agent.phase
  }, [agent.phase, isDesktop])

  const chat = (
    <ChatPanel
      messages={agent.messages}
      streaming={agent.streaming}
      status={agent.status}
      statusSince={agent.statusSince}
      planProgress={agent.planProgress}
      phase={agent.phase}
      busy={agent.busy}
      error={agent.error}
      credits={agent.credits}
      onSend={(text) => void send(text)}
      onApprove={agent.approve}
      onRetry={agent.retry}
      onDismissError={agent.dismissError}
      editTarget={editTarget}
      onClearEditTarget={() => setEditTargetId(null)}
      attachedElement={attached}
      onClearAttachedElement={deselect}
      inputRef={chatInputRef}
      unsent={unsent}
      onUndo={agent.undoChange}
      undoing={agent.undoing}
      notice={
        !pushNote.dismissed && (
          <PushSetupNote projectId={project.id} enabled={sendsPush(agent.dataModel)} onSetUp={() => setIntegrations("push")} onDismiss={pushNote.dismiss} />
        )
      }
    />
  )
  const canvas = (
    <CanvasPanel
      screens={nodes}
      onScreensChange={setNodes}
      selectedId={selectedId}
      onSelect={select}
      onEdit={editScreen}
      busy={agent.busy}
      themes={agent.themes}
      onThemeChange={agent.setActiveTheme}
      buildingThemes={agent.phase === "generating"}
      appName={agent.name}
      inline={inline}
      notice={agent.repairing ? `Fixing a crash in ${agent.screens.find((x) => x.path === agent.repairing)?.name ?? agent.repairing.split("/").pop()}…` : null}
      problem={saveProblem}
    />
  )
  // On desktop each of preview / code / changes is its own stage layer; on small screens one panel switches between them.
  const previewPanel = (tab: PreviewTab, showTabs: boolean) => (
    <PreviewPanel
      projectId={project.id}
      appName={agent.name}
      screens={nodes}
      activeId={previewId}
      launch={!picked && !!homeId}
      onActiveChange={(id) => {
        setPreviewPick(id)
        setSelectedId(id)
      }}
      files={files}
      jumpTo={codeJump}
      tab={tab}
      onTabChange={setStageTab}
      showTabs={showTabs}
      onFixDeviceError={agent.fixDeviceError}
      viewableRoles={canViewAs(agent.files) ? agent.dataModel?.roles : undefined}
    />
  )
  // The canvas is its own pane on small screens, so the preview never shows it.
  const preview = previewPanel(stageTab === "canvas" ? "preview" : stageTab, true)

  const panes: { id: Pane; label: string; icon: typeof MessageSquare }[] = [
    { id: "chat", label: "Chat", icon: MessageSquare },
    { id: "canvas", label: "Canvas", icon: LayoutGrid },
    { id: "preview", label: "Preview", icon: Smartphone },
  ]

  return (
    <AppRuntimeProvider
      appId={project.id}
      theme={activeTheme}
      themes={themeList}
      dataModel={agent.dataModel}
      backendConfig={backendConfig}
      files={projectFiles}
      planned={planned}
      active={appActive}
      onThemeChange={agent.setActiveTheme}
      onRuntimeError={agent.reportCrash}
    >
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <WorkspaceHeader
        projectId={project.id}
        name={agent.name}
        status={agent.phase}
        onRename={agent.rename}
        backend={agent.backend}
        providers={agent.providers}
        agentBusy={agent.busy}
        onSetupBackend={agent.setupBackend}
        onBackendDisconnected={agent.applyDisconnect}
        onRefreshBackend={agent.refreshBackend}
        initialIsPublic={project.isPublic}
        initialPublicSlug={project.publicSlug}
        initialDesignDoc={agent.designDoc}
        built={agent.screens.some((s) => s.state === "ready")}
        dataModel={agent.dataModel}
        integrations={integrations}
        onIntegrationsChange={setIntegrations}
      />

      {isDesktop ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="chat" defaultSize="30%" minSize={340} maxSize="45%">
            {chat}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel id="stage" minSize="40%">
            <div className="flex h-full flex-col">
              <StageTabs projectId={project.id} tab={stageTab} onTabChange={setStageTab} />
              <div className="min-h-0 flex-1">
                <StageLayers
                  active={stageTab}
                  layers={[
                    { id: "preview", node: previewPanel("preview", false) },
                    { id: "canvas", node: canvas },
                    { id: "code", node: previewPanel("code", false) },
                    { id: "changes", node: previewPanel("changes", false) },
                  ]}
                />
              </div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <>
          <main className="min-h-0 flex-1">{pane === "chat" ? chat : pane === "canvas" ? canvas : preview}</main>
          <nav className="shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]" aria-label="Workspace panels">
            <div role="tablist" className="grid grid-cols-3">
              {panes.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={pane === p.id}
                  onClick={() => setPane(p.id)}
                  className={cn(
                    "relative flex h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors active:bg-muted",
                    pane === p.id ? "text-primary" : "text-muted-foreground"
                  )}
                >
                  {pane === p.id && <span aria-hidden className="absolute inset-x-6 top-0 h-0.5 rounded-b bg-primary" />}
                  <span className="relative">
                    <p.icon className="size-5" />
                    {p.id === "chat" && pane !== "chat" && agent.phase === "awaiting_approval" && (
                      <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-amber-500 ring-2 ring-background" aria-label="Waiting for you" />
                    )}
                  </span>
                  {p.label}
                </button>
              ))}
            </div>
          </nav>
        </>
      )}
    </div>
    </AppRuntimeProvider>
  )
}
