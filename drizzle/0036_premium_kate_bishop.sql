CREATE TABLE `pricing_competitors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`website` text NOT NULL,
	`city` text DEFAULT '' NOT NULL,
	`state` text DEFAULT '' NOT NULL,
	`region` text DEFAULT '' NOT NULL,
	`segment` text DEFAULT '' NOT NULL,
	`channel` text DEFAULT 'varejo' NOT NULL,
	`zip_code` text DEFAULT '' NOT NULL,
	`branch_codes` text DEFAULT '[]' NOT NULL,
	`frequency` text DEFAULT 'manual' NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pricing_price_observations` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`price_cents` integer,
	`currency` text DEFAULT 'BRL' NOT NULL,
	`product_name` text,
	`availability` text,
	`status` text NOT NULL,
	`message` text,
	`source_url` text NOT NULL,
	`observed_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_pricing_observations_link_date` ON `pricing_price_observations` (`link_id`,`observed_at`);--> statement-breakpoint
CREATE TABLE `pricing_product_links` (
	`id` text PRIMARY KEY NOT NULL,
	`competitor_id` text NOT NULL,
	`branch` text NOT NULL,
	`product_code` text NOT NULL,
	`product_url` text NOT NULL,
	`classification` text DEFAULT 'pendente' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_pricing_links_product` ON `pricing_product_links` (`branch`,`product_code`);
--> statement-breakpoint
INSERT INTO `pricing_competitors` (`id`,`name`,`website`,`city`,`state`,`region`,`segment`,`channel`,`zip_code`,`branch_codes`,`frequency`,`active`,`created_at`,`updated_at`,`updated_by`)
VALUES ('8505a03d-33a9-4d12-8292-0c00e3c564ba','Espaço Smart','https://www.espacosmart.com.br','','','Brasil','Construção a seco','varejo','','["0101","0102","0103","0104","0105","0106","0107","0108","0109","0110","0111","0112"]','manual',1,datetime('now'),datetime('now'),'cadastro inicial');
