ALTER TABLE `users` MODIFY COLUMN `role` enum('user','barber','staff','admin') NOT NULL DEFAULT 'user';--> statement-breakpoint
ALTER TABLE `users` ADD `phoneVerified` boolean DEFAULT false NOT NULL;