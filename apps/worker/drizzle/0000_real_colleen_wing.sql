CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_id` text NOT NULL,
	`event_type` text NOT NULL,
	`actor` text NOT NULL,
	`summary` text NOT NULL,
	`details_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `carrier_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`invoice_number` text NOT NULL,
	`carrier_name` text NOT NULL,
	`order_reference` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`fiber_payment_request` text,
	`match_status` text NOT NULL,
	`mismatch_reasons_json` text NOT NULL,
	`approved` integer DEFAULT 0 NOT NULL,
	`approved_by` text,
	`approved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `carrier_invoices_shipment_id_unique` ON `carrier_invoices` (`shipment_id`);--> statement-breakpoint
CREATE TABLE `delivery_proofs` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`cmr_number` text NOT NULL,
	`delivered_at` text NOT NULL,
	`signed_by` text NOT NULL,
	`document_hash` text,
	`notes` text,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `delivery_proofs_shipment_id_unique` ON `delivery_proofs` (`shipment_id`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`invoice_id` text NOT NULL,
	`mode` text NOT NULL,
	`commercial_amount_cents` integer NOT NULL,
	`commercial_currency` text NOT NULL,
	`settlement_asset_label` text NOT NULL,
	`settlement_amount_shannons` text NOT NULL,
	`status` text NOT NULL,
	`fiber_payment_hash` text,
	`fiber_payment_preimage` text,
	`fiber_invoice_address` text,
	`fiber_fee_shannons` text,
	`failure_code` text,
	`failure_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`settled_at` text,
	`reconciled_at` text,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `carrier_invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_one_active_payment_per_shipment` ON `payments` (`shipment_id`) WHERE "payments"."status" IN ('RESERVED', 'IN_FLIGHT', 'UNCERTAIN', 'SUCCEEDED');--> statement-breakpoint
CREATE TABLE `shipments` (
	`id` text PRIMARY KEY NOT NULL,
	`reference` text NOT NULL,
	`forwarder_name` text NOT NULL,
	`carrier_name` text NOT NULL,
	`carrier_country` text NOT NULL,
	`origin` text NOT NULL,
	`destination` text NOT NULL,
	`agreed_amount_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`settlement_amount_shannons` text NOT NULL,
	`eur_to_test_ckb_rate` text NOT NULL,
	`carrier_fiber_pubkey` text,
	`status` text NOT NULL,
	`dispute_reason` text,
	`disputed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shipments_reference_unique` ON `shipments` (`reference`);--> statement-breakpoint
CREATE TABLE `simulated_fiber_payments` (
	`payment_hash` text PRIMARY KEY NOT NULL,
	`payment_preimage` text NOT NULL,
	`amount_shannons` text NOT NULL,
	`status` text NOT NULL,
	`resolved_status` text NOT NULL,
	`fee_shannons` text NOT NULL,
	`failed_error` text,
	`created_at` text NOT NULL
);
