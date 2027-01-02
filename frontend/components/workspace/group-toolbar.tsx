import { AlignHorizontalSpaceBetween, AlignVerticalSpaceBetween, Copy, Trash2 } from "lucide-react"

import type { Align } from "@app/shared/preview/protocol"
import type { SelectedGroup } from "./app-runtime"
import { Toggle } from "./element-editor/index"
import { FloatingToolbar, type ElementPlace } from "./floating-toolbar"
import { AlignButtons } from "./position-tools"

const Divider = () => <span className="mx-0.5 h-5 w-px bg-border" />

/** What can be done to several elements at once. */
export function GroupToolbar({ group, place, hidden, onAlign, onKey }: { group: SelectedGroup; place: ElementPlace; hidden: boolean; onAlign: (how: Align) => void; onKey: (key: string, mod?: boolean) => void }) {
  return (
    <FloatingToolbar label={`Tools for ${group.count} elements`} place={place} hidden={hidden}>
      <AlignButtons onAlign={onAlign} />
      {group.count > 2 && (
        <>
          <Divider />
          <Toggle pressed={false} label="Same space between, sideways" icon={AlignHorizontalSpaceBetween} onClick={() => onAlign("spread-x")} />
          <Toggle pressed={false} label="Same space between, up and down" icon={AlignVerticalSpaceBetween} onClick={() => onAlign("spread-y")} />
        </>
      )}
      <Divider />
      <Toggle pressed={false} label="Duplicate (Ctrl + D)" icon={Copy} onClick={() => onKey("d", true)} />
      <Toggle pressed={false} label="Delete" icon={Trash2} onClick={() => onKey("Delete")} />
    </FloatingToolbar>
  )
}
