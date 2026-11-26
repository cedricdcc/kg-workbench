CREATE TABLE "ontology_decision_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ontology_id" uuid,
	"group_key" text DEFAULT 'shared' NOT NULL,
	"task" text NOT NULL,
	"state_json" jsonb NOT NULL,
	"model_output_json" jsonb NOT NULL,
	"human_output_json" jsonb,
	"outcome" text NOT NULL,
	"confidence" real NOT NULL,
	"ui_action" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "ontology_decision_feedback" ADD CONSTRAINT "ontology_decision_feedback_yMrCGsUgULe3_fkey" FOREIGN KEY ("ontology_id") REFERENCES "ontology_documents"("id") ON DELETE CASCADE;