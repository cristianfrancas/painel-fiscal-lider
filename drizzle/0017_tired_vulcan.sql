CREATE TABLE `fiscal_cfop_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`confirmed` integer NOT NULL,
	`reviewed_at` text NOT NULL,
	`reviewed_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_fiscal_cfop_reviews_month` ON `fiscal_cfop_reviews` (`month`);