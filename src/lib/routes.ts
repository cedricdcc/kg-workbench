export const routes = {
  access: {
    root: "/access",
  },
  ontology: {
    root: "/ontology",
    document: (id: string) => `/ontology?doc=${encodeURIComponent(id)}`,
    module: (documentId: string, moduleId: string) =>
      `/ontology/${documentId}/modules/${moduleId}`,
  },
  knowledgeGraph: {
    root: "/knowledge-graph",
    document: (id: string) => `/knowledge-graph/${id}`,
  },
  analyst: {
    root: "/analyst",
    conversation: (id: string) => `/analyst?c=${encodeURIComponent(id)}`,
  },
  settings: {
    root: "/settings",
  },
  api: {
    ontology: {
      assistant: "/api/ontology/assistant",
      assistantApply: "/api/ontology/assistant/apply",
      assistantConversations: "/api/ontology/assistant/conversations",
      assistantConversation: (id: string) =>
        `/api/ontology/assistant/conversations/${encodeURIComponent(id)}`,
      assistantConversationMessage: (
        conversationId: string,
        messageId: string
      ) =>
        `/api/ontology/assistant/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
      decisionFeedback: "/api/ontology/decision-feedback",
      decisionFeedbackExport: "/api/ontology/decision-feedback/export",
    },
    system: {
      services: {
        heartbeat: "/api/system/services/heartbeat",
      },
      jobs: {
        claim: "/api/system/jobs/claim",
        status: (id: string) => `/api/system/jobs/${id}`,
        complete: (id: string) => `/api/system/jobs/${id}/complete`,
        fail: (id: string) => `/api/system/jobs/${id}/fail`,
      },
    },
  },
} as const
