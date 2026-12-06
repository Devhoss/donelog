-- The uploaded profile picture's version: a short hash of the stored JPEG.
-- Empty means "no picture" and the clients draw the initial letter instead.
-- The file itself lives next to the database in avatars/<user id>.jpg.
ALTER TABLE users ADD COLUMN avatar_hash TEXT NOT NULL DEFAULT '';
