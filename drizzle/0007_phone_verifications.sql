CREATE TABLE IF NOT EXISTS `phone_verifications` (
	`phone` varchar(32) NOT NULL,
	`name` varchar(160) NOT NULL,
	`originalPhone` varchar(32) NOT NULL,
	`role` enum('user','barber','staff') NOT NULL,
	`userId` int,
	`codeHash` varchar(64) NOT NULL,
	`createdAt` bigint unsigned NOT NULL,
	`expiresAt` bigint unsigned NOT NULL,
	`attempts` int unsigned NOT NULL DEFAULT 0,
	CONSTRAINT `phone_verifications_phone` PRIMARY KEY(`phone`)
);
