CREATE TABLE `parcelamento_attachments` (
	`key` text PRIMARY KEY NOT NULL,
	`row_id` text NOT NULL,
	`kind` text NOT NULL,
	`object_key` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`uploaded_at` text NOT NULL,
	`uploaded_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_parcelamento_attachments_row` ON `parcelamento_attachments` (`row_id`);--> statement-breakpoint
CREATE TABLE `parcelamentos` (
	`id` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`agency` text NOT NULL,
	`branch` text NOT NULL,
	`reference` text NOT NULL,
	`installment` text NOT NULL,
	`due_date` text NOT NULL,
	`principal` integer NOT NULL,
	`interest` integer NOT NULL,
	`fine` integer NOT NULL,
	`status` text NOT NULL,
	`guide_url` text NOT NULL,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_parcelamentos_month` ON `parcelamentos` (`month`);