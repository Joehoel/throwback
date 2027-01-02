ALTER TABLE photo_catalogs ADD COLUMN scan_page INTEGER NOT NULL DEFAULT 0 CHECK (scan_page >= 0);
ALTER TABLE catalog_photos ADD COLUMN listed_on INTEGER NOT NULL DEFAULT 1 CHECK (listed_on >= 1);

CREATE INDEX catalog_page ON catalog_photos(catalog_id, listed_on, pending);

UPDATE catalog_photos SET pending = 1
WHERE catalog_id IN (SELECT id FROM photo_catalogs WHERE mode = 'full' AND phase = 'scanning')
  AND (catalog_id, photo_key) NOT IN (
    SELECT p.catalog_id, j.value FROM photo_scan_pages p CROSS JOIN json_each(p.photo_keys) j
  );

UPDATE photo_catalogs
SET pending_count = (SELECT count(*) FROM catalog_photos WHERE catalog_id = photo_catalogs.id AND pending = 0),
    scan_page = 1
WHERE mode = 'full' AND phase <> 'idle';
