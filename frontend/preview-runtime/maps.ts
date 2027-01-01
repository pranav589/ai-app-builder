// MapLibre's browser build, its own script (public/preview/maps.js): a megabyte that only a screen with a map loads (shims/map.tsx).
import * as maplibre from "maplibre-gl"
import css from "maplibre-gl/dist/maplibre-gl.css"

const style = document.createElement("style")
style.textContent = css
document.head.appendChild(style)
window.__MAPLIBRE__ = maplibre
