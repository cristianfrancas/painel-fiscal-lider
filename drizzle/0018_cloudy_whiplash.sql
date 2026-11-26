CREATE TABLE `series_r_line_chunks` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`line_count` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_series_r_line_chunks_month` ON `series_r_line_chunks` (`month`,`chunk_index`);--> statement-breakpoint
CREATE TABLE `series_r_periods` (
	`month` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`imported_at` text NOT NULL,
	`rows` integer NOT NULL
);
