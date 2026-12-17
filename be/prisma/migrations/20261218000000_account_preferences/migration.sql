-- AlterTable
ALTER TABLE `account`
  ADD COLUMN `profile_mascot` VARCHAR(64) NULL,
  ADD COLUMN `notice_acknowledged` BOOLEAN NOT NULL DEFAULT false;
