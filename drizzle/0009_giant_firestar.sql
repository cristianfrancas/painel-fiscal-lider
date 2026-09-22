CREATE TABLE `agenda_attachments` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`filial` text NOT NULL,
	`kind` text NOT NULL,
	`object_key` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`uploaded_at` text NOT NULL,
	`uploaded_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_agenda_attachments_month` ON `agenda_attachments` (`month`,`filial`);