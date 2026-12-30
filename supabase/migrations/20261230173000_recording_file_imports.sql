-- ========================================
-- Migration: let the recordings bucket take audio files and longer playback copies
-- Date: 2026-12-30
-- ========================================
-- Uploaded files arrive as application/octet-stream parts and are removed once converted.
-- 10 MB also refused the one seekable copy of any phone recording past about 21 minutes.
UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = ARRAY['audio/webm', 'audio/ogg', 'audio/mp4', 'application/octet-stream']
WHERE id = 'meeting-recordings';
