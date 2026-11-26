CREATE TABLE `sped_results` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`filial` text NOT NULL,
	`payable` integer NOT NULL,
	`credit` integer NOT NULL,
	`cnpj` text NOT NULL,
	`filename` text NOT NULL,
	`imported_at` text NOT NULL,
	`imported_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_sped_results_month` ON `sped_results` (`month`,`filial`);