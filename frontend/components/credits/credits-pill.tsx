"use client"

import Link from "next/link"
import { Coins } from "lucide-react"

import { useAuth } from "@/components/auth/auth-provider"
import { cn } from "@/lib/utils"

/** The signed-in user's balance, linking to the Credits page. */
export function CreditsPill({ className }: { className?: string }) {
  const { user } = useAuth()
  if (!user) return null
  return (
    <Link
      href="/credits"
      title="Credits"
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[13px] font-medium transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      <Coins className="size-3.5 text-primary" aria-hidden />
      {user.credits}
      <span className="sr-only"> credits</span>
    </Link>
  )
}
