# Skwerl's server

Accounts and the library store, on a stock JmpAPI with MariaDB and MinIO, all
native (see docs/Storage.md, The server).  The page is served by Vite in dev,
which passes `/api` through to JmpAPI on 127.0.0.1:7000.

## Once

1. **Database**, as MariaDB root:

   ```sql
   CREATE DATABASE skwerl;
   CREATE USER 'skwerl'@'localhost' IDENTIFIED BY '<password>';
   GRANT ALL ON skwerl.* TO 'skwerl'@'localhost';
   ```

2. **JmpAPI**: its `.deb` unpacked where the scripts look, no root needed:

   ```sh
   dpkg-deb -x jmpapi_<version>_amd64.deb ~/.local/opt/jmpapi
   ```

   (`JMPAPI` and `JMPAPI_SHARE` point the scripts elsewhere.)

3. **MinIO**: `go install github.com/minio/minio@latest`, and
   `api/minio.env` with `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`.  The
   signer's own settings in `api/s3.env` -- `S3_ENDPOINT` (where it reaches
   S3), `S3_PUBLIC` (where a browser does: `<dev origin>/s3`, which Vite
   passes to MinIO), `S3_REGION`, `S3_BUCKET`, `S3_KEY`, `S3_SECRET`, and
   `S3_PAYLOAD=unsigned` for R2 (see api/sign.js).

4. **Secrets**: `api/local.example.yaml` copied to `api/local.yaml` and filled
   in -- the database password, and a client id and secret per OAuth
   provider, registered with the page as its redirect: `<dev origin>/`.  The
   provider sends the browser back there and the page finishes the sign-in
   (see src/engine/account.js).

5. **Tables**: `api/db.sh`.  **Bucket**:
   `set -a; . api/s3.env; node api/sign.js setup`.

## Running

```sh
api/minio.sh     # S3 on 127.0.0.1:9000, console on :9001
api/run.sh       # JmpAPI on 127.0.0.1:7000
npm run dev      # the page, /api and /s3 passed through
node api/test.mjs   # the server end to end, with all three running
node api/sweep.js   # versions thinned, old scratch dropped, bytes nobody has
                    # held for a day and stale uploads gone; --check also
                    # derives holds from the JSON again
```

The sweep belongs on a timer.  A systemd user timer, for one:

```ini
# ~/.config/systemd/user/skwerl-sweep.service
[Service]
Type=oneshot
WorkingDirectory=%h/projects/skwerl
ExecStart=/usr/bin/node api/sweep.js

# ~/.config/systemd/user/skwerl-sweep.timer
[Timer]
OnCalendar=hourly
[Install]
WantedBy=timers.target
```

then `systemctl --user enable --now skwerl-sweep.timer`.

## What JmpAPI 1.2.0 does that the YAML works around

- What an `exec` merges into `args` is dropped downstream (undeclared), so
  `begin` answers the request itself and the database mints the upload.
- A captured row passed whole as an `exec` input arrives as a JSON string;
  the fields are passed one by one.
- An `exec` reply other than 2xx carries no headers, so a blob is read by a
  `{url}` answer rather than a redirect.
