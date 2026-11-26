export type AssistantPromptTemplateCategory = "add" | "adjust" | "inspect"

export interface AssistantPromptField {
  key: string
  label: string
  placeholder: string
  required?: boolean
}

export interface AssistantPromptTemplate {
  id: string
  category: AssistantPromptTemplateCategory
  shortLabel: string
  title: string
  hint: string
  fields: AssistantPromptField[]
  buildPrompt: (values: Record<string, string>) => string
}

export const ASSISTANT_PROMPT_TEMPLATES: readonly AssistantPromptTemplate[] = [
  {
    id: "add-class",
    category: "add",
    shortLabel: "Add class",
    title: "Add a new ontology class",
    hint: "Checks existing classes and built-in/custom standards before proposing create_class.",
    fields: [
      {
        key: "className",
        label: "Class name",
        placeholder: "e.g. TemperatureSensor",
        required: true,
      },
      {
        key: "parentClass",
        label: "Parent class",
        placeholder: "optional, e.g. Sensor",
      },
      {
        key: "description",
        label: "Description / purpose",
        placeholder: "optional brief definition",
      },
    ],
    buildPrompt: (values) => {
      const lines = [
        `Propose adding a new class named "${values.className}".`,
        values.parentClass
          ? `Preferred parent class: "${values.parentClass}".`
          : "",
        values.description ? `Definition: ${values.description}.` : "",
        "First inspect existing classes for duplicates and search reference standards (built-in ohi.dev and custom standards) for an exact or close match, then propose create_class for approval.",
      ]
      return lines.filter(Boolean).join(" ")
    },
  },
  {
    id: "add-relation",
    category: "add",
    shortLabel: "Add relation",
    title: "Add a relation between classes",
    hint: "Validates domain and range classes before proposing create_relation.",
    fields: [
      {
        key: "relationName",
        label: "Relation name",
        placeholder: "e.g. measures",
        required: true,
      },
      {
        key: "domainClass",
        label: "Domain (subject) class",
        placeholder: "e.g. TemperatureSensor",
        required: true,
      },
      {
        key: "rangeClass",
        label: "Range (object) class",
        placeholder: "e.g. Observation",
        required: true,
      },
      {
        key: "notes",
        label: "Notes / cardinality",
        placeholder: "optional, e.g. multivalued",
      },
    ],
    buildPrompt: (values) => {
      const lines = [
        `Propose adding a relation "${values.relationName}" from domain "${values.domainClass}" to range "${values.rangeClass}".`,
        values.notes ? `Notes: ${values.notes}.` : "",
        "Inspect existing classes and relations first to verify or create missing endpoints and align with reference standards if applicable, then propose create_relation for approval.",
      ]
      return lines.filter(Boolean).join(" ")
    },
  },
  {
    id: "add-attribute",
    category: "add",
    shortLabel: "Add attribute",
    title: "Add an attribute to a class",
    hint: "Inspects the target class slots and proposes upsert_attribute.",
    fields: [
      {
        key: "targetClass",
        label: "Target class",
        placeholder: "e.g. Sensor",
        required: true,
      },
      {
        key: "attributeName",
        label: "Attribute name",
        placeholder: "e.g. serialNumber",
        required: true,
      },
      {
        key: "dataType",
        label: "Type / constraint",
        placeholder: "optional, e.g. string, required",
      },
    ],
    buildPrompt: (values) => {
      const lines = [
        `Propose adding attribute "${values.attributeName}" to class "${values.targetClass}".`,
        values.dataType ? `Type/constraints: ${values.dataType}.` : "",
        "Inspect the target class details first, check existing slots, and propose upsert_attribute for approval.",
      ]
      return lines.filter(Boolean).join(" ")
    },
  },
  {
    id: "adjust-concept",
    category: "adjust",
    shortLabel: "Adjust / rename",
    title: "Adjust or rename a class, relation, or attribute",
    hint: "Checks blast radius across CQs, subclasses, and links before proposing edits.",
    fields: [
      {
        key: "target",
        label: "Target symbol",
        placeholder: "e.g. Sensor or located_in",
        required: true,
      },
      {
        key: "adjustment",
        label: "Requested change",
        placeholder: "e.g. rename to IoTDevice or change range to Facility",
        required: true,
      },
    ],
    buildPrompt: (values) =>
      `Inspect "${values.target}" and run preview_blast_radius to assess any impacted subclasses, relations, or competency questions, then propose the following adjustment for approval: ${values.adjustment}.`,
  },
  {
    id: "add-map-cq",
    category: "add",
    shortLabel: "Add / map CQ",
    title: "Add or map a Competency Question",
    hint: "Decomposes the question into ordered SPO graph hops and links via link_cq_triple.",
    fields: [
      {
        key: "question",
        label: "Competency question",
        placeholder: "e.g. Which sensor measures the temperature of a room?",
        required: true,
      },
      {
        key: "hops",
        label: "Expected concept hops",
        placeholder:
          "optional, e.g. Sensor -> measures -> Temperature -> located_in -> Room",
      },
    ],
    buildPrompt: (values) => {
      const lines = [
        `Inspect existing CQs via list_cqs and add or map the competency question: "${values.question}".`,
        values.hops ? `Suggested graph pattern hops: ${values.hops}.` : "",
        "Decompose into ordered connected SPO hops (triples), declare any missing classes or relations first, and propose link_cq_triple operations for approval.",
      ]
      return lines.filter(Boolean).join(" ")
    },
  },
  {
    id: "align-standard",
    category: "adjust",
    shortLabel: "Align standard",
    title: "Align concept with ohi.dev or custom standards",
    hint: "Searches built-in ohi.dev packages and user-added reference vocabularies.",
    fields: [
      {
        key: "concept",
        label: "Concept or term",
        placeholder: "e.g. Observation",
        required: true,
      },
      {
        key: "standard",
        label: "Preferred standard",
        placeholder: "optional, e.g. sosa, prov, dcat, or custom",
      },
    ],
    buildPrompt: (values) => {
      const lines = [
        `Search reference standards (both built-in ohi.dev packages and user-added standards) via search_standard_terms for terms matching "${values.concept}".`,
        values.standard ? `Prioritize matches from "${values.standard}".` : "",
        "Recommend the best CURIE alignment and propose any needed update or add_ohi_dependency operation for approval.",
      ]
      return lines.filter(Boolean).join(" ")
    },
  },
  {
    id: "audit-cq",
    category: "inspect",
    shortLabel: "Audit CQs",
    title: "Audit CQ coverage & graph hops",
    hint: "Inspects View-Questions coverage (full/partial/unmapped) and multi-hop links.",
    fields: [
      {
        key: "scope",
        label: "CQ filter or focus",
        placeholder: "optional, e.g. unmapped and partial CQs",
      },
      {
        key: "goal",
        label: "Follow-up action",
        placeholder:
          "optional, e.g. propose missing classes, relations, and hop triples",
      },
    ],
    buildPrompt: (values) => {
      const scope =
        values.scope || "all unmapped and partial competency questions"
      const goal =
        values.goal ||
        "identify unmapped concepts, decompose multi-hop graph patterns, and propose fixes for approval"
      return `Inspect ${scope} using list_cqs and get_cq_details (matching View Questions coverage), then ${goal}.`
    },
  },
]

export function compileAssistantTemplate(
  template: AssistantPromptTemplate,
  rawValues: Record<string, string>,
  options?: { usePlaceholders?: boolean }
): {
  prompt: string
  missingRequiredFields: string[]
} {
  const cleaned: Record<string, string> = {}
  const missingRequiredFields: string[] = []

  for (const field of template.fields) {
    const trimmed = (rawValues[field.key] ?? "").trim()
    if (field.required && trimmed.length === 0) {
      missingRequiredFields.push(field.label)
      cleaned[field.key] = options?.usePlaceholders ? `[${field.label}]` : ""
    } else {
      cleaned[field.key] = trimmed
    }
  }

  return {
    prompt: template.buildPrompt(cleaned),
    missingRequiredFields,
  }
}
