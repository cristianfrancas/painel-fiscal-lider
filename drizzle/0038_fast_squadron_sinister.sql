CREATE TABLE `manual_faturas` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`supplier_cnpj` text NOT NULL,
	`supplier_name` text NOT NULL,
	`invoice_number` text NOT NULL,
	`normalized_number` text NOT NULL,
	`issue_date` text NOT NULL,
	`due_date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`attachment_key` text NOT NULL,
	`attachment_name` text NOT NULL,
	`attachment_type` text NOT NULL,
	`attachment_size` integer NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_manual_faturas_branch_date` ON `manual_faturas` (`branch`,`issue_date`);--> statement-breakpoint
CREATE INDEX `idx_manual_faturas_supplier` ON `manual_faturas` (`supplier_cnpj`);--> statement-breakpoint
CREATE UNIQUE INDEX `uniq_manual_faturas_identity` ON `manual_faturas` (`branch`,`supplier_cnpj`,`normalized_number`,`issue_date`);