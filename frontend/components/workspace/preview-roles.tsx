"use client"

import { UserRound } from "lucide-react"

import type { AppRole } from "@app/shared/app-runtime/data-model-types"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useAppRuntime } from "./app-runtime"

// No role has an empty name, so it stands for having none.
const NO_ROLE = ""

/** In the toolbar under the phone, for an app with roles and no backend yet: see it as each kind of person it has. */
export function PreviewRoles({ roles }: { roles: Record<string, AppRole> }) {
  const { viewedRole, viewAs } = useAppRuntime()
  const current = viewedRole && roles[viewedRole] ? viewedRole : NO_ROLE

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" title="View the app as" />}>
        <UserRound />
        <span className="max-w-28 truncate">{current ? roles[current].label : "No role"}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>View as</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={current} onValueChange={(role: string) => viewAs(role || null)}>
            <DropdownMenuRadioItem value={NO_ROLE} closeOnClick>Someone with no role</DropdownMenuRadioItem>
            {Object.entries(roles).map(([name, role]) => (
              <DropdownMenuRadioItem key={name} value={name} closeOnClick>
                {role.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
