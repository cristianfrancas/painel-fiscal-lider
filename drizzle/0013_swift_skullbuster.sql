CREATE TABLE `retidos_entries` (
	`key` text PRIMARY KEY NOT NULL,
	`import_id` text NOT NULL,
	`month` text NOT NULL,
	`invoice_key` text NOT NULL,
	`filial` text NOT NULL,
	`fornecedor` text NOT NULL,
	`loja` text NOT NULL,
	`documento` text NOT NULL,
	`serie` text NOT NULL,
	`data_emissao` text NOT NULL,
	`data_digitacao` text NOT NULL,
	`tributo` text NOT NULL,
	`codigo` text NOT NULL,
	`amount` integer NOT NULL,
	`company_name` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_retidos_entries_import` ON `retidos_entries` (`import_id`);--> statement-breakpoint
CREATE INDEX `idx_retidos_entries_invoice` ON `retidos_entries` (`import_id`,`invoice_key`);--> statement-breakpoint
CREATE TABLE `retidos_periods` (
	`month` text PRIMARY KEY NOT NULL,
	`active_import_id` text NOT NULL,
	`filename` text NOT NULL,
	`imported_at` text NOT NULL,
	`imported_by` text NOT NULL,
	`source_rows` integer NOT NULL,
	`invoice_count` integer NOT NULL,
	`inss_rows` integer NOT NULL,
	`inss_amount` integer NOT NULL,
	`finalized_at` text,
	`finalized_by` text
);
