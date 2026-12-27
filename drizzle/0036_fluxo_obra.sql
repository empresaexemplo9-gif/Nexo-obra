CREATE TABLE `inspections` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`project_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`task_id` text,
	`record_json` text NOT NULL,
	`author_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`resolution_json` text,
	`closed_at` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `site_diary_entries`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_inspections_project` ON `inspections` (`organization_id`,`project_id`,`entry_id`);--> statement-breakpoint
CREATE TABLE `proposal_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`proposal_id` text NOT NULL,
	`snapshot_json` text NOT NULL,
	`author_name` text NOT NULL,
	`saved_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`proposal_id`) REFERENCES `proposals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_proposal_revisions` ON `proposal_revisions` (`organization_id`,`proposal_id`,`saved_at`);--> statement-breakpoint
CREATE TABLE `supplier_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`request_id` text NOT NULL,
	`supplier_id` text NOT NULL,
	`number` text NOT NULL,
	`data_json` text NOT NULL,
	`author_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`void_reason` text,
	`void_by` text,
	`void_at` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `purchase_requests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_invoice_active` ON `supplier_invoices` (`organization_id`,`supplier_id`,`number`) WHERE void_at IS NULL;--> statement-breakpoint
CREATE INDEX `idx_invoice_request` ON `supplier_invoices` (`organization_id`,`request_id`);--> statement-breakpoint
ALTER TABLE `budget_items` ADD `layout_id` text;--> statement-breakpoint
ALTER TABLE `budget_items` ADD `room_id` text;--> statement-breakpoint
ALTER TABLE `budget_items` ADD `takeoff_json` text;--> statement-breakpoint
ALTER TABLE `budget_items` ADD `product_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `uidx_budget_room` ON `budget_items` (`budget_version_id`,`layout_id`,`room_id`,`cost_type`);--> statement-breakpoint
ALTER TABLE `purchase_request_items` ADD `budget_item_id` text;