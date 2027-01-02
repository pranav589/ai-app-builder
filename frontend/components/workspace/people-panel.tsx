"use client"

import * as React from "react"
import { X } from "lucide-react"

import type { PeopleView } from "@app/shared/api-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { useGiveRole, usePeople, useTakeRole } from "@/hooks/use-people"
import { getApiErrorMessage } from "@/lib/api-client"

type Role = PeopleView["roles"][number]

function PersonItem({ projectId, role, person }: { projectId: string; role: Role; person: Role["people"][number] }) {
  const take = useTakeRole(projectId)
  return (
    <li>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{person.name || person.email}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {person.name && person.email}
            {person.self && `${person.name ? " · " : ""}chose it themselves`}
          </span>
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Take ${role.label} away from ${person.name || person.email}`}
          title="Take the role away"
          disabled={take.isPending}
          onClick={() => take.mutate({ role: role.name, personId: person.id })}
        >
          {take.isPending ? <Spinner /> : <X />}
        </Button>
      </div>
      {take.isError && <p className="text-xs text-destructive">{getApiErrorMessage(take.error, "We couldn't take the role away.")}</p>}
    </li>
  )
}

function RoleItem({ projectId, role }: { projectId: string; role: Role }) {
  const [email, setEmail] = React.useState("")
  const give = useGiveRole(projectId)
  return (
    <li className="space-y-3 border-t border-border py-4 first:border-t-0">
      <div>
        <p className="text-sm font-medium">{role.label}</p>
        <p className="text-xs text-muted-foreground first-letter:uppercase">{role.joining}</p>
      </div>
      {role.people.length ? (
        <ul className="space-y-1.5">
          {role.people.map((person) => (
            <PersonItem key={person.id} projectId={projectId} role={role} person={person} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nobody yet.</p>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          give.mutate({ role: role.name, email }, { onSuccess: () => setEmail("") })
        }}
      >
        <Input
          type="email"
          autoComplete="off"
          aria-label={`Email of someone to make ${role.label}`}
          placeholder="Email they signed up with"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-8 text-sm"
        />
        <Button type="submit" size="sm" disabled={give.isPending || !email.trim()}>
          {give.isPending ? <Spinner /> : "Add"}
        </Button>
      </form>
      {give.isError && <p className="text-xs text-destructive">{getApiErrorMessage(give.error, "We couldn't give the role.")}</p>}
    </li>
  )
}

/** Who has each of the app's roles, and giving or taking them. Opened from the header of an app that has roles. */
export function PeoplePanel({ projectId, open, onOpenChange, onOpenBackend }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void; onOpenBackend: () => void }) {
  const people = usePeople(projectId, open)
  const view = people.data

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>People</SheetTitle>
          <SheetDescription>Who has which role in your app. They see the change the next time they open it.</SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          {people.isPending ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Loading…
            </p>
          ) : !view ? (
            <p className="text-sm text-destructive">{getApiErrorMessage(people.error, "We couldn't load the app's people.")}</p>
          ) : view.backend === "none" ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {view.roles.map((r) => r.label).join(", ")}: people can have these once the app has a backend, where their accounts are kept. Until then, switch between them under the preview.
              </p>
              <Button size="sm" onClick={onOpenBackend}>
                Add backend
              </Button>
            </div>
          ) : (
            <ul>
              {view.roles.map((role) => (
                <RoleItem key={role.name} projectId={projectId} role={role} />
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
