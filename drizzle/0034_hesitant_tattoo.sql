CREATE TABLE `crm_modality_months` (
	`month` text NOT NULL,
	`branch` text NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_crm_modality_month_branch` ON `crm_modality_months` (`month`,`branch`);--> statement-breakpoint
ALTER TABLE `viewer_accounts` ADD `crm_modalities_access` integer DEFAULT 0 NOT NULL;