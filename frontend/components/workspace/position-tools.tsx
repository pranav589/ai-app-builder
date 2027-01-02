import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Move } from "lucide-react"

import type { Align, Pin, Pins } from "@app/shared/preview/protocol"
import { Segmented, Toggle, ToolPopover } from "./element-editor/index"

const ALIGN: { how: Align; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { how: "left", label: "Align left", icon: AlignStartVertical },
  { how: "center", label: "Align center", icon: AlignCenterVertical },
  { how: "right", label: "Align right", icon: AlignEndVertical },
  { how: "top", label: "Align top", icon: AlignStartHorizontal },
  { how: "middle", label: "Align middle", icon: AlignCenterHorizontal },
  { how: "bottom", label: "Align bottom", icon: AlignEndHorizontal },
]

export const AlignButtons = ({ onAlign }: { onAlign: (how: Align) => void }) => (
  <>
    {ALIGN.map(({ how, label, icon }) => (
      <Toggle key={how} pressed={false} label={label} icon={icon} onClick={() => onAlign(how)} />
    ))}
  </>
)

const PIN_X = [
  { value: "start", label: "Left" },
  { value: "center", label: "Center" },
  { value: "end", label: "Right" },
  { value: "stretch", label: "Both" },
]
const PIN_Y = [
  { value: "start", label: "Top" },
  { value: "center", label: "Middle" },
  { value: "end", label: "Bottom" },
]

/** Lines one element up with what it's in, and says what it holds on to when the phone is another size. */
export function PositionTools({ pins, onAlign, onPin, ...state }: { open: boolean; onOpenChange: (open: boolean) => void; pins: Pins; onAlign: (how: Align) => void; onPin: (axis: "x" | "y", to: Pin) => void }) {
  return (
    <ToolPopover label="Position" trigger={<Move />} {...state}>
      <div className="space-y-3">
        <div className="flex justify-between">
          <AlignButtons onAlign={onAlign} />
        </div>
        {pins.x && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium">On other phone sizes, stay by the</p>
            <Segmented label="Stays by, sideways" value={pins.x} options={PIN_X} onChange={(v) => onPin("x", v as Pin)} />
            {pins.y && <Segmented label="Stays by, up and down" value={pins.y} options={PIN_Y} onChange={(v) => onPin("y", v as Pin)} />}
          </div>
        )}
      </div>
    </ToolPopover>
  )
}
