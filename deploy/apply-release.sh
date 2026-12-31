#!/usr/bin/env bash
# Runs on the Droplet as bald. Stop on errors; recovery is manual.
set -eu
umask 022

release_id=$1
archive=$2
ROOT=/my_app
RELEASES="$ROOT/releases"
SHARED="$ROOT/shared"
WEBROOT=/var/www/cp-judge
release_dir="$RELEASES/$release_id"
previous_release=$(readlink -f "$ROOT/current")
image="cp-judge-sandbox:$release_id"

echo "Preparing release $release_id"
mkdir "$release_dir"
tar -xzf "$archive" -C "$release_dir"
ln -s "$SHARED/backend.env" "$release_dir/backend/.env"
ln -s "$SHARED/run" "$release_dir/backend/run"
chmod 750 "$release_dir/backend/start-api.sh"

python3 -m venv "$release_dir/backend/venv"
python="$release_dir/backend/venv/bin/python"
"$python" -m pip install --no-cache-dir \
    -r "$release_dir/backend/requirements.txt" \
    -c "$release_dir/backend/constraints-production.txt"
"$python" -m pip check

echo "Building the sandbox"
docker build --build-arg "JUDGE_UID=$(id -u)" -t "$image" \
    - < "$release_dir/engine/Dockerfile.sandbox"

# Save the frontend with the previous release for recovery.
if [ ! -d "$previous_release/frontend" ]; then
    cp -a "$WEBROOT" "$previous_release/frontend"
fi

echo "Backing up the database"
mkdir -p "$ROOT/backups"
chmod 700 "$ROOT/backups"
backup="$ROOT/backups/deploy-$(date -u +%Y%m%d-%H%M%S)-$release_id.dump"
"$python" "$release_dir/deploy/backup_database.py" "$backup"

# Keep the previous code and image available for manual recovery.
ln -sfn "$previous_release" "$ROOT/previous"
docker tag cp-judge-sandbox:latest cp-judge-sandbox:previous

echo "Stopping programs and applying migrations"
sudo -n /usr/bin/supervisorctl stop cp-judge cp-judge-worker
cd "$release_dir/backend"
"$python" -m alembic upgrade head
"$python" -m alembic check

echo "Starting the new release"
docker tag "$image" cp-judge-sandbox:latest
ln -sfn "$release_dir" "$ROOT/current"
sudo -n /usr/bin/supervisorctl start cp-judge cp-judge-worker
curl --fail --retry 5 --retry-connrefused --retry-delay 1 --max-time 5 \
    --unix-socket "$SHARED/run/gunicorn.sock" http://localhost/api/problems

# Copy assets first, retaining older hashed assets for already-open browser tabs.
rsync -a --exclude=/index.html "$release_dir/frontend/" "$WEBROOT/"
cp "$release_dir/frontend/index.html" "$WEBROOT/.index-next.html"
mv -f "$WEBROOT/.index-next.html" "$WEBROOT/index.html"

echo "Removing older releases; keeping the current and previous releases"
for directory in "$RELEASES"/*; do
    if [ "$directory" != "$release_dir" ] && [ "$directory" != "$previous_release" ]; then
        name=$(basename "$directory")
        rm -rf "$directory"
        docker image rm "cp-judge-sandbox:$name" || true
    fi
done

# Keep the two newest completed automatic backups.
"$python" - <<'BACKUPS'
from pathlib import Path

backups = sorted(Path("/my_app/backups").glob("deploy-*.dump"))
for backup in backups[:-2]:
    backup.unlink()
BACKUPS

rm -f "$archive" "$ROOT/incoming/apply-$release_id.sh"
echo "Release $release_id is active"
