"use client"

import { Check, ChevronDown, Smartphone } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { devicesFor, type DeviceProfile } from "@app/shared/preview/devices"

/** Which phone the preview pretends to be, and whether it shows the phone's large-text setting. */
export function DevicePicker({
  device,
  phone,
  largeText,
  onDevice,
  onLargeText,
}: {
  device: DeviceProfile
  /** The phone connected to the project, when it is on the same platform as the preview. */
  phone: DeviceProfile | null
  largeText: boolean
  onDevice: (id: string) => void
  onLargeText: (on: boolean) => void
}) {
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="outline" size="sm" aria-label={`Phone size: ${device.label}`} className="h-7 gap-1.5 px-2 text-xs">
              <Smartphone className="size-3.5" />
              <span className="max-w-28 truncate">{device.label}</span>
              <span className="hidden text-muted-foreground @md:inline">{device.width}×{device.height}</span>
              <ChevronDown className="size-3 text-muted-foreground" />
            </Button>
          }
        />
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Preview on</DropdownMenuLabel>
            {[...(phone ? [phone] : []), ...devicesFor(device.platform)].map((d) => (
              <DropdownMenuItem key={d.id} onClick={() => onDevice(d.id)}>
                <Check className={cn("size-3.5", d.id !== device.id && "opacity-0")} />
                {d.label}
                <span className="ml-auto text-xs text-muted-foreground">{d.width}×{d.height}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        variant={largeText ? "secondary" : "outline"}
        size="sm"
        aria-pressed={largeText}
        title="Preview with the phone's large text setting"
        onClick={() => onLargeText(!largeText)}
        className="h-7 gap-1 px-2 text-xs"
      >
        <span className="font-semibold">Aa</span>
        <span className="hidden @md:inline">Large text</span>
      </Button>
    </>
  )
}
