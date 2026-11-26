CREATE TABLE `parcelamento_month_closures` (
	`month` text PRIMARY KEY NOT NULL,
	`closed_at` text NOT NULL,
	`closed_by` text NOT NULL,
	`next_month` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `parcelamentos` ADD `source` text DEFAULT 'cadastro' NOT NULL;