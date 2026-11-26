"use client"

import { useRef, useState, type KeyboardEvent } from "react"
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  PencilLine,
  Plus,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  ASSISTANT_PROMPT_TEMPLATES,
  compileAssistantTemplate,
  type AssistantPromptTemplateCategory,
} from "./prompt-templates"

export interface AssistantInputBarProps {
  isSending: boolean
  disabled?: boolean
  onSend: (text: string) => void
}

function renderCategoryIcon(category: AssistantPromptTemplateCategory) {
  switch (category) {
    case "add":
      return <Plus className="h-3 w-3 shrink-0 text-emerald-500" />
    case "adjust":
      return <SlidersHorizontal className="h-3 w-3 shrink-0 text-amber-500" />
    case "inspect":
      return <Compass className="h-3 w-3 shrink-0 text-sky-500" />
  }
}

export function AssistantInputBar({
  isSending,
  disabled = false,
  onSend,
}: AssistantInputBarProps) {
  const [value, setValue] = useState("")
  const [showTemplates, setShowTemplates] = useState(true)
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null)
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({})
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const activeTemplate =
    ASSISTANT_PROMPT_TEMPLATES.find((t) => t.id === activeTemplateId) ?? null

  const compiled = activeTemplate
    ? compileAssistantTemplate(activeTemplate, fieldValues)
    : null
  const canSendTemplate =
    Boolean(compiled) &&
    compiled!.missingRequiredFields.length === 0 &&
    !isSending &&
    !disabled

  function handleSelectTemplate(templateId: string) {
    if (activeTemplateId === templateId) {
      setActiveTemplateId(null)
      return
    }
    setActiveTemplateId(templateId)
    setFieldValues({})
  }

  function handleCloseTemplate() {
    setActiveTemplateId(null)
  }

  function handleInsertDraft() {
    if (!activeTemplate) return
    const { prompt } = compileAssistantTemplate(activeTemplate, fieldValues, {
      usePlaceholders: true,
    })
    setValue(prompt)
    setActiveTemplateId(null)
    setFieldValues({})

    window.setTimeout(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus()
      const match = /\[[^\]]+\]/.exec(prompt)
      if (match) {
        textarea.setSelectionRange(match.index, match.index + match[0].length)
      }
    }, 0)
  }

  function handleSendTemplate() {
    if (!activeTemplate || !compiled) return
    if (compiled.missingRequiredFields.length > 0 || isSending || disabled) {
      return
    }
    onSend(compiled.prompt)
    setFieldValues({})
    setActiveTemplateId(null)
  }

  function handleTemplateKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault()
      handleCloseTemplate()
      return
    }
    if (e.key === "Enter") {
      e.preventDefault()
      if (canSendTemplate) {
        handleSendTemplate()
      }
    }
  }

  function handleSubmit() {
    const trimmed = value.trim()
    if (!trimmed || isSending || disabled) return
    onSend(trimmed)
    setValue("")
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="shrink-0 border-t bg-background">
      <div
        data-assistant-template-bar="true"
        className="border-b border-border/50 bg-muted/20 px-3 py-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
            Prompt templates (Add / Adjust)
          </span>
          <button
            type="button"
            onClick={() => setShowTemplates((prev) => !prev)}
            aria-expanded={showTemplates}
            className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          >
            {showTemplates ? (
              <>
                <span>Hide</span>
                <ChevronDown className="h-3 w-3" />
              </>
            ) : (
              <>
                <span>Templates ({ASSISTANT_PROMPT_TEMPLATES.length})</span>
                <ChevronUp className="h-3 w-3" />
              </>
            )}
          </button>
        </div>

        {showTemplates && (
          <div className="mt-1.5 flex items-center gap-1 overflow-x-auto pb-0.5">
            {ASSISTANT_PROMPT_TEMPLATES.map((template) => {
              const isSelected = activeTemplateId === template.id
              return (
                <button
                  key={template.id}
                  type="button"
                  data-assistant-template-chip={template.id}
                  aria-pressed={isSelected}
                  disabled={isSending || disabled}
                  onClick={() => handleSelectTemplate(template.id)}
                  title={template.title}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition-colors disabled:opacity-50",
                    isSelected
                      ? "border-primary bg-primary/10 font-medium text-foreground"
                      : "border-border/70 bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                  )}
                >
                  {renderCategoryIcon(template.category)}
                  <span>{template.shortLabel}</span>
                </button>
              )
            })}
          </div>
        )}

        {showTemplates && activeTemplate && (
          <div
            data-assistant-template-form="true"
            data-template-id={activeTemplate.id}
            className="mt-2 max-h-60 space-y-2 overflow-y-auto rounded-md border border-border/70 bg-background p-2.5 text-xs shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  {activeTemplate.title}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {activeTemplate.hint}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={handleCloseTemplate}
                title="Close template form"
                className="h-5 w-5 shrink-0 text-muted-foreground"
              >
                <X className="h-3 w-3" />
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {activeTemplate.fields.map((field) => (
                <label
                  key={field.key}
                  className={cn(
                    "space-y-0.5",
                    activeTemplate.fields.length === 1 ||
                      field.key === "description" ||
                      field.key === "question" ||
                      field.key === "hops" ||
                      field.key === "adjustment"
                      ? "sm:col-span-2"
                      : ""
                  )}
                >
                  <span className="block text-[10px] font-medium text-muted-foreground">
                    {field.label}
                    {field.required && (
                      <span className="ml-0.5 text-destructive">*</span>
                    )}
                  </span>
                  <Input
                    value={fieldValues[field.key] ?? ""}
                    onChange={(e) =>
                      setFieldValues((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    onKeyDown={handleTemplateKeyDown}
                    placeholder={field.placeholder}
                    disabled={isSending || disabled}
                    className="h-7 rounded-sm text-[11px]"
                  />
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] text-muted-foreground">
                {compiled && compiled.missingRequiredFields.length > 0
                  ? `Fill ${compiled.missingRequiredFields.join(", ")} or insert draft`
                  : "Ready to send or edit in prompt box"}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 gap-1 px-2 text-[11px]"
                  disabled={isSending || disabled}
                  onClick={handleInsertDraft}
                >
                  <PencilLine className="h-3 w-3" />
                  <span>Insert into box</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-6 gap-1 px-2.5 text-[11px]"
                  disabled={!canSendTemplate}
                  onClick={handleSendTemplate}
                >
                  <Send className="h-3 w-3" />
                  <span>Send prompt</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="p-3">
        <div className="flex items-end gap-2">
          <Textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about CQs, structure, or pick a template above..."
            disabled={isSending || disabled}
            rows={2}
            className="max-h-32 min-h-[3.25rem] resize-none text-xs"
          />
          <Button
            type="button"
            size="icon"
            className="h-9 w-9 shrink-0"
            disabled={isSending || disabled || value.trim().length === 0}
            onClick={handleSubmit}
            title="Send message"
          >
            {isSending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
