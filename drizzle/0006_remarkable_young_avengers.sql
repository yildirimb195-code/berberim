CREATE TABLE IF NOT EXISTS `barber_blocked_slots` (
	`id` int AUTO_INCREMENT NOT NULL,
	`barberId` int NOT NULL,
	`date` date NOT NULL,
	`time` varchar(5) NOT NULL,
	`reason` varchar(120) NOT NULL DEFAULT 'Mola',
	CONSTRAINT `barber_blocked_slots_id` PRIMARY KEY(`id`),
	CONSTRAINT `barber_blocked_slot_unique` UNIQUE(`barberId`,`date`,`time`)
);
--> statement-breakpoint
ALTER TABLE `barbers` ADD `userId` int;--> statement-breakpoint
ALTER TABLE `barbers` ADD CONSTRAINT `barbers_userId_unique` UNIQUE(`userId`);--> statement-breakpoint
ALTER TABLE `barber_blocked_slots` ADD CONSTRAINT `barber_blocked_slots_barberId_barbers_id_fk` FOREIGN KEY (`barberId`) REFERENCES `barbers`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `barbers` ADD CONSTRAINT `barbers_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;