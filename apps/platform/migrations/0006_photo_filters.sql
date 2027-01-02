ALTER TABLE photos ADD COLUMN metadata TEXT GENERATED ALWAYS AS (
  CASE WHEN correction IS NULL OR needs_review = 1 THEN original
       ELSE json_patch(original, correction) END
) VIRTUAL;

ALTER TABLE photos ADD COLUMN missing_title INTEGER
  GENERATED ALWAYS AS (json_extract(metadata, '$.title') IS NULL) VIRTUAL;
ALTER TABLE photos ADD COLUMN missing_location INTEGER
  GENERATED ALWAYS AS (json_extract(metadata, '$.location') IS NULL) VIRTUAL;
ALTER TABLE photos ADD COLUMN missing_orientation INTEGER
  GENERATED ALWAYS AS (json_extract(metadata, '$.orientation') IS NULL) VIRTUAL;

CREATE INDEX photos_missing_title ON photos(source_id, captured_at, id) WHERE missing_title = 1;
CREATE INDEX photos_missing_location ON photos(source_id, captured_at, id) WHERE missing_location = 1;
CREATE INDEX photos_missing_orientation ON photos(source_id, captured_at, id) WHERE missing_orientation = 1;

DROP VIEW library_photos;
CREATE VIEW library_photos AS
  SELECT p.*, s.account_id, s.provider, s.connection_id, s.collection_id, c.id AS catalog_id
  FROM connected_sources s
  JOIN photo_catalogs c ON c.connection_id = s.connection_id AND c.collection_id = s.collection_id
  JOIN photos p ON p.source_id = s.source_id
  WHERE EXISTS (SELECT 1 FROM catalog_photos m WHERE m.catalog_id = c.id AND m.photo_key = p.photo_key LIMIT 1);
