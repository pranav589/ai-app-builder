// @maplibre/maplibre-react-native for the preview: MapLibre's browser build behind the few parts of it the platform's map
// module uses (map/index.tsx), so the preview shows the same streets, pins and route as an Android phone. Until the map is
// there (or for good, without WebGL or in the headless checks) a label takes its place, with the pins' buttons still in
// the page, so a check can press them.

import * as React from "react"
import { createPortal } from "react-dom"
import * as RN from "react-native-web"
import type * as MapLibre from "maplibre-gl"
import { WAITING_PIN_TEST_ID } from "@app/shared/preview/protocol"

type LngLat = [number, number]
type Bounds = [number, number, number, number]
type Padding = { top: number; bottom: number; left: number; right: number }
type View = { center: LngLat; zoom: number } | { bounds: Bounds; padding?: Padding }

declare global {
  interface Window {
    __MAPLIBRE__?: typeof MapLibre
  }
}

// Empty in the headless checks, which run the script inline: they never load a map.
const runtimeUrl = (document.currentScript as HTMLScriptElement | null)?.src

let loading: Promise<typeof MapLibre> | undefined
const loadMapLibre = () =>
  (loading ??= new Promise((resolve, reject) => {
    if (!runtimeUrl) return
    const script = document.createElement("script")
    script.src = new URL("maps.js", runtimeUrl).href
    script.onload = () => (window.__MAPLIBRE__ ? resolve(window.__MAPLIBRE__) : reject(new Error("The map didn't start.")))
    script.onerror = () => reject(new Error("The map couldn't be loaded."))
    document.head.appendChild(script)
  }))

/** `styled` counts the looks the map has loaded: each new one starts without the app's sources. */
const MapContext = React.createContext<{ map: MapLibre.Map | null; styled: number }>({ map: null, styled: 0 })

type MapProps = {
  style?: React.ComponentProps<typeof RN.View>["style"]
  mapStyle: string
  dragPan?: boolean
  onPress?: (e: { nativeEvent: { lngLat: LngLat } }) => void
  children?: React.ReactNode
}

function Map({ style, mapStyle, dragPan = true, onPress, children }: MapProps) {
  const box = React.useRef<HTMLDivElement>(null)
  const [map, setMap] = React.useState<MapLibre.Map | null>(null)
  const [styled, setStyled] = React.useState(0)
  const latest = React.useRef({ mapStyle, onPress })
  React.useEffect(() => void (latest.current = { mapStyle, onPress }))

  React.useEffect(() => {
    let made: MapLibre.Map | undefined
    let gone = false
    loadMapLibre()
      .then(({ Map: Canvas }) => {
        if (gone || !box.current) return
        made = new Canvas({ container: box.current, style: latest.current.mapStyle, interactive: dragPan, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true } })
        made.on("style.load", () => setStyled((n) => n + 1))
        // The credits start opened out, over much of a small map; on a phone they are behind the same button.
        made.once("load", () => box.current?.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"))
        // A tap on a pin reaches the map under it too.
        made.on("click", (e) => e.originalEvent.target === made?.getCanvas() && latest.current.onPress?.({ nativeEvent: { lngLat: [e.lngLat.lng, e.lngLat.lat] } }))
        setMap(made)
      })
      .catch((e: unknown) => console.warn(e))
    return () => {
      gone = true
      setMap(null)
      made?.remove()
    }
  }, [dragPan])

  const shown = React.useRef(mapStyle)
  React.useEffect(() => {
    if (!map || shown.current === mapStyle) return
    shown.current = mapStyle
    map.setStyle(mapStyle, { diff: false })
  }, [map, mapStyle])

  return (
    <RN.View style={[{ overflow: "hidden", minHeight: 120, backgroundColor: "#e8e6e1" }, style]}>
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
      {map ? null : <RN.Text style={{ margin: "auto", color: "#5f5e5b", fontSize: 13 }}>Map</RN.Text>}
      <MapContext.Provider value={{ map, styled }}>{children}</MapContext.Provider>
    </RN.View>
  )
}

function show(map: MapLibre.Map, view: View, duration: number) {
  if ("center" in view) map.easeTo({ center: view.center, zoom: view.zoom, duration })
  else map.fitBounds(view.bounds, { padding: view.padding, duration })
}

function Camera({ initialViewState, ref }: { initialViewState: View; ref?: React.Ref<unknown> }) {
  const { map } = React.useContext(MapContext)
  const wanted = React.useRef(initialViewState)
  // Before the map is there, the newest place asked for is the one it opens on.
  const go = (view: View, duration = 0) => {
    wanted.current = view
    if (map) show(map, view, duration)
  }
  React.useImperativeHandle(ref, () => ({
    easeTo: ({ duration, ...view }: { center: LngLat; zoom: number; duration?: number }) => go(view, duration),
    fitBounds: (bounds: Bounds, { padding, duration }: { padding?: Padding; duration?: number } = {}) => go({ bounds, padding }, duration),
  }))
  React.useEffect(() => {
    if (map) show(map, wanted.current, 0)
  }, [map])
  return null
}

type MarkerProps = {
  lngLat: LngLat
  anchor?: MapLibre.PositionAnchor
  style?: { zIndex?: number }
  accessibilityLabel?: string
  onPress?: (e: { stopPropagation: () => void }) => void
  children: React.ReactNode
}

function Marker({ lngLat: [lng, lat], anchor = "center", style, accessibilityLabel, onPress, children }: MarkerProps) {
  const { map } = React.useContext(MapContext)
  const [element] = React.useState(() => {
    const el = document.createElement("div")
    // Or MapLibre calls it a button named "Map marker", around the pin's own.
    el.setAttribute("role", "none")
    el.setAttribute("aria-label", "")
    return el
  })
  const pin = React.useRef<MapLibre.Marker | null>(null)
  const place = React.useRef<LngLat>([lng, lat])
  React.useEffect(() => {
    place.current = [lng, lat]
    pin.current?.setLngLat(place.current)
  }, [lng, lat])
  React.useEffect(() => {
    if (!map || !window.__MAPLIBRE__) return
    const made = new window.__MAPLIBRE__.Marker({ element, anchor }).setLngLat(place.current).addTo(map)
    pin.current = made
    return () => {
      pin.current = null
      made.remove()
    }
  }, [map, element, anchor])
  const zIndex = style?.zIndex
  React.useEffect(() => void (element.style.zIndex = String(zIndex ?? 0)), [element, zIndex])
  const content = onPress ? (
    <RN.Pressable role="button" aria-label={accessibilityLabel} onPress={onPress}>
      {children}
    </RN.Pressable>
  ) : (
    children
  )
  return map ? createPortal(content, element) : <RN.View testID={WAITING_PIN_TEST_ID} style={{ position: "absolute", opacity: 0 }}>{content}</RN.View>
}

const SourceContext = React.createContext("")

function GeoJSONSource({ id, data, children }: { id: string; data: GeoJSON.GeoJSON; children?: React.ReactNode }) {
  const { map, styled } = React.useContext(MapContext)
  const [added, setAdded] = React.useState(0)
  const json = JSON.stringify(data)
  React.useEffect(() => {
    if (!map || !styled) return
    const source = map.getSource<MapLibre.GeoJSONSource>(id)
    if (source) source.setData(JSON.parse(json) as GeoJSON.GeoJSON)
    else map.addSource(id, { type: "geojson", data: JSON.parse(json) as GeoJSON.GeoJSON })
    setAdded(styled)
  }, [map, styled, id, json])
  return added && added === styled ? <SourceContext.Provider value={id}>{children}</SourceContext.Provider> : null
}

function Layer({ id, type, paint, layout }: { id: string; type: "line"; paint?: MapLibre.LineLayerSpecification["paint"]; layout?: MapLibre.LineLayerSpecification["layout"] }) {
  const { map, styled } = React.useContext(MapContext)
  const source = React.useContext(SourceContext)
  const json = JSON.stringify({ paint, layout })
  React.useEffect(() => {
    if (!map) return
    if (map.getLayer(id)) map.removeLayer(id)
    map.addLayer({ id, type, source, ...(JSON.parse(json) as { paint: object; layout: object }) })
    return () => {
      // A removed map, or one with a new look, has already dropped it.
      if (map.style && map.getLayer(id)) map.removeLayer(id)
    }
  }, [map, styled, source, id, type, json])
  return null
}

export const FreeMaps = { Map, Camera, Marker, GeoJSONSource, Layer }
