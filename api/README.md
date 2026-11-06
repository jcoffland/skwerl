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
   `api/minio.env` with `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD`.

4. **Secrets**: `api/local.example.yaml` copied to `api/local.yaml` and filled
   in -- the database password, and a client id and secret per OAuth
   provider, registered with the page as its redirect: `<dev origin>/`.  The
   provider sends the browser back there and the page finishes the sign-in
   (see src/engine/account.js).

5. **Tables**: `api/db.sh`.

## Running

```sh
api/minio.sh     # S3 on 127.0.0.1:9000, console on :9001
api/run.sh       # JmpAPI on 127.0.0.1:7000
npm run dev      # the page, /api passed through
```
