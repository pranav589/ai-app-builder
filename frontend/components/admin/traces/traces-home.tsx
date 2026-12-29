"use client"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { SessionList } from "./session-list"
import { StatsTable } from "./stats-table"

export function TracesHome() {
  return (
    <Tabs defaultValue="sessions" className="gap-4">
      <TabsList>
        <TabsTrigger value="sessions">Sessions</TabsTrigger>
        <TabsTrigger value="stats">By agent and model</TabsTrigger>
      </TabsList>
      <TabsContent value="sessions">
        <SessionList />
      </TabsContent>
      <TabsContent value="stats">
        <StatsTable />
      </TabsContent>
    </Tabs>
  )
}
