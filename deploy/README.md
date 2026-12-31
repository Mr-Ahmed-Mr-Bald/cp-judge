# Production deployment

This deploys to the existing Ubuntu 24.04 Droplet as `bald`. Supervisor runs
`cp-judge` and `cp-judge-worker`, PostgreSQL holds the database, and Nginx serves
`/var/www/cp-judge`. The frontend is built on GitHub, so the Droplet needs no Node.js.

## Follow the files in this order

| File | Runs on | Purpose |
| --- | --- | --- |
| `.github/workflows/deploy.yml` | GitHub | Checks out the code, tests, builds, packages and deploys |
| `deploy/package_release.py` | GitHub | Writes source and the built frontend directly to one archive |
| `deploy/ci-deploy.sh` | GitHub | Sets up SSH, uploads the files and starts the remote script |
| `deploy/apply-release.sh` | Droplet | Installs dependencies, backs up the database and activates the release |
| `deploy/backup_database.py` | Droplet | Reads local configuration and runs `pg_dump` |
| `backend/start-api.sh` | Droplet | Starts Gunicorn with the release's Python environment |

An unsuccessful command stops the script. Recovery is manual, using the
commands below.

## Existing server setup

```text
/my_app/current -> /my_app/releases/<active-commit>
/my_app/backend -> /my_app/current/backend
/my_app/engine  -> /my_app/current/engine
/my_app/shared/backend.env
/my_app/shared/run/                         (bald:www-data, mode 0710)
/var/www/cp-judge/
```

The original active directory may still be named `initial`. Every new release
gets its own backend `.env` and `run` links to the shared files. Nginx keeps
using `/my_app/backend/run/gunicorn.sock`.

The server needs Python 3.12 with venv support, Python package build tools,
libpq development files, Docker, curl, rsync, and PostgreSQL client tools.
These were installed during the server setup. User `bald` has Docker access
and write access to the app and frontend directories.

The existing Supervisor commands must work without a password:

```text
/usr/bin/supervisorctl stop cp-judge cp-judge-worker
/usr/bin/supervisorctl start cp-judge cp-judge-worker
/usr/bin/supervisorctl status cp-judge cp-judge-worker
```

The database must already exist and have its Alembic revision recorded. Its
original migration is an empty baseline, so a fresh database needs explicit
bootstrap rather than just `alembic upgrade head`.

## GitHub configuration

Keep these repository Actions secrets:

- `DEPLOY_HOST`: the Droplet IP, rather than the Cloudflare-proxied domain.
- `DEPLOY_USER`: `bald`.
- `DEPLOY_SSH_KEY`: the complete dedicated private key.
- `DEPLOY_KNOWN_HOSTS`: the trusted `IP ssh-ed25519 PUBLIC_KEY` line.

A push to `main` starts deployment. **Actions > Deploy production > Run workflow**
can start it manually with `main` selected. GitHub's concurrency setting prevents
two copies of this workflow from deploying together. Do not run a manual server
deployment at the same time; the server script has no separate lock.

The workflow runs backend tests using SQLite fixtures, builds the frontend,
and runs the browser checks with `default-src 'self';`. It uses Python 3.12,
Node 22, and the runner's Chrome installation.

SSH credentials are written to the temporary runner's usual `~/.ssh` files.
SSH verifies the server against the supplied known-host key. The runner is
discarded after the job; these files are not created on your personal computer.

## What happens during deployment

1. The runner installs dependencies, runs the backend tests, and builds/tests
   the frontend.
2. From the repository root, `package_release.py OUTPUT.tar.gz` adds `backend`,
   `engine`, `deploy`, and the built frontend directly to the archive. It excludes
   local environment files, virtual environments, runtime sockets, logs and
   Python caches. It packages the checked-out working files.
3. SSH uploads the archive and `apply-release.sh` to `/my_app/incoming`.
4. The server creates `/my_app/releases/COMMIT` and unpacks the archive there.
   It links the shared configuration and socket directory, creates a venv at
   that permanent path, installs dependencies, and builds the sandbox image.
5. `backup_database.py` reads `/my_app/shared/backend.env` and creates a custom
   PostgreSQL backup. Its password goes through the child process's environment.
   The output has a `.partial` extension until `pg_dump` succeeds, then it is
   renamed to `.dump`. No full restore test or archive listing is run automatically.
6. `/my_app/previous` is pointed at the active release, and the current sandbox
   image is tagged `cp-judge-sandbox:previous` for manual recovery.
7. Supervisor stops both programs. Alembic applies migrations and checks the
   schema. The script selects the new sandbox and changes `current` to the new
   release, then starts both programs.
8. Curl checks `/api/problems` through the Unix socket. Rsync copies assets,
   retaining older hashed files. The new `index.html` is copied to a temporary
   filename and renamed into place after the assets are available.
9. On success, the script removes releases older than the current and previous
   releases and removes their versioned sandbox tags. It retains two completed
   automatic database backups and deletes the incoming archive and script.

`/my_app/releases` is reserved for deployment releases; the cleanup loop removes
other entries in that directory. Keep unrelated files elsewhere. Backups named
`deploy-*.dump` belong to automatic backup rotation; manually named backups
are retained. Failed backup `.partial` files are left for inspection.

There is no free-space calculation. You can inspect available space yourself
with `df -h /my_app`. On the small Droplet, inspect leftover failed releases,
incoming archives and `.partial` backups if storage becomes tight. Older hashed
frontend assets also remain in the web directory for already-open browser tabs.

## Checks to run yourself before pushing

From the repository root:

```bash
bash -n backend/start-api.sh
bash -n deploy/apply-release.sh
bash -n deploy/ci-deploy.sh
python3 -m py_compile deploy/package_release.py deploy/backup_database.py
git diff --check
```

These check syntax and formatting; they do not deploy or prove that deployment
will succeed. The workflow also runs its existing tests. Review your changes
before pushing, because pushing to `main` starts deployment.

To inspect the package locally, first build the frontend with `npm run build`
from `frontend`, then run from the repository root:

```bash
python3 deploy/package_release.py /tmp/cp-judge-release.tar.gz
tar -tzf /tmp/cp-judge-release.tar.gz | less
```

The archive should contain `backend`, `engine`, `deploy`, and `frontend`, including
`frontend/index.html` and the problem statements and test data. It should exclude
`.env` files (apart from `.env.example`), virtual environments, `backend/run`,
Python caches and logs. This is an inspection step, not a deployment.

After deployment, run on the Droplet:

```bash
readlink -f /my_app/current
sudo -n /usr/bin/supervisorctl status cp-judge cp-judge-worker
curl --fail --unix-socket /my_app/backend/run/gunicorn.sock http://localhost/api/problems
```

The link should identify the deployed commit, both programs should be RUNNING,
and the API should return the problem list. Open the website, log in, and submit
a known accepted solution to check the complete judging path.

## If a deployment fails

Read the failed step's GitHub log. Failure during unpacking, dependency
installation, sandbox building or database backup happens before stopping the
running programs. Failure after the stop command may require the following
manual recovery. The scripts do not restart the old version automatically.

The new release directory is created with `mkdir`, so an existing release is
not overwritten. This also means rerunning an already-deployed commit fails
with "File exists". A successful deployment does not need rerunning.

For a failed activation, inspect the saved previous release first:

```bash
readlink -f /my_app/current
readlink -f /my_app/previous
sudo -n /usr/bin/supervisorctl status cp-judge cp-judge-worker
```

To restore the saved code, sandbox image and frontend, run on the Droplet:

```bash
sudo -n /usr/bin/supervisorctl stop cp-judge cp-judge-worker
ln -sfn "$(readlink -f /my_app/previous)" /my_app/current
docker tag cp-judge-sandbox:previous cp-judge-sandbox:latest
sudo -n /usr/bin/supervisorctl start cp-judge cp-judge-worker
rsync -a /my_app/previous/frontend/ /var/www/cp-judge/
```

Supervisor may report "not running" for an already-stopped program. Inspect
startup errors through the Supervisor logs if starting fails. Repeat the API
and real-submission checks after recovery.

Database migrations are not reversed by these commands. Keep ordinary migrations
backward-compatible with the previous application version. Restoring a database
backup is a separate operation because it can discard newer user data.

Before retrying the same failed commit, restore the working release if needed,
then remove only that failed commit's directory. Replace `FAILED_COMMIT` below
with the actual commit, and compare it with `readlink -f /my_app/current` first:

```bash
rm -rf /my_app/releases/FAILED_COMMIT
rm -f /my_app/incoming/FAILED_COMMIT.tar.gz /my_app/incoming/apply-FAILED_COMMIT.sh
```

Do not remove the active release or `/my_app/previous`'s target. Once the failed
candidate has been removed and its cause fixed, retry through GitHub Actions.

## Publishing a problem

Commit the complete `engine/problems/SLUG` directory, including generated `.ans`
files, after validating it locally with `engine/add_problem.py` and
`engine/judge.py`. Wait for successful deployment, then register it on the Droplet:

```bash
cd /my_app/backend
venv/bin/python init_db.py --slug SLUG
```

Deployment transfers the files; this command creates the catalogue row. Repeating
it preserves existing metadata. The older command without `--slug` bootstraps
and imports all unpublished folders, so use it only when that is intended.

Keep problem files in Git so later releases retain them. Statement edits deploy
normally; existing catalogue metadata is not rewritten by the publication command.
The HTML cache policy remains `no-cache`, and API responses remain `no-store`.
