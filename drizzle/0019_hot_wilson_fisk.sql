CREATE TABLE `sd2_orders` (
	`key` text PRIMARY KEY NOT NULL,
	`import_id` text NOT NULL,
	`lookup_key` text NOT NULL,
	`filial` text NOT NULL,
	`serie` text NOT NULL,
	`numero` text NOT NULL,
	`pedido` text NOT NULL,
	`source_filename` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sd2_orders_import` ON `sd2_orders` (`import_id`);--> statement-breakpoint
CREATE INDEX `idx_sd2_orders_lookup` ON `sd2_orders` (`import_id`,`lookup_key`);