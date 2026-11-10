CREATE TABLE `crm_considerations` (
	`key` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`seller` text NOT NULL,
	`from_month` text NOT NULL,
	`to_month` text NOT NULL,
	`branch` text NOT NULL,
	`seller_filter` text NOT NULL,
	`comment` text NOT NULL,
	`snapshot` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_crm_considerations_username` ON `crm_considerations` (`username`);