CREATE TABLE `phone_grants` (
 `id` text PRIMARY KEY NOT NULL,
 `owner` text NOT NULL,
 `actor` text NOT NULL,
 `token_hash` text NOT NULL UNIQUE,
 `identity_hash` text NOT NULL,
 `created_at` integer NOT NULL,
 `expires_at` integer NOT NULL,
 `revoked_at` integer
);
--> statement-breakpoint
CREATE INDEX `phone_grants_owner` ON `phone_grants` (`owner`);
