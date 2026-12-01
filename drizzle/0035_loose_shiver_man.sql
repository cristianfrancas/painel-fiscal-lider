CREATE TABLE `received_nfse_cursors` (
	`cnpj` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`last_nsu` text DEFAULT '0' NOT NULL,
	`last_checked_at` text,
	`next_check_at` text,
	`last_status` text,
	`last_error` text
);
--> statement-breakpoint
CREATE TABLE `received_nfse_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`recipient_cnpj` text NOT NULL,
	`access_key` text NOT NULL,
	`supplier_name` text,
	`supplier_cnpj` text,
	`invoice_number` text,
	`issue_date` text,
	`amount_cents` integer,
	`canceled` integer DEFAULT 0 NOT NULL,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_received_nfse_branch_date` ON `received_nfse_documents` (`branch`,`issue_date`);--> statement-breakpoint
CREATE INDEX `idx_received_nfse_supplier` ON `received_nfse_documents` (`supplier_cnpj`);--> statement-breakpoint
CREATE INDEX `idx_received_nfse_number` ON `received_nfse_documents` (`invoice_number`);--> statement-breakpoint
CREATE TABLE `received_nfse_files` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`branch` text NOT NULL,
	`nsu` text NOT NULL,
	`kind` text NOT NULL,
	`event_type` text,
	`object_key` text NOT NULL,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_received_nfse_files_doc` ON `received_nfse_files` (`document_id`,`kind`);--> statement-breakpoint
CREATE TABLE `received_nfse_sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`cnpj` text NOT NULL,
	`request_nsu` text NOT NULL,
	`returned_nsu` text,
	`status` text NOT NULL,
	`document_count` integer NOT NULL,
	`checked_at` text NOT NULL,
	`message` text
);
--> statement-breakpoint
CREATE INDEX `idx_received_nfse_runs_checked` ON `received_nfse_sync_runs` (`checked_at`);