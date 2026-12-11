CREATE TABLE `email_verifications` (
	`email` varchar(320) NOT NULL,
	`name` varchar(160) NOT NULL,
	`phone` varchar(32) NOT NULL,
	`role` enum('user','barber','staff') NOT NULL,
	`codeHash` varchar(64) NOT NULL,
	`createdAt` bigint unsigned NOT NULL,
	`expiresAt` bigint unsigned NOT NULL,
	`attempts` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `email_verifications_email` PRIMARY KEY(`email`)
);
--> statement-breakpoint
ALTER TABLE `users` ADD `emailVerified` boolean DEFAULT false NOT NULL;