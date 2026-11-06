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

-- Where an account keeps each document or blob: a document's versions hang
-- off its entry, a blob's hash is on it.  A deleted one is a tombstone, for
-- the other devices.
CREATE TABLE IF NOT EXISTS library (
  id      CHAR(36) PRIMARY KEY,
  uid     INT NOT NULL,
  path    VARCHAR(1024) NOT NULL,
  kind    VARCHAR(16) NOT NULL,
  hash    CHAR(64),                      -- a blob's
  head    CHAR(36),                      -- a document's latest version
  meta    JSON,
  deleted BOOLEAN NOT NULL DEFAULT FALSE,
  rev     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  KEY (uid, rev),
  KEY (hash),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

-- A document's saves, each immutable; thinned by api/sweep.js
CREATE TABLE IF NOT EXISTS versions (
  id      CHAR(36) PRIMARY KEY,
  entry   CHAR(36) NOT NULL,
  saved   BIGINT UNSIGNED NOT NULL,      -- ms
  json    LONGTEXT NOT NULL,
  KEY (entry, saved),
  FOREIGN KEY (entry) REFERENCES library(id) ON DELETE CASCADE
);

-- A project being worked on, undo and all, backed up: one a browser a project
CREATE TABLE IF NOT EXISTS scratch (
  id      CHAR(36) PRIMARY KEY,
  uid     INT NOT NULL,
  entry   CHAR(36),                      -- what it was opened from, if saved
  json    LONGTEXT NOT NULL,
  touched TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY (uid),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);

-- A project shared by link: a copy, the code its link
CREATE TABLE IF NOT EXISTS shares (
  code    VARCHAR(16) PRIMARY KEY,
  uid     INT NOT NULL,
  name    VARCHAR(1024) NOT NULL,
  json    LONGTEXT NOT NULL,
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY (uid),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);

-- A blob on its way, and where to
CREATE TABLE IF NOT EXISTS uploads (
  id      CHAR(36) PRIMARY KEY,
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  size    BIGINT UNSIGNED NOT NULL,
  pieces  MEDIUMTEXT NOT NULL,
  s3key   VARCHAR(160) NOT NULL,         -- a key of its own, never the hash
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);

-- An account's change counter: every change to its library is a rev, which
-- is what a device pulls since (see docs/Storage.md, Sync)
CREATE TABLE IF NOT EXISTS revs (
  uid     INT PRIMARY KEY,
  rev     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE
);


-- What holds a blob (see docs/Storage.md, The server).  Each row is written
-- from its source's blob table with the source, and goes with it by its key,
-- so nothing has to remember to let go.  An upload holds for the grace, until
-- something lists it (see api/sweep.js).
CREATE TABLE IF NOT EXISTS uploaded (
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  created TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (uid, hash),
  KEY (hash),
  FOREIGN KEY (uid) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

CREATE TABLE IF NOT EXISTS version_blobs (
  version CHAR(36) NOT NULL,
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (version, hash),
  KEY (uid, hash),
  KEY (hash),
  FOREIGN KEY (version) REFERENCES versions(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

CREATE TABLE IF NOT EXISTS scratch_blobs (
  scratch CHAR(36) NOT NULL,
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (scratch, hash),
  KEY (uid, hash),
  KEY (hash),
  FOREIGN KEY (scratch) REFERENCES scratch(id) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

CREATE TABLE IF NOT EXISTS share_blobs (
  share   VARCHAR(16) NOT NULL,
  uid     INT NOT NULL,
  hash    CHAR(64) NOT NULL,
  PRIMARY KEY (share, hash),
  KEY (uid, hash),
  KEY (hash),
  FOREIGN KEY (share) REFERENCES shares(code) ON DELETE CASCADE,
  FOREIGN KEY (hash) REFERENCES blobs(hash)
);

-- What an account holds: what it may read, and what its quota counts
CREATE OR REPLACE VIEW holds AS
  SELECT uid, hash FROM library WHERE hash IS NOT NULL
  UNION SELECT uid, hash FROM uploaded
  UNION SELECT uid, hash FROM version_blobs
  UNION SELECT uid, hash FROM scratch_blobs
  UNION SELECT uid, hash FROM share_blobs;


INSERT INTO config (name, value, type, help) VALUES
  ('quota', 10240, 'number', 'Megabytes an account may hold, zero for no limit'),
  ('keep', 10, 'number', 'Versions of a document never thinned, the newest')
  ON DUPLICATE KEY UPDATE name = name;


DELIMITER //


-- The account's next rev, in @rev
CREATE PROCEDURE RevNext(IN _uid INT)
BEGIN
  INSERT INTO revs (uid, rev) VALUES (_uid, 1)
    ON DUPLICATE KEY UPDATE rev = rev + 1;
  SELECT rev INTO @rev FROM revs WHERE uid = _uid;
END //


-- What an account holds, in bytes, against its quota: refused if `_more`
-- would not fit
CREATE PROCEDURE QuotaCheck(IN _uid INT, IN _more BIGINT UNSIGNED)
BEGIN
  DECLARE _quota BIGINT DEFAULT ConfigGetFunc('quota', 0);

  IF _quota AND _quota * 1048576 < _more + (SELECT IFNULL(SUM(size), 0)
      FROM blobs WHERE hash IN (SELECT hash FROM holds WHERE uid = _uid)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Over quota';
  END IF;
END //


-- The blob table of `_json` (see docs/Storage.md, The blob table) as the rows
-- of `listed`, every one held by the account or listed by the share `_share`.
-- What it is to take from the share must fit its quota.
CREATE PROCEDURE BlobsListed(IN _uid INT, IN _json LONGTEXT,
  IN _share VARCHAR(16))
BEGIN
  IF NOT JSON_VALID(_json) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not JSON';
  END IF;

  CREATE TEMPORARY TABLE IF NOT EXISTS listed (hash VARCHAR(80) PRIMARY KEY);
  DELETE FROM listed;
  INSERT INTO listed SELECT hash FROM JSON_TABLE(
    IFNULL(JSON_KEYS(_json, '$.blobs'), '[]'), '$[*]'
    COLUMNS (hash VARCHAR(80) PATH '$')) t;

  IF EXISTS (SELECT 1 FROM listed WHERE hash NOT REGEXP '^[0-9a-f]{64}$') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not a blob table';
  END IF;

  IF EXISTS (SELECT 1 FROM listed
      WHERE hash NOT IN (SELECT hash FROM holds WHERE uid = _uid)
        AND hash NOT IN (SELECT hash FROM share_blobs WHERE share = _share))
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Lists a blob not held';
  END IF;

  CALL QuotaCheck(_uid, (SELECT IFNULL(SUM(size), 0) FROM blobs
    WHERE hash IN (SELECT hash FROM listed)
      AND hash NOT IN (SELECT hash FROM holds WHERE uid = _uid)));
END //


CREATE PROCEDURE EntryMine(IN _uid INT, IN _id CHAR(36))
BEGIN
  IF EXISTS (SELECT 1 FROM library WHERE id = _id AND uid <> _uid) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not yours';
  END IF;
END //


-- An entry made, moved, renamed, its blob replaced or deleted: last write
-- wins.  A blob's must be held.  Deleted, its versions go, and with them
-- what they held.
CREATE PROCEDURE EntryPut(IN _uid INT, IN _id CHAR(36), IN _path VARCHAR(1024),
  IN _kind VARCHAR(16), IN _hash CHAR(64), IN _meta JSON, IN _deleted BOOLEAN)
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
  CALL EntryMine(_uid, _id);

  IF _hash <> '' AND NOT _deleted AND NOT EXISTS (SELECT 1 FROM holds
      WHERE uid = _uid AND hash = _hash) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not held';
  END IF;

  START TRANSACTION;
  CALL RevNext(_uid);

  INSERT INTO library (id, uid, path, kind, hash, meta, deleted, rev)
    VALUES (_id, _uid, _path, _kind, NULLIF(_hash, ''), _meta, _deleted, @rev)
    ON DUPLICATE KEY UPDATE path = _path, kind = _kind,
      hash = NULLIF(_hash, ''), meta = _meta, deleted = _deleted, rev = @rev;

  IF _deleted THEN
    UPDATE library SET hash = NULL, head = NULL WHERE id = _id;
    DELETE FROM versions WHERE entry = _id;
  END IF;
  COMMIT;
END //


-- A document saved: a version of the entry, which must be the account's and
-- not a blob's, its blob table held -- or listed by `_share`, a remix.  The
-- head is the latest saved.  The same version twice is nothing.
CREATE PROCEDURE VersionAdd(IN _uid INT, IN _entry CHAR(36),
  IN _id CHAR(36), IN _saved BIGINT UNSIGNED, IN _json LONGTEXT,
  IN _share VARCHAR(16))
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  IF NOT EXISTS (SELECT 1 FROM library WHERE id = _entry AND uid = _uid
      AND hash IS NULL AND NOT deleted) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such document';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM versions WHERE id = _id) THEN
    START TRANSACTION;
    CALL BlobsListed(_uid, _json, _share);
    INSERT INTO versions (id, entry, saved, json)
      VALUES (_id, _entry, _saved, _json);
    INSERT INTO version_blobs SELECT _id, _uid, hash FROM listed;

    CALL RevNext(_uid);
    UPDATE library SET rev = @rev, head = (SELECT id FROM versions
      WHERE entry = _entry ORDER BY saved DESC LIMIT 1) WHERE id = _entry;
    COMMIT;
  END IF;
END //


-- Versions gone, thinned or compacted, `_ids` a JSON list: the head moves to
-- the latest left, and the rev tells the other devices
CREATE PROCEDURE VersionsDrop(IN _entry CHAR(36), IN _ids JSON)
BEGIN
  DECLARE _uid INT;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT uid INTO _uid FROM library WHERE id = _entry;

  START TRANSACTION;
  DELETE FROM versions WHERE entry = _entry AND id IN (SELECT id
    FROM JSON_TABLE(_ids, '$[*]' COLUMNS (id CHAR(36) PATH '$')) t);

  CALL RevNext(_uid);
  UPDATE library SET rev = @rev, head = (SELECT id FROM versions
    WHERE entry = _entry ORDER BY saved DESC LIMIT 1) WHERE id = _entry;
  COMMIT;
END //


-- One version gone at the account's asking: Compact, a version deleted, a
-- rewrite's old one (see VersionsDrop)
CREATE PROCEDURE VersionDrop(IN _uid INT, IN _id CHAR(36))
BEGIN
  DECLARE _entry CHAR(36);

  SELECT v.entry INTO _entry FROM versions v JOIN library l ON l.id = v.entry
    WHERE v.id = _id AND l.uid = _uid;

  IF _entry IS NULL THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such version';
  END IF;

  CALL VersionsDrop(_entry, JSON_ARRAY(_id));
END //


-- What changed in the account past a rev: the rev it is at now, the entries,
-- and each changed document's versions -- one a device has and this does not
-- list is gone
CREATE PROCEDURE LibrarySince(IN _uid INT, IN _since BIGINT UNSIGNED)
BEGIN
  SELECT IFNULL((SELECT rev FROM revs WHERE uid = _uid), 0) rev;

  SELECT id, path, kind, hash, head, meta, deleted, rev FROM library
    WHERE uid = _uid AND _since < rev;

  SELECT v.id, v.entry, v.saved FROM versions v
    JOIN library l ON l.id = v.entry
    WHERE l.uid = _uid AND _since < l.rev;
END //


CREATE PROCEDURE VersionGet(IN _uid INT, IN _id CHAR(36))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM versions v JOIN library l ON l.id = v.entry
      WHERE v.id = _id AND l.uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such version';
  END IF;

  SELECT id, entry, saved, json FROM versions WHERE id = _id;
END //


-- A blob on its way.  One the account holds already is nothing to do; one it
-- does not is an upload, whoever else holds it -- the client is never told the
-- difference (see api/sign.js).  Over quota is refused before anything is
-- uploaded.  -> {held}, or {upload, key}
CREATE PROCEDURE BlobBegin(IN _uid INT, IN _hash CHAR(64),
  IN _size BIGINT UNSIGNED, IN _pieces MEDIUMTEXT)
BEGIN
  DECLARE _upload CHAR(36) DEFAULT UUID();

  IF EXISTS (SELECT 1 FROM holds WHERE uid = _uid AND hash = _hash) THEN
    SELECT TRUE held, '' upload, '' `key`;

  ELSE
    CALL QuotaCheck(_uid, _size);
    INSERT INTO uploads (id, uid, hash, size, pieces, s3key)
      VALUES (_upload, _uid, _hash, _size, _pieces, CONCAT('u/', _upload));
    SELECT FALSE held, _upload upload, CONCAT('u/', _upload) `key`;
  END IF;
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
-- of them, and the account holds it until something lists it.  Whether they
-- were here already is decided here, with the blob's row locked, and not when
-- the upload began: the sweep may have taken them since, and its delete waits
-- on this (see api/sweep.js).  -> {drop}, the key of a second copy to drop
CREATE PROCEDURE UploadDone(IN _uid INT, IN _upload CHAR(36))
BEGIN
  DECLARE _hash CHAR(64);
  DECLARE _size BIGINT UNSIGNED;
  DECLARE _key VARCHAR(160);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  SELECT hash, size, s3key INTO _hash, _size, _key
    FROM uploads WHERE id = _upload AND uid = _uid;

  IF _hash IS NULL THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such upload';
  END IF;

  START TRANSACTION;
  INSERT IGNORE INTO blobs (hash, size, s3key) VALUES (_hash, _size, _key);
  SET @dup = ROW_COUNT() = 0;
  INSERT INTO uploaded (uid, hash) VALUES (_uid, _hash)
    ON DUPLICATE KEY UPDATE created = CURRENT_TIMESTAMP;
  DELETE FROM uploads WHERE id = _upload;
  COMMIT;

  SELECT IF(@dup, _key, '') `drop`;
END //


-- Where a blob the account holds is, to be read
CREATE PROCEDURE BlobGet(IN _uid INT, IN _hash CHAR(64))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM holds WHERE uid = _uid AND hash = _hash) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such blob';
  END IF;

  SELECT s3key `key` FROM blobs WHERE hash = _hash;
END //


-- The backup of a project being worked on, its blob table held as a save's
-- is -- or listed by the share it was opened from
CREATE PROCEDURE ScratchPut(IN _uid INT, IN _id CHAR(36), IN _entry CHAR(36),
  IN _json LONGTEXT, IN _share VARCHAR(16))
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  IF EXISTS (SELECT 1 FROM scratch WHERE id = _id AND uid <> _uid) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Not yours';
  END IF;

  START TRANSACTION;
  CALL BlobsListed(_uid, _json, _share);
  INSERT INTO scratch (id, uid, entry, json)
    VALUES (_id, _uid, NULLIF(_entry, ''), _json)
    ON DUPLICATE KEY UPDATE entry = NULLIF(_entry, ''), json = _json;

  DELETE FROM scratch_blobs WHERE scratch = _id
    AND hash NOT IN (SELECT hash FROM listed);
  INSERT IGNORE INTO scratch_blobs SELECT _id, _uid, hash FROM listed;
  COMMIT;
END //


CREATE PROCEDURE ScratchMine(IN _uid INT)
BEGIN
  SELECT id, entry, touched FROM scratch WHERE uid = _uid
    ORDER BY touched DESC;
END //


CREATE PROCEDURE ScratchGet(IN _uid INT, IN _id CHAR(36))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM scratch WHERE id = _id AND uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such scratch';
  END IF;

  SELECT id, entry, touched, json FROM scratch WHERE id = _id;
END //


CREATE PROCEDURE ScratchDrop(IN _uid INT, IN _id CHAR(36))
BEGIN
  DELETE FROM scratch WHERE id = _id AND uid = _uid;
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


-- A project shared: a copy under a new code, its blob table held by the
-- account while it exists, and readable by anyone with the link.  -> {code}
CREATE PROCEDURE SharePut(IN _uid INT, IN _name VARCHAR(1024),
  IN _json LONGTEXT)
BEGIN
  DECLARE _code VARCHAR(16);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;

  START TRANSACTION;
  CALL BlobsListed(_uid, _json, NULL);

  WHILE _code IS NULL DO
    SET _code = Base62(RANDOM_BYTES(8));
    IF EXISTS (SELECT 1 FROM shares WHERE code = _code) THEN
      SET _code = NULL;
    END IF;
  END WHILE;

  INSERT INTO shares (code, uid, name, json) VALUES (_code, _uid, _name, _json);
  INSERT INTO share_blobs SELECT _code, _uid, hash FROM listed;
  COMMIT;

  SELECT _code code;
END //


-- What a link shows, signed in or not
CREATE PROCEDURE ShareGet(IN _code VARCHAR(16))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shares WHERE code = _code) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such share';
  END IF;

  SELECT s.code, s.name, u.name `by`, s.created, s.json
    FROM shares s JOIN users u ON u.id = s.uid WHERE s.code = _code;
END //


CREATE PROCEDURE SharesMine(IN _uid INT)
BEGIN
  SELECT code, name, created FROM shares WHERE uid = _uid
    ORDER BY created DESC;
END //


-- Where a blob a share lists is, to be read by anyone with its link
CREATE PROCEDURE ShareBlob(IN _code VARCHAR(16), IN _hash CHAR(64))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM share_blobs
      WHERE share = _code AND hash = _hash) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such blob';
  END IF;

  SELECT s3key `key` FROM blobs WHERE hash = _hash;
END //


CREATE PROCEDURE ShareDrop(IN _uid INT, IN _code VARCHAR(16))
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shares WHERE code = _code AND uid = _uid) THEN
    SIGNAL SQLSTATE '02000' SET MESSAGE_TEXT = 'No such share';
  END IF;

  DELETE FROM shares WHERE code = _code;
END //


-- What the account holds against its quota, in bytes
CREATE PROCEDURE UsageOf(IN _uid INT)
BEGIN
  SELECT ConfigGetFunc('quota', 0) * 1048576 quota,
    (SELECT IFNULL(SUM(size), 0) FROM blobs
      WHERE hash IN (SELECT hash FROM holds WHERE uid = _uid)) used;
END //


DELIMITER ;
