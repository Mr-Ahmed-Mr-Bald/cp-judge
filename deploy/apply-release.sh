#!/usr/bin/env bash
# Runs on the Droplet as bald, after the release archive has been uploaded.
set -Eeuo pipefail
umask 022

ROOT=/my_app
RELEASES="$ROOT/releases"
SHARED="$ROOT/shared"
WEBROOT=/var/www/cp-judge

release_id=${1:?Usage: apply-release.sh COMMIT /my_app/incoming/COMMIT.tar.gz}
archive=${2:?A release archive is required}
[[ "$release_id" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid commit ID" >&2; exit 1; }
[[ "$archive" == "$ROOT/incoming/$release_id.tar.gz" ]] || { echo "Unexpected archive path" >&2; exit 1; }
[[ $(id -u) -ne 0 ]] || { echo "Run deployment as bald, not root" >&2; exit 1; }
# Also discard an uploaded archive if a prerequisite fails before full recovery
# handling can be installed. Nothing in the active release has changed yet.
trap 'rm -f -- "$archive"' EXIT
trap 'printf "Deployment failed near line %s\n" "$LINENO" >&2' ERR

for executable in python3 docker curl rsync flock pg_dump pg_restore; do
    command -v "$executable" >/dev/null || { echo "Missing command: $executable" >&2; exit 1; }
done
[[ -L "$ROOT/current" && -L "$ROOT/backend" && -L "$ROOT/engine" ]]
for component in backend engine; do
    target=$(readlink "$ROOT/$component")
    [[ "$target" == "$ROOT/current/$component" || "$target" == "current/$component" ]] || {
        echo "$ROOT/$component must point through current" >&2
        exit 1
    }
done
[[ -f "$SHARED/backend.env" && -d "$SHARED/run" && -f "$WEBROOT/index.html" ]]
[[ -f "$archive" ]]

# A lock also protects against deployments started outside GitHub Actions.
exec 9> "$ROOT/deployment.lock"
flock -n 9 || { echo "Another deployment is running" >&2; exit 1; }

previous_release=$(readlink -f "$ROOT/current")
[[ "$previous_release" == "$RELEASES/"* && -d "$previous_release/backend" ]]
release_dir="$RELEASES/$release_id"
previous_image=$(docker image inspect cp-judge-sandbox:latest --format '{{.Id}}')
image="cp-judge-sandbox:$release_id"
services_touched=0
completed=0
candidate_created=0

log() { printf 'Deploy: %s\n' "$*"; }

supervisor_action() {
    local action=$1 output line
    if output=$(sudo -n /usr/bin/supervisorctl "$action" cp-judge cp-judge-worker 2>&1); then
        printf '%s\n' "$output"
        return 0
    fi
    printf '%s\n' "$output" >&2
    [[ -n "$output" ]] || return 1
    # An already-stopped program is fine during stop; an already-started one
    # is fine during recovery. All other failures remain deployment failures.
    while IFS= read -r line; do
        case "$action:$line" in
            "stop:cp-judge: stopped"|"stop:cp-judge-worker: stopped"|\
            "stop:cp-judge: ERROR (not running)"|"stop:cp-judge-worker: ERROR (not running)"|\
            "start:cp-judge: started"|"start:cp-judge-worker: started"|\
            "start:cp-judge: ERROR (already started)"|"start:cp-judge-worker: ERROR (already started)") ;;
            *) return 1 ;;
        esac
    done <<< "$output"
}

select_release() {
    ln -sTf "$1" "$ROOT/current.next"
    mv -Tf "$ROOT/current.next" "$ROOT/current"
}

healthy() {
    local attempt
    for attempt in {1..15}; do
        if curl --fail --silent --max-time 5 \
            --unix-socket "$SHARED/run/gunicorn.sock" \
            http://localhost/api/problems >/dev/null; then
            return 0
        fi
        sleep 1
    done
    return 1
}

publish_frontend() {
    local source=$1
    # Retain older hashed assets so tabs running the previous frontend can
    # still load their lazy chunks. Publish the entry HTML last and atomically.
    rsync -a --delay-updates --exclude=/index.html "$source/" "$WEBROOT/"
    install -m 0644 "$source/index.html" "$WEBROOT/.index-next.html"
    mv -Tf "$WEBROOT/.index-next.html" "$WEBROOT/index.html"
}

cleanup() {
    local result=$? recovery_ok=1 active
    trap - EXIT ERR INT TERM
    set +e
    if (( result != 0 && services_touched && ! completed )); then
        log "Activation failed; restoring the previous code and sandbox image"
        supervisor_action stop || recovery_ok=0
        select_release "$previous_release" || recovery_ok=0
        docker tag "$previous_image" cp-judge-sandbox:latest || recovery_ok=0
        supervisor_action start || recovery_ok=0
        publish_frontend "$previous_release/frontend" || recovery_ok=0
        healthy || recovery_ok=0
        if (( recovery_ok )); then
            log "Previous release restored; database migrations were not reversed"
        else
            log "Recovery needs operator attention; candidate files have been retained"
        fi
    fi
    active=$(readlink -f "$ROOT/current")
    if (( result != 0 && candidate_created && recovery_ok )) && [[ "$active" != "$release_dir" ]]; then
        rm -rf -- "$release_dir"
        docker image rm "$image" >/dev/null 2>&1 || true
    fi
    rm -f -- "$archive"
    [[ "$0" != "$ROOT/incoming/apply-$release_id.sh" ]] || rm -f -- "$0"
    if (( ! completed && result == 0 )); then
        result=1
    fi
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ "$previous_release" == "$release_dir" ]]; then
    log "Commit is already active"
    completed=1
    exit 0
fi
[[ ! -e "$release_dir" && ! -L "$release_dir" ]] || { echo "Candidate directory already exists: $release_dir" >&2; exit 1; }

# Reserve room beyond the unpacked source for a venv, image build and free
# operating-system space. Abort before stopping programs if there is not room.
payload_kib=$(python3 - "$archive" <<'PY'
import sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as archive:
    print((sum(member.size for member in archive if member.isfile()) + 1023) // 1024)
PY
)
available_kib=$(df -Pk "$ROOT" | awk 'NR == 2 {print $4}')
required_kib=$((payload_kib + 768 * 1024))
(( available_kib >= required_kib )) || { echo "Insufficient space to stage this release" >&2; exit 1; }

log "Preparing release $release_id"
mkdir -m 0755 "$release_dir"
candidate_created=1
python3 - "$archive" "$release_dir" <<'PY'
import sys, tarfile
with tarfile.open(sys.argv[1], "r:gz") as archive:
    archive.extractall(sys.argv[2], filter="data")
PY
[[ $(cat "$release_dir/REVISION") == "$release_id" ]]
[[ -f "$release_dir/backend/start-api.sh" && -f "$release_dir/frontend/index.html" ]]
[[ ! -e "$release_dir/backend/.env" && ! -L "$release_dir/backend/.env" ]]
[[ ! -e "$release_dir/backend/run" && ! -L "$release_dir/backend/run" ]]
ln -s "$SHARED/backend.env" "$release_dir/backend/.env"
ln -s "$SHARED/run" "$release_dir/backend/run"
chmod 0750 "$release_dir/backend/start-api.sh"

python3 -m venv "$release_dir/backend/venv"
python="$release_dir/backend/venv/bin/python"
"$python" -m pip install --no-cache-dir \
    -r "$release_dir/backend/requirements.txt" \
    -c "$release_dir/backend/constraints-production.txt"
"$python" -m pip check

log "Building the candidate sandbox"
docker build --build-arg "JUDGE_UID=$(id -u)" \
    --label "cp-judge.release=$release_id" -t "$image" \
    - < "$release_dir/engine/Dockerfile.sandbox"
[[ $(docker run --rm --network none "$image" id -u) == "$(id -u)" ]]

# The initial layout predates release archives, so snapshot its frontend once.
if [[ ! -f "$previous_release/frontend/index.html" ]]; then
    mkdir -p "$previous_release/frontend"
    rsync -a "$WEBROOT/" "$previous_release/frontend/"
fi

log "Backing up the production database"
mkdir -p "$ROOT/backups"
chmod 0700 "$ROOT/backups"
backup="$ROOT/backups/deploy-$(date -u +%Y%m%d-%H%M%S)-$release_id.dump"
"$python" "$release_dir/deploy/backup_database.py" "$backup"

log "Stopping programs and applying migrations"
services_touched=1
supervisor_action stop
(
    cd "$release_dir/backend"
    "$python" -m alembic upgrade head
    "$python" -m alembic check
)

docker tag "$previous_image" cp-judge-sandbox:previous
docker tag "$image" cp-judge-sandbox:latest
select_release "$release_dir"
supervisor_action start
healthy || { echo "The new API did not become healthy" >&2; exit 1; }
publish_frontend "$release_dir/frontend"
completed=1

# Keep the new release and the one it replaced. Never remove an arbitrary
# directory from releases, and never issue a global Docker prune.
for directory in "$RELEASES"/*; do
    [[ -d "$directory" && ! -L "$directory" ]] || continue
    [[ "$directory" != "$release_dir" && "$directory" != "$previous_release" ]] || continue
    name=${directory##*/}
    [[ "$name" == initial || "$name" =~ ^[0-9a-f]{40}$ ]] || continue
    if ! rm -rf -- "$directory"; then
        log "Could not remove old release $name; clean it up manually"
    fi
    if [[ "$name" != initial ]]; then
        docker image rm "cp-judge-sandbox:$name" >/dev/null 2>&1 || true
    fi
done

# Rotate automatic database archives only after a successful activation.
# Failed attempts retain their backups for operator-led recovery.
if ! "$python" - "$ROOT/backups" <<'PY'
import re, sys
from pathlib import Path
backups = sorted(
    path for path in Path(sys.argv[1]).iterdir()
    if path.is_file()
    and re.fullmatch(r"deploy-\d{8}-\d{6}-[0-9a-f]{40}\.dump", path.name)
)
for path in backups[:-2]:
    path.unlink()
PY
then
    log "Could not rotate database backups; review backup storage manually"
fi
log "Release $release_id is active; previous release: $previous_release"
