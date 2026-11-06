CREATE TABLE `crm_months` (
	`month` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`filename` text NOT NULL,
	`row_count` integer NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `viewer_accounts` ADD `crm_access` integer DEFAULT 0 NOT NULL;