CREATE TABLE "ontology_assistant_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ontology_id" uuid NOT NULL,
	"group_key" text DEFAULT 'shared' NOT NULL,
	"title" text DEFAULT 'New Chat' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "ontology_assistant_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"inspected_tools" jsonb,
	"proposal" jsonb,
	"cq_details" jsonb,
	"triage" jsonb,
	"resolved_triage_indices" jsonb,
	"proposal_status" text,
	"applied_count" integer,
	"apply_error" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "ontology_assistant_conversations" ADD CONSTRAINT "ontology_assistant_conversations_qpwapELR4k2c_fkey" FOREIGN KEY ("ontology_id") REFERENCES "ontology_documents"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ontology_assistant_messages" ADD CONSTRAINT "ontology_assistant_messages_B4LGjv5ZumVp_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ontology_assistant_conversations"("id") ON DELETE CASCADE;