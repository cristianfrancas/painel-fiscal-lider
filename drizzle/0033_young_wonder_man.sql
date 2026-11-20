CREATE TABLE `received_xml_cursors` (
	`cnpj` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`last_nsu` text DEFAULT '000000000000000' NOT NULL,
	`max_nsu` text DEFAULT '000000000000000' NOT NULL,
	`last_checked_at` text,
	`next_check_at` text,
	`last_status` text,
	`last_error` text
);
--> statement-breakpoint
CREATE TABLE `received_xml_files` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`branch` text NOT NULL,
	`recipient_cnpj` text NOT NULL,
	`nsu` text NOT NULL,
	`access_key` text NOT NULL,
	`kind` text NOT NULL,
	`schema` text NOT NULL,
	`object_key` text NOT NULL,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_received_xml_files_invoice` ON `received_xml_files` (`invoice_id`,`kind`);--> statement-breakpoint
CREATE TABLE `received_xml_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`recipient_cnpj` text NOT NULL,
	`access_key` text NOT NULL,
	`supplier_name` text,
	`supplier_cnpj` text,
	`invoice_number` text,
	`issue_date` text,
	`amount_cents` integer,
	`has_summary` integer DEFAULT 0 NOT NULL,
	`has_full_xml` integer DEFAULT 0 NOT NULL,
	`canceled` integer DEFAULT 0 NOT NULL,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_received_xml_branch_date` ON `received_xml_invoices` (`branch`,`issue_date`);--> statement-breakpoint
CREATE INDEX `idx_received_xml_supplier` ON `received_xml_invoices` (`supplier_cnpj`);--> statement-breakpoint
CREATE INDEX `idx_received_xml_number` ON `received_xml_invoices` (`invoice_number`);--> statement-breakpoint
CREATE INDEX `idx_received_xml_key` ON `received_xml_invoices` (`access_key`);--> statement-breakpoint
CREATE TABLE `received_xml_sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`cnpj` text NOT NULL,
	`request_nsu` text NOT NULL,
	`returned_nsu` text,
	`max_nsu` text,
	`status_code` text NOT NULL,
	`document_count` integer NOT NULL,
	`checked_at` text NOT NULL,
	`message` text
);
--> statement-breakpoint
CREATE INDEX `idx_received_xml_runs_checked` ON `received_xml_sync_runs` (`checked_at`);--> statement-breakpoint
ALTER TABLE `viewer_accounts` ADD `xml_access` integer DEFAULT 0 NOT NULL;