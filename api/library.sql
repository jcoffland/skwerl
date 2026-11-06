-- The library on the server (see docs/Storage.md, The server), beside JmpAPI's
-- account tables in the same database.  Loaded by api/db.sh, which drops the
-- routines first: tables are made if missing, routines made again.

CREATE TABLE IF NOT EXISTS blobs (
  hash    CHAR(64) PRIMARY KEY,
  size    BIGINT UNSIGNED NOT NULL,
  s3key   VARCHAR(160) NOT NULL,         -- the first upload of these bytes
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  unheld  TIMESTAMP NULL DEFAULT NULL    -- since when no one has (api/sweep.js)
);
ALTER TABLE blobs ADD COLUMN IF NOT EXISTS
  unheld TIMESTAMP NULL DEFAULT NULL;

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

-- A project shared by link, one per project: the code is the link
CREATE TABLE IF NOT EXISTS shares (
  code    VARCHAR(16) PRIMARY KEY,
  uid     INT NOT NULL,
  asset   CHAR(36) NOT NULL UNIQUE,
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (asset) REFERENCES assets(id) ON DELETE CASCADE
);

-- Each publish of one: the project's bytes, and every asset it needs pinned
-- (see docs/Storage.md, Sharing) -- `[{id, kind, path, hash}]`
CREATE TABLE IF NOT EXISTS snapshots (
  share     VARCHAR(16) NOT NULL,
  published BIGINT UNSIGNED NOT NULL,    -- ms
  hash      CHAR(64) NOT NULL,
  manifest  JSON NOT NULL,
  PRIMARY KEY (share, published),
  FOREIGN KEY (share) REFERENCES shares(code) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

-- The bytes a share needs: what anyone with its link may read, and what its
-- publisher holds while it is shared, whatever becomes of the assets
CREATE TABLE IF NOT EXISTS pins (
  share   VARCHAR(16) NOT NULL,
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (share, hash),
  FOREIGN KEY (share) REFERENCES shares(code) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

-- A remix's hold on what it uses of someone else's (see docs/Storage.md,
-- Sharing): the remixer's, through the project it made, at the save the share
-- pinned -- and whole without the asset, which its owner may delete
CREATE TABLE IF NOT EXISTS refs (
  uid     INT NOT NULL,
  project CHAR(36) NOT NULL,
  asset   CHAR(36) NOT NULL,
  kind    VARCHAR(16) NOT NULL,
  path    VARCHAR(1024),
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (uid, project, asset),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (project) REFERENCES assets(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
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


-- What an account uses: a save of its own, a share's pin, a remix's ref
CREATE FUNCTION Uses(_uid INT, _hash CHAR(64)) RETURNS BOOLEAN READS SQL DATA
  RETURN EXISTS (SELECT 1 FROM versions v JOIN assets a ON a.id = v.asset
      WHERE a.uid = _uid AND v.hash = _hash)
    OR EXISTS (SELECT 1 FROM pins p JOIN shares s ON s.code = p.share
      WHERE s.uid = _uid AND p.hash = _hash)
    OR EXISTS (SELECT 1 FROM refs WHERE uid = _uid AND hash = _hash) //


-- The account's hold let go of bytes nothing of its uses (see api/sweep.js
-- for what becomes of them)
CREATE PROCEDURE HoldsTidy(IN _uid INT)
BEGIN
  DELETE FROM holds WHERE uid = _uid AND NOT Uses(_uid, hash);
END //


-- What an account holds, in bytes, against its quota: refused if `_more`
-- would not fit
CREATE PROCEDURE QuotaCheck(IN _uid INT, IN _more BIGINT UNSIGNED)
BEGIN
  DECLARE _quota BIGINT DEFAULT ConfigGetFunc('quota', 0);

  IF _quota AND _quota * 1048576 < _more + (SELECT IFNULL(SUM(b.size), 0)
      FROM holds h JOIN blobs b ON b.hash = h.hash WHERE h.uid = _uid) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Over quota';
  END IF;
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

    -- ...and a project, its remix's refs
    IF _deleted THEN
      DELETE FROM versions WHERE asset = _id;
      DELETE FROM refs WHERE uid = _uid AND project = _id;
      UPDATE assets SET head = NULL WHERE id = _id;
      CALL HoldsTidy(_uid);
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

  CALL AssetMine(_uid, _id);

  IF _held THEN
    CALL VersionAdd(_uid, _id, _kind, _path, _hash, _size, _saved, _meta);
  ELSE
    CALL QuotaCheck(_uid, _size);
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


-- What finishing an upload needs
CREATE PROCEDURE UploadGet(IN _uid INT, IN _upload CHAR(36))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM uploads WHERE id = _upload AND uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such upload';
  END IF;

  SELECT s3key `key`, hash, size, pieces FROM uploads WHERE id = _upload;
END //


-- The bytes verified (see api/sign.js finish): the blob is the first upload
-- of them, the account holds it, the version is added.  Whether they were
-- here already is decided here, with the blob's row locked, and not when the
-- upload began: the sweep may have taken them since, and its delete waits on
-- this (see api/sweep.js).  -> {held, drop}, the key of a second copy to drop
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
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT asset, kind, path, hash, size, saved, meta, s3key
    INTO _id, _kind, _path, _hash, _size, _saved, _meta, _key
    FROM uploads WHERE id = _upload AND uid = _uid;

  IF _id IS NULL THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such upload';
  END IF;

  START TRANSACTION;
  INSERT IGNORE INTO blobs (hash, size, s3key) VALUES (_hash, _size, _key);
  SET @dup = ROW_COUNT() = 0;
  INSERT IGNORE INTO holds (uid, hash) VALUES (_uid, _hash);
  CALL VersionAdd(_uid, _id, _kind, _path, _hash, _size, _saved, _meta);
  DELETE FROM uploads WHERE id = _upload;
  COMMIT;

  SELECT TRUE held, IF(@dup, _key, '') `drop`;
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



-- A project published: its bytes and those of everything in the manifest,
-- every one held by the account, kept as a snapshot under the project's code
-- -- a new one the first time.  -> {code}
CREATE PROCEDURE SharePublish(IN _uid INT, IN _asset CHAR(36),
  IN _hash CHAR(64), IN _manifest JSON)
BEGIN
  DECLARE _code VARCHAR(16);

  IF NOT EXISTS (SELECT 1 FROM assets WHERE id = _asset AND uid = _uid
      AND kind = 'project' AND NOT deleted) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not your project';
  END IF;

  IF NOT JSON_VALID(_manifest) OR JSON_TYPE(_manifest) <> 'ARRAY' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Bad manifest';
  END IF;

  CREATE TEMPORARY TABLE IF NOT EXISTS needs (hash CHAR(64) PRIMARY KEY);
  DELETE FROM needs;
  INSERT IGNORE INTO needs VALUES (_hash);
  INSERT IGNORE INTO needs SELECT hash FROM JSON_TABLE(_manifest, '$[*]'
    COLUMNS (hash CHAR(64) PATH '$.hash')) t;

  IF EXISTS (SELECT 1 FROM needs n LEFT JOIN holds h ON h.uid = _uid
      AND h.hash = n.hash WHERE h.hash IS NULL) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not all of it is synced';
  END IF;

  SELECT code INTO _code FROM shares WHERE asset = _asset;

  WHILE _code IS NULL DO
    SET _code = Base62(RANDOM_BYTES(8));
    IF EXISTS (SELECT 1 FROM shares WHERE code = _code) THEN
      SET _code = NULL;
    ELSE
      INSERT INTO shares (code, uid, asset) VALUES (_code, _uid, _asset);
    END IF;
  END WHILE;

  INSERT INTO snapshots (share, published, hash, manifest)
    VALUES (_code, UNIX_TIMESTAMP(NOW(3)) * 1000, _hash, _manifest);
  INSERT IGNORE INTO pins SELECT _code, hash FROM needs;
  DROP TEMPORARY TABLE needs;

  SELECT _code code;
END //


-- Bytes as a link's code: 62 letters and digits, about 5.95 bits a letter
CREATE FUNCTION Base62(_bytes VARBINARY(32)) RETURNS VARCHAR(64) DETERMINISTIC
BEGIN
  DECLARE _abc CHAR(62) DEFAULT
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  DECLARE _out VARCHAR(64) DEFAULT '';
  DECLARE _i INT DEFAULT 1;

  WHILE _i <= LENGTH(_bytes) DO
    SET _out = CONCAT(_out, SUBSTRING(_abc,
      ASCII(SUBSTRING(_bytes, _i, 1)) % 62 + 1, 1));
    SET _i = _i + 1;
  END WHILE;

  RETURN _out;
END //


-- What a link shows, signed in or not: its newest snapshot, the project's
-- name and who published it
CREATE PROCEDURE ShareGet(IN _code VARCHAR(16))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shares WHERE code = _code) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such share';
  END IF;

  SELECT s.code, a.path, u.name `by`, n.published, n.hash, n.manifest
    FROM shares s
    JOIN assets a ON a.id = s.asset
    JOIN users u ON u.id = s.uid
    JOIN snapshots n ON n.share = s.code
    WHERE s.code = _code ORDER BY n.published DESC LIMIT 1;
END //


-- The account's shares, newest publish first
CREATE PROCEDURE SharesMine(IN _uid INT)
BEGIN
  SELECT s.code, s.asset, MAX(n.published) published
    FROM shares s JOIN snapshots n ON n.share = s.code
    WHERE s.uid = _uid GROUP BY s.code, s.asset ORDER BY published DESC;
END //


-- Where bytes a share needs are, to be read by anyone with its link
CREATE PROCEDURE ShareBlob(IN _code VARCHAR(16), IN _hash CHAR(64))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pins WHERE share = _code AND hash = _hash) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such blob';
  END IF;

  SELECT s3key `key` FROM blobs WHERE hash = _hash;
END //


-- A share remixed: the newest snapshot's project made the account's own,
-- `_path` in its library, and a ref on everything it uses -- held, so room for
-- all of it is needed first.  Nothing is uploaded: a remix starts as the very
-- bytes it was shared as.  -> {id}, the new project's
CREATE PROCEDURE ShareRemix(IN _uid INT, IN _code VARCHAR(16),
  IN _path VARCHAR(1024))
BEGIN
  DECLARE _id CHAR(36) DEFAULT UUID();
  DECLARE _hash CHAR(64);
  DECLARE _manifest JSON;
  DECLARE _published BIGINT UNSIGNED;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT hash, manifest, published INTO _hash, _manifest, _published
    FROM snapshots WHERE share = _code ORDER BY published DESC LIMIT 1;

  IF _hash IS NULL THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such share';
  END IF;

  START TRANSACTION;

  CREATE TEMPORARY TABLE IF NOT EXISTS taken (asset CHAR(36) PRIMARY KEY,
    kind VARCHAR(16), path VARCHAR(1024), hash CHAR(64));
  DELETE FROM taken;
  INSERT IGNORE INTO taken SELECT * FROM JSON_TABLE(_manifest, '$[*]'
    COLUMNS (asset CHAR(36) PATH '$.id', kind VARCHAR(16) PATH '$.kind',
      path VARCHAR(1024) PATH '$.path', hash CHAR(64) PATH '$.hash')) t;

  CALL QuotaCheck(_uid, (SELECT IFNULL(SUM(b.size), 0) FROM blobs b
    WHERE (b.hash = _hash OR b.hash IN (SELECT hash FROM taken))
      AND b.hash NOT IN (SELECT hash FROM holds WHERE uid = _uid)));

  INSERT IGNORE INTO holds (uid, hash) VALUES (_uid, _hash);
  INSERT IGNORE INTO holds (uid, hash) SELECT _uid, hash FROM taken;

  CALL VersionAdd(_uid, _id, 'project', _path, _hash,
    (SELECT size FROM blobs WHERE hash = _hash), _published,
    JSON_OBJECT('from', _code));

  INSERT INTO refs (uid, project, asset, kind, path, hash)
    SELECT _uid, _id, asset, kind, path, hash FROM taken;

  DROP TEMPORARY TABLE taken;
  COMMIT;

  SELECT _id id;
END //


-- The account's refs, each through its project: what its remixes read
CREATE PROCEDURE RefsMine(IN _uid INT)
BEGIN
  SELECT r.project, r.asset id, r.kind, r.path, r.hash, b.size
    FROM refs r JOIN blobs b ON b.hash = r.hash WHERE r.uid = _uid;
END //


-- What the account holds against its quota, and each remix: what its refs
-- come to, and what deleting it would free -- bytes nothing else of the
-- account's uses
CREATE PROCEDURE UsageOf(IN _uid INT)
BEGIN
  SELECT ConfigGetFunc('quota', 0) * 1048576 quota,
    (SELECT IFNULL(SUM(b.size), 0) FROM holds h JOIN blobs b
      ON b.hash = h.hash WHERE h.uid = _uid) used;

  SELECT r.project, a.path,
      SUM(b.size) size,
      SUM(IF(EXISTS (SELECT 1 FROM refs o WHERE o.uid = _uid
          AND o.hash = r.hash AND o.project <> r.project)
        OR EXISTS (SELECT 1 FROM versions v JOIN assets x ON x.id = v.asset
          WHERE x.uid = _uid AND v.hash = r.hash)
        OR EXISTS (SELECT 1 FROM pins p JOIN shares s ON s.code = p.share
          WHERE s.uid = _uid AND p.hash = r.hash), 0, b.size)) frees
    FROM refs r JOIN blobs b ON b.hash = r.hash
    JOIN assets a ON a.id = r.project
    WHERE r.uid = _uid GROUP BY r.project, a.path;
END //


-- A share taken down, its snapshots with it, and the account's hold on bytes
-- only it needed
CREATE PROCEDURE ShareDrop(IN _uid INT, IN _code VARCHAR(16))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shares WHERE code = _code AND uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such share';
  END IF;

  DELETE FROM shares WHERE code = _code;
  CALL HoldsTidy(_uid);
END //


DELIMITER ;
