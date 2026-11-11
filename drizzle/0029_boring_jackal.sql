CREATE TABLE `cancellation_exclusions` (
	`key` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`excluded_at` text NOT NULL,
	`excluded_by` text NOT NULL
);
