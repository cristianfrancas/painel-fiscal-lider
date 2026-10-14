CREATE TABLE `retidos_guides` (
	`month` text PRIMARY KEY NOT NULL,
	`object_key` text NOT NULL,
	`filename` text NOT NULL,
	`csrf_amount` integer NOT NULL,
	`irrf_amount` integer NOT NULL,
	`verified_at` text NOT NULL,
	`verified_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `retidos_iss_guides` (
	`invoice_key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`object_key` text NOT NULL,
	`filename` text NOT NULL,
	`uploaded_at` text NOT NULL,
	`uploaded_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_retidos_iss_guides_month` ON `retidos_iss_guides` (`month`);--> statement-breakpoint
ALTER TABLE `retidos_entries` ADD `iss_city` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `retidos_entries` ADD `iss_completed_at` text;--> statement-breakpoint
ALTER TABLE `retidos_periods` ADD `inss_dctf_at` text;--> statement-breakpoint
ALTER TABLE `retidos_periods` ADD `inss_dctf_by` text;