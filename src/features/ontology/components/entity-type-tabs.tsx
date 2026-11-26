"use client"

import type { ReactNode } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  type EntityType,
  SUPPORTED_ENTITY_TYPES,
  formatEntityTypeLabel,
} from "./entity-type-tabs-types"

export type { EntityType }
export { SUPPORTED_ENTITY_TYPES, formatEntityTypeLabel }

interface EntityTypeTabsProps {
  activeType: EntityType
  onTypeChange: (type: EntityType) => void
  classCount: number
  relationCount: number
  referenceCount?: number
  datasetCount?: number
  classBrowser: ReactNode
  relationBrowser: ReactNode
  referenceBrowser?: ReactNode
  reasonerBrowser?: ReactNode
  datasetBrowser?: ReactNode
}

export function EntityTypeTabs({
  activeType,
  onTypeChange,
  classCount,
  relationCount,
  referenceCount = 0,
  datasetCount = 0,
  classBrowser,
  relationBrowser,
  referenceBrowser,
  reasonerBrowser,
  datasetBrowser,
}: EntityTypeTabsProps) {
  return (
    <Tabs
      value={activeType}
      onValueChange={(v) => onTypeChange(v as EntityType)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="shrink-0 overflow-x-auto border-b border-border/40 px-2 py-2">
        <TabsList className="inline-flex h-8 w-max min-w-full items-center justify-start gap-0.5 p-0.5">
          <TabsTrigger
            value="classes"
            className="shrink-0 px-2 text-xs"
            title={`Classes (${classCount})`}
          >
            Classes ({classCount})
          </TabsTrigger>
          <TabsTrigger
            value="relations"
            className="shrink-0 px-2 text-xs"
            title={`Relations (${relationCount})`}
          >
            Relations ({relationCount})
          </TabsTrigger>
          <TabsTrigger
            value="standards"
            className="shrink-0 px-2 text-xs"
            title={`Standards (${referenceCount})`}
          >
            Standards ({referenceCount})
          </TabsTrigger>
          <TabsTrigger
            value="reasoner"
            className="shrink-0 px-2 text-xs"
            title="Semantic Reasoner"
          >
            Reasoner
          </TabsTrigger>
          <TabsTrigger
            value="datasets"
            className="shrink-0 px-2 text-xs"
            title={`Dataset Archive (${datasetCount})`}
          >
            Datasets ({datasetCount})
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent
        value="classes"
        className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {classBrowser}
      </TabsContent>
      <TabsContent
        value="relations"
        className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {relationBrowser}
      </TabsContent>
      {referenceBrowser && (
        <TabsContent
          value="standards"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {referenceBrowser}
        </TabsContent>
      )}
      {reasonerBrowser && (
        <TabsContent
          value="reasoner"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {reasonerBrowser}
        </TabsContent>
      )}
      {datasetBrowser && (
        <TabsContent
          value="datasets"
          className="mt-0 flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {datasetBrowser}
        </TabsContent>
      )}
    </Tabs>
  )
}
