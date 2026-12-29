# Production deployment

This targets the existing Ubuntu 24.04 Droplet, with user `bald`, Supervisor
programs `cp-judge` and `cp-judge-worker`, PostgreSQL 16, and Nginx serving
`/var/www/cp-judge`. GitHub builds the frontend; the Droplet does not run Node.

## Files and responsibilities

| File | Runs on | Purpose |
| --- | --- | --- |
| `.github/workflows/deploy.yml` | GitHub | Installs dependencies, runs tests, builds and deploys |
| `deploy/package_release.py` | GitHub | Packages committed source and built frontend |
| `deploy/ci-deploy.sh` | GitHub | Configures SSH from secrets, uploads and invokes deployment |
| `deploy/apply-release.sh` | Droplet | Prepares, activates and recovers a release |
| `deploy/backup_database.py` | Droplet | Uses server-local credentials to make a database archive |
| `backend/start-api.sh` | Droplet | Starts Gunicorn using the release's Python environment |

## Server prerequisites

The release layout and shared files must already be in place:

```text
/my_app/current -> /my_app/releases/initial  (later, a commit ID)
/my_app/backend -> /my_app/current/backend
/my_app/engine  -> /my_app/current/engine
/my_app/shared/backend.env
/my_app/shared/run/                         (bald:www-data, mode 0710)
```

Every release's backend receives absolute `.env` and `run` links to shared.
The parent directories must permit Nginx to traverse to its socket.

The existing Supervisor configuration continues to use
`/my_app/backend/start-api.sh` and `/my_app/backend/venv/bin/python worker.py`.
User `bald` needs Docker access, write access to the app and frontend directories,
and these exact password-free sudo commands:

```text
/usr/bin/supervisorctl stop cp-judge cp-judge-worker
/usr/bin/supervisorctl start cp-judge cp-judge-worker
/usr/bin/supervisorctl status cp-judge cp-judge-worker
```

Install `rsync` interactively on the Droplet if it is not installed:

```bash
sudo apt install rsync
```

Python venv support, the compiler/build tools and libpq development files were
installed during the original setup. PostgreSQL supplies `pg_dump` and
`pg_restore`. The deployment script checks its command prerequisites.

The existing database was created with `init_db.py`, compared against the
models, backed up and stamped at `1e14fe41ae59`. A fresh database needs explicit
bootstrap; the migration history begins with an empty baseline and cannot
create the original tables by itself.

## GitHub configuration

Repository Actions secrets:

- `DEPLOY_HOST`: the Droplet's IP, not the Cloudflare-proxied domain.
- `DEPLOY_USER`: `bald`.
- `DEPLOY_SSH_KEY`: complete dedicated private key, including BEGIN/END lines.
- `DEPLOY_KNOWN_HOSTS`: the trusted `IP ssh-ed25519 PUBLIC_KEY` line obtained
  through an authenticated connection to the Droplet.

The workflow runs automatically on pushes to `main`. It also supports a manual
run: in GitHub, open **Actions > Deploy production > Run workflow**, choosing
`main`.
The job validates its SSH host identity and never uploads the production `.env`.

GitHub uses Ubuntu 24.04, Python 3.12, Node 22 and the runner's Google Chrome.
Backend tests use the project's SQLite fixtures, not the production database.
The existing browser test builds Angular and exercises its strict CSP.

## Operator validation

Run locally; these commands do not connect to production:

```bash
bash -n backend/start-api.sh
bash -n deploy/apply-release.sh
bash -n deploy/ci-deploy.sh
python3 -m py_compile deploy/package_release.py deploy/backup_database.py
git diff --check
```

These check syntax and formatting, not deployment behavior. Review changes
before committing them. A push to `main` starts the deployment workflow.

## Deployment stages

1. The runner checks out the selected commit, installs the recorded dependency
   versions, runs backend tests, and builds/tests the frontend.
2. Packaging exports committed `backend`, `engine`, and `deploy` files. It
   excludes environments, runtime files, logs and bytecode, including generated
   files that were historically tracked. The built frontend is added alongside
   a `REVISION` marker.
3. SSH uploads the package and activation script to `/my_app/incoming`.
4. The Droplet takes a deployment lock, checks available space and unpacks into
   `/my_app/releases/COMMIT`. It creates a new venv at that permanent path,
   installs/checks dependencies, and builds a sandbox tagged with the commit ID.
   The active programs continue running during preparation.
5. The server makes a PostgreSQL custom-format backup using credentials read
   from `/my_app/shared/backend.env`. Credentials are not passed on a command
   line or copied to GitHub. The archive's table of contents is checked with
   `pg_restore --list`; this is not a full restore test.
6. Supervisor stops both programs. Alembic applies pending migrations and checks
   for unrecorded model/schema differences. The script selects the new sandbox,
   atomically replaces `current`, and starts both programs.
7. A request to `/api/problems` through the Unix socket checks API/database
   readiness. Assets are copied to the frontend directory, retaining older
   hashed files. The new `index.html` is published last using an atomic rename.
8. Successful deployment retains the active release and its predecessor.
   Older managed releases and their versioned image tags are removed. Incoming
   archives are removed, and after success only the two latest automatic DB
   backups are kept. Failed attempts retain their backups for operator recovery.
   The manually created pre-deployment backup is retained.

Preparation requires the uncompressed package size plus a 768 MiB allowance for
the venv, image build and free space. If staging runs out of space, the active
release remains selected; inspect usage rather than issuing a global prune.

## Recovery and limitations

If preparation fails, the running code is not selected away from its release.
If activation fails, the script attempts to restore the preceding code,
sandbox image and frontend and restart the programs. It retains candidate
files if that recovery also fails.

Database migrations are **not automatically reversed**. A migration may have
committed before a later step fails, and blindly restoring a database could
discard newer user data. Use backward-compatible schema changes for ordinary
deployments; deliberate database recovery uses the retained backup. A new
database or a destructive schema transition needs its own reviewed procedure.

Problem packages in Git are transferred, but deployment does not automatically
publish new problem rows or rewrite existing problem metadata. After validating
a new package locally, commit its full `engine/problems/SLUG` directory,
including generated `.ans` files. Wait for successful deployment, then run on
the Droplet:

```bash
cd /my_app/backend
venv/bin/python init_db.py --slug SLUG
```

This registers only that package and reports the number of new rows. Repeating
the command does not overwrite existing problem metadata. It uses the existing
database schema; Alembic manages schema updates. The older command without
`--slug` creates missing tables and registers every unpublished folder, so
reserve it for an intended full bootstrap/import.

Keep problem files in Git so subsequent releases retain them. Existing
statement files are read from the active release, so their changes deploy
normally. The catalogue command does not rerun compiler/checker validation;
use `engine/add_problem.py` on a draft outside `engine/problems`, and test the
reference solution with `engine/judge.py` before committing its output package.

Hashed frontend files from earlier versions are intentionally retained for old
tabs. They share one web directory; periodically review their disk usage.
Changing a file's content should produce a new hashed filename. Unversioned
assets retain their configured one-hour browser lifetime; use a new name or
wait for expiration when changing one. Purging Cloudflare does not purge browser
caches. The HTML uses `no-cache` and API responses use `no-store`.

## Verify a deployment yourself

Read the workflow's step logs in GitHub. On the Droplet:

```bash
readlink -f /my_app/current
sudo -n /usr/bin/supervisorctl status cp-judge cp-judge-worker
curl --fail --silent --show-error \
  --unix-socket /my_app/backend/run/gunicorn.sock \
  http://localhost/api/problems
```

The link should end in the deployed commit ID, both programs should be RUNNING,
and the API should return the problem list. Open the site, log in and submit a
known accepted solution. If deployment fails, collect its GitHub step output;
for application startup errors inspect Supervisor's logs through your normal
administrator account.

## Workflow triggers

The workflow uses:

```yaml
on:
  push:
    branches: [main]
  workflow_dispatch:
```

Pushes to `main` run the workflow automatically. `workflow_dispatch` retains
the manual retry button. Concurrency and the server lock prevent overlapping
activation attempts. Local edits become deployment inputs after they are
committed and pushed.
