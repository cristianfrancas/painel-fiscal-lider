CREATE TABLE `imports` (
	`id` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`uploaded_at` text NOT NULL,
	`source_rows` integer NOT NULL,
	`documents` integer NOT NULL,
	`inserted` integer NOT NULL,
	`updated` integer NOT NULL,
	`uploaded_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `uploaded_documents` (
	`key` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`source_filename` text NOT NULL,
	`updated_at` text NOT NULL
);
