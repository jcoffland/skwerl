-- The library on the server (see docs/Storage.md, The server), beside JmpAPI's
-- account tables in the same database.  Loaded by api/db.sh, which drops the
-- routines first: tables are made if missing, routines made again.

CREATE TABLE IF NOT EXISTS blobs (
  hash    CHAR(64) PRIMARY KEY,
  size    BIGINT UNSIGNED NOT NULL,
  s3key   VARCHAR(160) NOT NULL,         -- the first upload of these bytes
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- What an account holds, which is what it may read and what its quota counts
CREATE TABLE IF NOT EXISTS holds (
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (uid, hash),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

CREATE TABLE IF NOT EXISTS assets (
  id      CHAR(36) PRIMARY KEY,
  uid     INT NOT NULL,
  kind    VARCHAR(16) NOT NULL,
  path    VARCHAR(1024),
  head    CHAR(64),                      -- the latest version's
  deleted BOOLEAN NOT NULL DEFAULT FALSE,
  rev     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY (uid, rev),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);

-- Every save, kept; the head is the one saved last (last write wins, the
-- loser kept -- Joseph, 2026-11-05)
CREATE TABLE IF NOT EXISTS versions (
  asset   CHAR(36) NOT NULL,
  saved   BIGINT UNSIGNED NOT NULL,      -- ms
  hash    CHAR(64) NOT NULL,
  size    BIGINT UNSIGNED NOT NULL,
  meta    JSON,
  PRIMARY KEY (asset, saved),
  FOREIGN KEY (asset) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

-- A version whose bytes are on their way, and where to
CREATE TABLE IF NOT EXISTS uploads (
  id       CHAR(36) PRIMARY KEY,
  uid      INT NOT NULL,
  asset    CHAR(36) NOT NULL,
  kind     VARCHAR(16) NOT NULL,
  path     VARCHAR(1024),
  hash     CHAR(64) NOT NULL,
  size     BIGINT UNSIGNED NOT NULL,
  saved    BIGINT UNSIGNED NOT NULL,
  meta     JSON,
  pieces   MEDIUMTEXT NOT NULL,
  s3key    VARCHAR(160) NOT NULL,         -- a key of its own, never the hash
  created  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);

-- An account's change counter: every change to one of its assets is a rev,
-- which is what a device pulls since (see docs/Storage.md, Sync)
CREATE TABLE IF NOT EXISTS revs (
  uid     INT PRIMARY KEY,
  rev     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);


INSERT INTO config (name, value, type, help) VALUES
  ('quota', 10240, 'number', 'Megabytes an account may hold, zero for no limit')
  ON DUPLICATE KEY UPDATE name = name;


DELIMITER //


CREATE PROCEDURE AssetMine(IN _uid INT, IN _id CHAR(36))
BEGIN
  IF EXISTS (SELECT 1 FROM assets WHERE id = _id AND uid <> _uid) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not your asset';
  END IF;
END //


-- A version of an asset whose bytes the account holds, recorded, and the
-- asset's head and rev moved on
CREATE PROCEDURE VersionAdd(IN _uid INT, IN _id CHAR(36),
  IN _kind VARCHAR(16), IN _path VARCHAR(1024), IN _hash CHAR(64),
  IN _size BIGINT UNSIGNED, IN _saved BIGINT UNSIGNED, IN _meta JSON)
BEGIN
  CALL AssetMine(_uid, _id);

  INSERT INTO revs (uid, rev) VALUES (_uid, 1)
    ON DUPLICATE KEY UPDATE rev = rev + 1;
  SELECT rev INTO @rev FROM revs WHERE uid = _uid;

  -- A save brings a deleted asset back
  INSERT INTO assets (id, uid, kind, path, rev)
    VALUES (_id, _uid, _kind, _path, @rev)
    ON DUPLICATE KEY UPDATE path = _path, rev = @rev, deleted = FALSE;

  INSERT IGNORE INTO versions (asset, saved, hash, size, meta)
    VALUES (_id, _saved, _hash, _size, _meta);

  UPDATE assets SET head = (SELECT hash FROM versions WHERE asset = _id
    ORDER BY saved DESC LIMIT 1) WHERE id = _id;
END //


-- An asset moved, renamed or deleted, with no save of its own: where it is
-- now, or that it is gone.  Deleted, its saves go with it, and so does the
-- account's hold on bytes nothing else of its uses -- which is what frees its
-- quota.  One never saved here is nothing to do.
CREATE PROCEDURE AssetSet(IN _uid INT, IN _id CHAR(36), IN _path VARCHAR(1024),
  IN _deleted BOOLEAN)
BEGIN
  CALL AssetMine(_uid, _id);

  IF EXISTS (SELECT 1 FROM assets WHERE id = _id) THEN
    INSERT INTO revs (uid, rev) VALUES (_uid, 1)
      ON DUPLICATE KEY UPDATE rev = rev + 1;
    SELECT rev INTO @rev FROM revs WHERE uid = _uid;

    UPDATE assets SET path = _path, deleted = _deleted, rev = @rev
      WHERE id = _id;

    IF _deleted THEN
      DELETE FROM versions WHERE asset = _id;
      UPDATE assets SET head = NULL WHERE id = _id;
      DELETE FROM holds WHERE uid = _uid AND hash NOT IN (SELECT v.hash
        FROM versions v JOIN assets a ON a.id = v.asset WHERE a.uid = _uid);
    END IF;
  END IF;
END //


-- A version on its way.  One whose bytes the account holds already is added
-- here and then; one it does not is an upload, whoever else holds them -- the
-- client is never told the difference (see api/sign.js).  Over quota is
-- refused before anything is uploaded.
CREATE PROCEDURE VersionBegin(IN _uid INT, IN _id CHAR(36),
  IN _kind VARCHAR(16), IN _path VARCHAR(1024), IN _hash CHAR(64),
  IN _size BIGINT UNSIGNED, IN _saved BIGINT UNSIGNED, IN _meta JSON)
BEGIN
  DECLARE _held BOOLEAN DEFAULT EXISTS
    (SELECT 1 FROM holds WHERE uid = _uid AND hash = _hash);
  DECLARE _quota BIGINT DEFAULT ConfigGetFunc('quota', 0);

  CALL AssetMine(_uid, _id);

  IF _held THEN
    CALL VersionAdd(_uid, _id, _kind, _path, _hash, _size, _saved, _meta);

  ELSEIF _quota AND _quota * 1048576 < _size + (SELECT IFNULL(SUM(b.size), 0)
      FROM holds h JOIN blobs b ON b.hash = h.hash WHERE h.uid = _uid) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Over quota';
  END IF;

  SELECT _held held;
END //


-- An upload of a version, under an id and an S3 key of its own
CREATE PROCEDURE UploadAdd(IN _uid INT, IN _id CHAR(36), IN _kind VARCHAR(16),
  IN _path VARCHAR(1024), IN _hash CHAR(64), IN _size BIGINT UNSIGNED,
  IN _saved BIGINT UNSIGNED, IN _meta JSON, IN _pieces MEDIUMTEXT)
BEGIN
  DECLARE _upload CHAR(36) DEFAULT UUID();

  INSERT INTO uploads (id, uid, asset, kind, path, hash, size, saved, meta,
      pieces, s3key)
    VALUES (_upload, _uid, _id, _kind, _path, _hash, _size, _saved, _meta,
      _pieces, CONCAT('u/', _upload));

  SELECT _upload upload, CONCAT('u/', _upload) `key`;
END //


-- What finishing an upload needs, and whether the bytes are held already
CREATE PROCEDURE UploadGet(IN _uid INT, IN _upload CHAR(36))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM uploads WHERE id = _upload AND uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such upload';
  END IF;

  SELECT u.s3key `key`, u.hash, u.size, u.pieces,
      EXISTS (SELECT 1 FROM blobs b WHERE b.hash = u.hash) known
    FROM uploads u WHERE u.id = _upload;
END //


-- The bytes verified (see api/sign.js finish): the blob is the first upload
-- of them, the account holds it, the version is added
CREATE PROCEDURE UploadDone(IN _uid INT, IN _upload CHAR(36))
BEGIN
  DECLARE _id CHAR(36);
  DECLARE _kind VARCHAR(16);
  DECLARE _path VARCHAR(1024);
  DECLARE _hash CHAR(64);
  DECLARE _size BIGINT UNSIGNED;
  DECLARE _saved BIGINT UNSIGNED;
  DECLARE _meta JSON;
  DECLARE _key VARCHAR(160);

  SELECT asset, kind, path, hash, size, saved, meta, s3key
    INTO _id, _kind, _path, _hash, _size, _saved, _meta, _key
    FROM uploads WHERE id = _upload AND uid = _uid;

  IF _id IS NULL THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such upload';
  END IF;

  INSERT IGNORE INTO blobs (hash, size, s3key) VALUES (_hash, _size, _key);
  INSERT IGNORE INTO holds (uid, hash) VALUES (_uid, _hash);
  CALL VersionAdd(_uid, _id, _kind, _path, _hash, _size, _saved, _meta);
  DELETE FROM uploads WHERE id = _upload;

  SELECT TRUE held;
END //


-- What changed in the account past a rev: the rev it is at now, the assets,
-- and every save of each (see src/engine/sync.js pull)
CREATE PROCEDURE AssetsSince(IN _uid INT, IN _since BIGINT UNSIGNED)
BEGIN
  SELECT IFNULL((SELECT rev FROM revs WHERE uid = _uid), 0) rev;

  SELECT id, kind, path, head, deleted, rev FROM assets
    WHERE uid = _uid AND _since < rev;

  SELECT v.asset, v.saved, v.hash, v.size, v.meta FROM versions v
    JOIN assets a ON a.id = v.asset
    WHERE a.uid = _uid AND _since < a.rev;
END //


-- Where a blob the account holds is, to be read
CREATE PROCEDURE BlobGet(IN _uid INT, IN _hash CHAR(64))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM holds WHERE uid = _uid AND hash = _hash) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such blob';
  END IF;

  SELECT s3key `key` FROM blobs WHERE hash = _hash;
END //


DELIMITER ;
