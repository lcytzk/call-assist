import { createContext, type ReactNode, useContext, useEffect, useRef } from "react"
import { type AddPanelPositionOptions, DockviewDefaultTab, DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelHeaderProps, type IDockviewPanelProps, type SerializedDockview } from "dockview-react"
import "dockview-react/dist/styles/dockview.css"
import "@/dock.css"
import { DockedContext } from "@/hooks/use-docked"
import { ALWAYS_PANEL_IDS, PANEL_COMPONENT, PANEL_MIN_HEIGHT_PX, PANEL_MIN_WIDTH_PX, PANEL_TITLES, type PanelId } from "@/lib/dock-layout"

const SAVE_DELAY_MS = 250
const NARROW_SIDE_PX = 400

type Nodes = Partial<Record<PanelId, ReactNode>>

const DockNodes = createContext<Nodes | undefined>(undefined)

function PanelBody({ api }: IDockviewPanelProps) {
  const nodes = useContext(DockNodes)
  return (
    <DockedContext value>
      <div className="flex h-full min-h-0 flex-col gap-2 overflow-y-auto p-2">{nodes?.[api.id as PanelId]}</div>
    </DockedContext>
  )
}

function PanelTab(props: IDockviewPanelHeaderProps) {
  return <DockviewDefaultTab {...props} hideClose />
}

const COMPONENTS = { [PANEL_COMPONENT]: PanelBody }

function panelOptions(id: PanelId) {
  return { id, title: PANEL_TITLES[id], component: PANEL_COMPONENT, minimumWidth: PANEL_MIN_WIDTH_PX, minimumHeight: PANEL_MIN_HEIGHT_PX }
}

/** Today's arrangement: three columns on a wide screen, two with the context as tabs on a narrower one; without 建议回复 常用句 takes its place. */
function buildDefaultLayout(api: DockviewApi, wide: boolean, withReply: boolean) {
  api.clear()
  const add = (id: PanelId, position?: AddPanelPositionOptions) => api.addPanel({ ...panelOptions(id), ...(position && { position }) })
  const size = (id: PanelId, dimension: { width: number } | { height: number }) => api.getPanel(id)?.group.api.setSize(dimension)
  const { width, height } = api
  if (wide) {
    add("conversation")
    add("topic", { direction: "right" })
    if (withReply) {
      add("reply", { referencePanel: "conversation", direction: "right" })
      add("phrases", { referencePanel: "reply", direction: "below" })
    } else {
      add("phrases", { referencePanel: "conversation", direction: "right" })
    }
    add("opening", { referencePanel: "topic", direction: "below" })
    add("words", { referencePanel: "opening", direction: "below" })
    const unit = width / 3
    size("conversation", { width: unit * 1.1 })
    size(withReply ? "reply" : "phrases", { width: unit * 0.9 })
    size("topic", { width: unit })
    if (withReply) {
      size("reply", { height: height * 0.4 })
      size("phrases", { height: height * 0.6 })
    }
    size("topic", { height: height * 0.4 })
    size("opening", { height: height * 0.35 })
    size("words", { height: height * 0.25 })
    return
  }
  add("conversation")
  if (withReply) {
    add("reply", { referencePanel: "conversation", direction: "right" })
    add("topic", { referencePanel: "reply", direction: "below" })
  } else {
    add("topic", { referencePanel: "conversation", direction: "right" })
  }
  for (const id of ["phrases", "opening", "words"] as const) api.addPanel({ ...panelOptions(id), position: { referencePanel: "topic", direction: "within" }, inactive: true })
  size(withReply ? "reply" : "topic", { width: NARROW_SIDE_PX })
  if (withReply) {
    size("reply", { height: height * 0.5 })
    size("topic", { height: height * 0.5 })
  }
  api.getPanel("topic")?.api.setActive()
}

/** 建议回复 comes back at its default place: above 常用句 on a wide screen, above the context tabs on a narrow one. */
function syncReplyPanel(api: DockviewApi, withReply: boolean, wide: boolean) {
  const present = api.getPanel("reply")
  if (withReply && !present) api.addPanel({ ...panelOptions("reply"), position: { referencePanel: wide ? "phrases" : "topic", direction: "above" } })
  else if (!withReply && present) api.removePanel(present)
}

function restoreLayout(api: DockviewApi, saved: SerializedDockview): boolean {
  try {
    api.fromJSON(saved)
    return ALWAYS_PANEL_IDS.every((id) => api.getPanel(id))
  } catch {
    return false
  }
}

interface Props {
  /** 建议回复 has a panel only while its node is given. */
  nodes: Nodes
  wide: boolean
  saved: SerializedDockview | undefined
  /** `undefined` means the user went back to the default arrangement. */
  onChange: (layout: SerializedDockview | undefined) => void
  /** Each increase puts the default arrangement back. */
  resetCount: number
}

/** Panels the user can drag next to, above or into one another; only an arrangement the user made is saved, so the default keeps following the screen size. */
export function DockArea({ nodes, wide, saved, onChange, resetCount }: Props) {
  const apiRef = useRef<DockviewApi>(undefined)
  const arranged = useRef(saved !== undefined)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const withReply = nodes.reply !== undefined
  const latest = useRef({ wide, onChange, withReply })
  const handledReset = useRef(resetCount)

  useEffect(() => {
    latest.current = { wide, onChange, withReply }
  })

  useEffect(() => {
    if (apiRef.current) syncReplyPanel(apiRef.current, withReply, latest.current.wide)
  }, [withReply])

  useEffect(
    () => () => clearTimeout(saveTimer.current),
    [],
  )

  useEffect(() => {
    const api = apiRef.current
    if (!api || handledReset.current === resetCount) return
    handledReset.current = resetCount
    clearTimeout(saveTimer.current)
    arranged.current = false
    buildDefaultLayout(api, latest.current.wide, latest.current.withReply)
    latest.current.onChange(undefined)
  }, [resetCount])

  const onReady = ({ api }: DockviewReadyEvent) => {
    apiRef.current = api
    if (saved && restoreLayout(api, saved)) syncReplyPanel(api, withReply, wide)
    else {
      arranged.current = false
      buildDefaultLayout(api, wide, withReply)
    }
    api.onDidLayoutChange(() => {
      if (!arranged.current) return
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => latest.current.onChange(api.toJSON()), SAVE_DELAY_MS)
    })
  }

  return (
    <div className="-m-1 h-[calc(100%+0.5rem)] min-h-0" onPointerDownCapture={() => (arranged.current = true)}>
      <DockNodes value={nodes}>
        <DockviewReact
          className="dockview-theme-light-spaced call-dock"
          components={COMPONENTS}
          defaultTabComponent={PanelTab}
          disableFloatingGroups
          onReady={onReady}
        />
      </DockNodes>
    </div>
  )
}
