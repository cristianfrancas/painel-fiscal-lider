ALTER TABLE `viewer_accounts` ADD `crm_branch` text;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_viewer_accounts_crm_branch` ON `viewer_accounts` (`crm_branch`);