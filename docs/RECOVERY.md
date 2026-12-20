# Backup and recovery

This runbook covers the current deployment described in [DEPLOY.md](./DEPLOY.md):
the application runs on Render, Postgres is on Neon, and recipe images are
stored in a private S3-compatible bucket (Cloudflare R2 in the documented
setup).

## What is and is not configured

The repository documents the providers and connection settings, but does not
configure provider backups, a scheduled logical dump, an off-host backup
destination, or backup-failure alerts. The repository does not establish the
current Neon retention/PITR settings or whether object versioning is enabled
for the production bucket. Do not treat this runbook as evidence that backups
are running.

Before relying on recovery:

1. In the Neon project console, inspect the active backup and point-in-time
   restore options and record the actual retention window and recovery
   granularity here. Do not infer either from the plan name.
2. In the Cloudflare dashboard, inspect the production bucket's current
   versioning and recovery features. Record what is enabled and its retention.
   If it does not protect against account or bucket loss, configure a separate
   off-host copy. Do not apply age-based expiration to the live media bucket:
   objects can still be referenced by recipes regardless of age.
3. Configure an independent scheduled `pg_dump` destination outside Render and
   Neon. Keep credentials and the `age` private key in the scheduler's secret
   store, alert an operator on every failed run, and verify that alert delivery
   before considering the job operational. Use a destination separate from
   the production media bucket and app credentials.
4. Record the schedule, retention, last successful backup, and alert recipient
   in the operator's service inventory. Recheck after provider or account
   changes.

These are provider/account actions: no production service, data, credentials,
or external resources were accessed or changed while preparing this runbook.

## Logical Postgres backup

The dump includes the application and authentication tables, including recipe
versions and media metadata. It does not contain image bytes. Install
`postgresql-client`, `age`, and the AWS CLI on the trusted backup runner. Supply
`DATABASE_URL`, `AGE_RECIPIENT`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_URI`,
`AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` through that runner's secret
store; `BACKUP_S3_URI` is a dedicated `s3://bucket/prefix` outside the database
host. Set `AWS_DEFAULT_REGION` to the destination's required region (`auto` for
the R2 endpoint documented in `DEPLOY.md`). Confirm with Neon that the
connection string supplied for `pg_dump` supports the command; the app's
pooled runtime URL is not assumed to be suitable. Never put credentials or the
age identity in this script, shell history, the repository, or logs.

Run this from the scheduled runner. Its local dump is mode-restricted, checked,
encrypted before upload, and removed on exit:

```bash
set -eu
umask 077
: "${DATABASE_URL:?Set this in the backup runner's secret store}"
: "${AGE_RECIPIENT:?Set the backup encryption recipient}"
: "${BACKUP_S3_ENDPOINT:?Set the independent S3-compatible backup endpoint}"
: "${BACKUP_S3_URI:?Set a dedicated s3://bucket/prefix destination}"

workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
dump="$workdir/openskillet-${stamp}.dump"
pg_dump --format=custom --no-owner --file="$dump" "$DATABASE_URL"
pg_restore --list "$dump" >/dev/null
age --encrypt --recipient "$AGE_RECIPIENT" \
  --output "$dump.age" "$dump"
(cd "$workdir" && sha256sum "openskillet-${stamp}.dump.age" \
  > "openskillet-${stamp}.dump.age.sha256")
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
  "$dump.age" "$BACKUP_S3_URI/postgres/${stamp}.dump.age"
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
  "$workdir/openskillet-${stamp}.dump.age.sha256" \
  "$BACKUP_S3_URI/postgres/${stamp}.dump.age.sha256"
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
  "$BACKUP_S3_URI/postgres/${stamp}.dump.age" \
  "$workdir/openskillet-${stamp}.dump.age"
aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
  "$BACKUP_S3_URI/postgres/${stamp}.dump.age.sha256" \
  "$workdir/openskillet-${stamp}.dump.age.sha256"
(cd "$workdir" && sha256sum --check "openskillet-${stamp}.dump.age.sha256")
```

After upload, verify the object and checksum from the destination, alert on any
non-zero command exit, and keep enough independent copies to meet the
operator's recovery objective. The scheduler, frequency, retention, and alert
delivery are not configured by this repository.

## Restore drill into local scratch services

Use a downloaded, encrypted backup copy and a separate local media mirror.
Never point restore commands at the production database or bucket. Keep the
decryption identity out of the repository and remove plaintext temporary
files when the drill ends.

Start the repository's local Postgres and RustFS services:

```bash
docker compose up -d db rustfs
docker compose exec -T db createdb -U openrecipe openskillet_restore_drill
```

Decrypt the dump to a private local path and validate the archive before
restoring. Set `AGE_IDENTITY_FILE`, `ENCRYPTED_DUMP_FILE`, and `DUMP_FILE` to
the approved local key and artifact paths:

```bash
umask 077
age --decrypt --identity "$AGE_IDENTITY_FILE" \
  --output "$DUMP_FILE" "$ENCRYPTED_DUMP_FILE"
pg_restore --list "$DUMP_FILE" >/dev/null
docker compose exec -T db pg_restore -U openrecipe \
  --exit-on-error --no-owner --dbname=openskillet_restore_drill - < "$DUMP_FILE"
```

The command target is the local scratch database, never production. Once
restored, check representative tables:

```bash
docker compose exec -T db psql -U openrecipe -d openskillet_restore_drill \
  -c 'SELECT count(*) FROM recipes;'
docker compose exec -T db psql -U openrecipe -d openskillet_restore_drill \
  -c 'SELECT count(*) FROM versions;'
docker compose exec -T db psql -U openrecipe -d openskillet_restore_drill \
  -c 'SELECT count(*) FROM media;'
```

For media, first obtain a verified backup copy of the bucket as a local
directory, preserving every object key, then restore only into the local
RustFS bucket:

```bash
AWS_ACCESS_KEY_ID=openrecipe AWS_SECRET_ACCESS_KEY=openrecipe-dev-secret \
  AWS_DEFAULT_REGION=us-east-1 aws --endpoint-url http://127.0.0.1:9000 \
  s3 mb s3://openskillet-media
AWS_ACCESS_KEY_ID=openrecipe AWS_SECRET_ACCESS_KEY=openrecipe-dev-secret \
  AWS_DEFAULT_REGION=us-east-1 aws --endpoint-url http://127.0.0.1:9000 \
  s3 sync "$MEDIA_MIRROR_DIR" \
  s3://openskillet-media
```

Confirm that object keys named by restored `media.storage_key` and
`media.thumb_key` rows exist in that scratch bucket, then launch a local app
with only the scratch database and RustFS environment variables. Check a
representative image through the app and note the backup timestamp, elapsed
time, missing objects, errors, and corrective actions below. Do not use
`db:sweep-media -- --delete` as a restore check; it deletes objects.

### Drill record

No restore drill has been performed for this change. A successful local
fixture-based test would not establish that production provider backups or
off-host copies can be restored. Record an operator-performed drill here only
after restoring a real backup into scratch resources:

| Date (UTC) | Backup timestamp | DB restore time | Media restore time | Result / issues |
|---|---|---|---|---|
| Not run | — | — | — | Provider settings, backup destination, and credentials require operator setup. |

## Per-user export

The API exposes a portable Markdown `/raw` endpoint for an individual recipe,
but this repository has no export-all endpoint or per-user media archive.
The R2 bucket is private and the media rows map object keys to recipes. A
complete per-user export therefore needs a new application feature that
authorizes and packages both recipe history and referenced images; it is not
provided by this recovery runbook.
