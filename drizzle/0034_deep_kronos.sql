CREATE TABLE `crm_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`opportunity_id` text,
	`client_id` text,
	`kind` text NOT NULL,
	`summary` text NOT NULL,
	`occurred_at` text NOT NULL,
	`author_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opportunity_id`) REFERENCES `crm_opportunities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_crm_activities_opportunity` ON `crm_activities` (`opportunity_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `idx_crm_activities_org_client` ON `crm_activities` (`organization_id`,`client_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `project_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text NOT NULL,
	`stage_id` text NOT NULL,
	`measured_on` text NOT NULL,
	`percent` real NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`client_key` text NOT NULL,
	`author_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stage_id`) REFERENCES `project_stages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_project_measurements_stage` ON `project_measurements` (`stage_id`,`measured_on`);--> statement-breakpoint
CREATE INDEX `idx_project_measurements_org_project` ON `project_measurements` (`organization_id`,`project_id`,`measured_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_project_measurements_org_key` ON `project_measurements` (`organization_id`,`client_key`);--> statement-breakpoint
CREATE TABLE `project_stages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'stage' NOT NULL,
	`planned_start` text,
	`planned_end` text,
	`planned_cents` integer DEFAULT 0 NOT NULL,
	`budget_item_id` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_project_stages_org_project` ON `project_stages` (`organization_id`,`project_id`,`position`);--> statement-breakpoint
ALTER TABLE `budget_items` ADD `kind` text DEFAULT 'item' NOT NULL;--> statement-breakpoint
ALTER TABLE `budget_items` ADD `cost_type` text DEFAULT 'servico' NOT NULL;--> statement-breakpoint
ALTER TABLE `budget_items` ADD `calc_memory` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `budget_versions` ADD `bdi_breakdown_json` text;--> statement-breakpoint
ALTER TABLE `crm_opportunities` ADD `source` text DEFAULT '' NOT NULL;