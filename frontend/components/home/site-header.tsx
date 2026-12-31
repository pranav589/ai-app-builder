"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu as MenuIcon } from "lucide-react"

import { Logo } from "@/components/logo"
import { AccountMenu } from "@/components/auth/account-menu"
import { useAuth } from "@/components/auth/auth-provider"
import { CreditsPill } from "@/components/credits/credits-pill"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet"
import { cn } from "@/lib/utils"

export function SiteHeader() {
  const { user, isPending, openAuthDialog } = useAuth()
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = React.useState(false)
  // Rooted at "/" so the home page's sections are reachable from the other pages too.
  const NAV_LINKS = user
    ? [
        { label: "Projects", href: "/#gallery" },
        { label: "Integrations", href: "/integrations" },
        { label: "Credits", href: "/credits" },
      ]
    : [
        { label: "How it works", href: "/#how-it-works" },
        { label: "Templates", href: "/templates" },
        { label: "Pricing", href: "/pricing" },
        { label: "Community", href: "/#gallery" },
      ]
  const isActive = (href: string) => href === pathname

  return (
    <header className="sticky top-0 z-50 w-full bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6 lg:px-10">
        <Link href="/" className="flex items-center gap-2">
          <Logo />
        </Link>

        <nav className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isActive(link.href) ? "page" : undefined}
              className={cn("ulink text-sm font-medium hover:text-foreground", isActive(link.href) ? "text-foreground" : "text-muted-foreground")}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          {isPending ? (
            <div className="h-11 w-44" aria-hidden />
          ) : user ? (
            <>
              <CreditsPill />
              <AccountMenu />
            </>
          ) : (
            <Button
              className="h-10 rounded-(--r-sm) px-4 text-sm sm:h-11 sm:px-6 sm:text-base"
              onClick={() => openAuthDialog()}
            >
              Get started
            </Button>
          )}

          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              render={
                <Button variant="ghost" size="icon" className="-mr-2 size-11 md:hidden" aria-label="Open menu">
                  <MenuIcon />
                </Button>
              }
            />
            <SheetContent side="right" className="w-72">
              <div className="mt-14 flex flex-col gap-1 px-3">
                {NAV_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={isActive(link.href) ? "page" : undefined}
                    className={cn("rounded-md px-3 py-3 text-base font-medium hover:bg-muted hover:text-foreground", isActive(link.href) ? "bg-muted text-foreground" : "text-muted-foreground")}
                  >
                    {link.label}
                  </Link>
                ))}
                {!user && (
                  <div className="mt-4 flex flex-col gap-2 px-3">
                    <Button
                      className="h-11 rounded-(--r-sm) text-base"
                      onClick={() => {
                        setMenuOpen(false)
                        openAuthDialog()
                      }}
                    >
                      Get started
                    </Button>
                  </div>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
