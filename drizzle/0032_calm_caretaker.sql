CREATE TABLE `commercial_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`branch` text NOT NULL,
	`customer_code` text NOT NULL,
	`customer_store` text NOT NULL,
	`customer_name` text NOT NULL,
	`kind` text NOT NULL,
	`channel` text NOT NULL,
	`note` text NOT NULL,
	`next_date` text,
	`completed_at` text,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_commercial_activities_branch` ON `commercial_activities` (`branch`,`customer_code`,`customer_store`);