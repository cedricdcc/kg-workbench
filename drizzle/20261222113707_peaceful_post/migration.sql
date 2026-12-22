CREATE TABLE "ontology_cq_triples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"cq_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"subject_class_id" text,
	"predicate_relation_id" text,
	"object_class_id" text,
	"subject_example_id" text,
	"predicate_example_id" text,
	"object_example_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ontology_defect_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ontology_id" uuid NOT NULL,
	"defect_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "reference_ontologies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"ontology_id" uuid,
	"prefix" text NOT NULL,
	"name" text NOT NULL,
	"base_iri" text NOT NULL,
	"source_registry" text DEFAULT 'ohi' NOT NULL,
	"source_id" text NOT NULL,
	"version" text DEFAULT '',
	"publication_url" text,
	"artifact_url" text,
	"artifact_format" text DEFAULT 'linkml-yaml' NOT NULL,
	"sha256" text DEFAULT '' NOT NULL,
	"artifact_content" text DEFAULT '' NOT NULL,
	"is_transitive" boolean DEFAULT false NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now(),
	"group_key" text DEFAULT 'shared' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "reference_ontology_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"reference_ontology_id" uuid NOT NULL,
	"curie" text NOT NULL,
	"iri" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"property_kind" text,
	"description" text DEFAULT '' NOT NULL,
	"synonyms" text[] DEFAULT '{}'::text[],
	"parent_iris" text[] DEFAULT '{}'::text[],
	"domain_iris" text[] DEFAULT '{}'::text[],
	"range_iris" text[] DEFAULT '{}'::text[],
	"related_property_iris" text[] DEFAULT '{}'::text[],
	"embedding" real[],
	"group_key" text DEFAULT 'shared' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registry_endpoint_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"group_key" text DEFAULT 'shared' NOT NULL,
	"provider_id" text NOT NULL,
	"endpoint_url" text NOT NULL,
	"status_code" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"query_params" text,
	"response_payload" text NOT NULL,
	"detected_vocab_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "user_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"encrypted_key" text NOT NULL,
	"iv" text NOT NULL,
	"tag" text NOT NULL,
	"key_hint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
DROP TABLE "ontology_attributes";--> statement-breakpoint
DROP TABLE "ontology_class_positions";--> statement-breakpoint
DROP TABLE "ontology_classes";--> statement-breakpoint
DROP TABLE "ontology_examples";--> statement-breakpoint
DROP TABLE "ontology_languages";--> statement-breakpoint
DROP TABLE "ontology_localized_texts";--> statement-breakpoint
DROP TABLE "ontology_module_layout";--> statement-breakpoint
DROP TABLE "ontology_modules";--> statement-breakpoint
DROP TABLE "ontology_notes";--> statement-breakpoint
DROP TABLE "ontology_relation_attributes";--> statement-breakpoint
DROP TABLE "ontology_relations";--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD COLUMN "ohi_lockfile_snapshot" jsonb DEFAULT 'null';--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD COLUMN "ontology_sha256" text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ADD COLUMN "module_id" text;--> statement-breakpoint
ALTER TABLE "ontology_documents" ADD COLUMN "linkml_yaml" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ontology_documents" ADD COLUMN "ohi_yaml" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ontology_documents" ADD COLUMN "ohi_lockfile" jsonb DEFAULT 'null';--> statement-breakpoint
ALTER TABLE "ontology_documents" ADD COLUMN "ui_layout" jsonb DEFAULT '{"classPositions":{},"moduleLayouts":{}}' NOT NULL;--> statement-breakpoint
ALTER TABLE "ontology_documents" ADD COLUMN "compiled_artifacts" jsonb DEFAULT 'null';--> statement-breakpoint
ALTER TABLE "document_entities" ALTER COLUMN "class_id" SET DATA TYPE text USING "class_id"::text;--> statement-breakpoint
ALTER TABLE "entity_attribute_values" ALTER COLUMN "attribute_id" SET DATA TYPE text USING "attribute_id"::text;--> statement-breakpoint
ALTER TABLE "fact_relation_attribute_values" ALTER COLUMN "relation_attribute_id" SET DATA TYPE text USING "relation_attribute_id"::text;--> statement-breakpoint
ALTER TABLE "facts" ALTER COLUMN "relation_type_id" SET DATA TYPE text USING "relation_type_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_question_modules" ALTER COLUMN "module_id" SET DATA TYPE text USING "module_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "subject_class_id" SET DATA TYPE text USING "subject_class_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "predicate_relation_id" SET DATA TYPE text USING "predicate_relation_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "object_class_id" SET DATA TYPE text USING "object_class_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "subject_example_id" SET DATA TYPE text USING "subject_example_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "predicate_example_id" SET DATA TYPE text USING "predicate_example_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_competency_questions" ALTER COLUMN "object_example_id" SET DATA TYPE text USING "object_example_id"::text;--> statement-breakpoint
ALTER TABLE "ontology_documents" ALTER COLUMN "version" SET DEFAULT '1.0.0';--> statement-breakpoint
CREATE INDEX "idx_cq_triples_cq_id" ON "ontology_cq_triples" ("cq_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_api_keys_user_provider_idx" ON "user_api_keys" ("user_id","provider");--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_ontology_id_ontology_documents_id_fkey" FOREIGN KEY ("ontology_id") REFERENCES "ontology_documents"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "ontology_cq_triples" ADD CONSTRAINT "ontology_cq_triples_cq_id_ontology_competency_questions_id_fkey" FOREIGN KEY ("cq_id") REFERENCES "ontology_competency_questions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "ontology_defect_suppressions" ADD CONSTRAINT "ontology_defect_suppressions_2xFhSGxOxOgx_fkey" FOREIGN KEY ("ontology_id") REFERENCES "ontology_documents"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "reference_ontologies" ADD CONSTRAINT "reference_ontologies_ontology_id_ontology_documents_id_fkey" FOREIGN KEY ("ontology_id") REFERENCES "ontology_documents"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "reference_ontology_terms" ADD CONSTRAINT "reference_ontology_terms_bBiu44At4fH7_fkey" FOREIGN KEY ("reference_ontology_id") REFERENCES "reference_ontologies"("id") ON DELETE CASCADE;