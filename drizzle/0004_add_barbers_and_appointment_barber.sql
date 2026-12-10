CREATE TABLE `barbers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`shopId` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`title` varchar(120),
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `barbers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `appointments` ADD `barberId` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `barberName` varchar(160);--> statement-breakpoint
ALTER TABLE `barbers` ADD CONSTRAINT `barbers_shopId_shops_id_fk` FOREIGN KEY (`shopId`) REFERENCES `shops`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_barberId_barbers_id_fk` FOREIGN KEY (`barberId`) REFERENCES `barbers`(`id`) ON DELETE set null ON UPDATE no action;