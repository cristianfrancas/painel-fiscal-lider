CREATE TABLE `agenda_periods` (
	`month` text PRIMARY KEY NOT NULL,
	`closed_at` text NOT NULL,
	`closed_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `agenda_steps` (
	`key` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`filial` text NOT NULL,
	`apuracao_at` text,
	`guide_at` text,
	`finance_at` text
);
--> statement-breakpoint
CREATE INDEX `idx_agenda_steps_month` ON `agenda_steps` (`month`,`filial`);--> statement-breakpoint
CREATE TABLE `nfe_keys` (
	`key` text PRIMARY KEY NOT NULL,
	`filial` text NOT NULL,
	`serie` text NOT NULL,
	`numero` text NOT NULL,
	`chave` text NOT NULL,
	`source_filename` text NOT NULL,
	`updated_at` text NOT NULL
);
