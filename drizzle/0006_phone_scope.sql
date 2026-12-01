ALTER TABLE `phone_grants` ADD COLUMN `scope` text NOT NULL DEFAULT 'read' CHECK (`scope` IN ('read', 'full'));
