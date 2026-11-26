CREATE TABLE `transfer_branches` (
	`code` text PRIMARY KEY NOT NULL,
	`cnpj` text NOT NULL,
	`city` text NOT NULL,
	`uf` text NOT NULL,
	`ie` text NOT NULL,
	`active` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_canceled_documents` (
	`key` text PRIMARY KEY NOT NULL,
	`nfe_key` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_extra_line_chunks` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_transfer_extra_month` ON `transfer_extra_line_chunks` (`month`,`chunk_index`);--> statement-breakpoint
CREATE TABLE `transfer_month_docs` (
	`month` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transfer_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`updated_at` text NOT NULL
);
