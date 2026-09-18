CREATE TABLE `fiscal_balances` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`filial` text NOT NULL,
	`amount` integer NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_fiscal_balances_month` ON `fiscal_balances` (`month`);--> statement-breakpoint
CREATE TABLE `fiscal_periods` (
	`month` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`imported_at` text NOT NULL,
	`rows` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `fiscal_summaries` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`filial` text NOT NULL,
	`direction` text NOT NULL,
	`cfop` text NOT NULL,
	`lines` integer NOT NULL,
	`accounting` integer NOT NULL,
	`icms_base` integer NOT NULL,
	`icms` integer NOT NULL,
	`icms_exempt` integer NOT NULL,
	`icms_other` integer NOT NULL,
	`icms_complement` integer NOT NULL,
	`ipi_base` integer NOT NULL,
	`ipi` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_fiscal_summaries_month` ON `fiscal_summaries` (`month`);