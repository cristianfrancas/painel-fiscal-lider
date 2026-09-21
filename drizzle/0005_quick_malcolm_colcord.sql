CREATE TABLE `fiscal_line_chunks` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`line_count` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_fiscal_line_chunks_month` ON `fiscal_line_chunks` (`month`,`chunk_index`);
--> statement-breakpoint
PRAGMA optimize;
