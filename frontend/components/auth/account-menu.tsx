"use client"

import { LifeBuoy, LogOut, Settings, User } from "lucide-react"
// import { KeyRound } from "lucide-react"

import { useAuth } from "@/components/auth/auth-provider"
// TEMP: store submission is hidden until it is tested against the real stores.
// import { StoreCredentialsDialog } from "@/components/store/store-credentials-dialog"
import { SUPPORT_EMAIL } from "@/lib/site"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/** The signed-in user's avatar menu, shared by the home and workspace headers. */
export function AccountMenu({ compact = false }: { compact?: boolean }) {
  const { user, signOut } = useAuth()
  // const [keysOpen, setKeysOpen] = React.useState(false)
  if (!user) return null

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Avatar className={compact ? "size-8 cursor-pointer" : "cursor-pointer"}>
            <AvatarFallback className={compact ? "text-xs" : undefined}>{(user.name ?? user.email).charAt(0).toUpperCase()}</AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem>
            <User /> Profile
          </DropdownMenuItem>
          {/* <DropdownMenuItem onClick={() => setKeysOpen(true)}>
            <KeyRound /> Store keys
          </DropdownMenuItem> */}
          <DropdownMenuItem>
            <Settings /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem render={<a href={`mailto:${SUPPORT_EMAIL}?subject=Tendril%20problem`} />}>
            <LifeBuoy /> Report a problem
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => signOut()}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* <StoreCredentialsDialog open={keysOpen} onOpenChange={setKeysOpen} /> */}
    </>
  )
}
