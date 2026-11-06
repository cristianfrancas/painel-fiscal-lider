CREATE TABLE `transfer_history_import` (
	`id` integer PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`imported_at` text NOT NULL,
	`source_rows` integer NOT NULL,
	`transfer_rows` integer NOT NULL,
	`documents` integer NOT NULL,
	`canceled_payload` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_history_months` (
	`month` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text NOT NULL
);
