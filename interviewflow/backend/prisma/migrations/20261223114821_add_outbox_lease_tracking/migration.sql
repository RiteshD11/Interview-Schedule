-- AlterTable
ALTER TABLE `outbox_events` ADD COLUMN `claimedAt` DATETIME(3) NULL,
    ADD COLUMN `leaseExpiresAt` DATETIME(3) NULL,
    ADD COLUMN `workerId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `outbox_events_status_leaseExpiresAt_idx` ON `outbox_events`(`status`, `leaseExpiresAt`);
