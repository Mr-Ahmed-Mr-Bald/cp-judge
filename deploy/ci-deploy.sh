#!/usr/bin/env bash
# Runs on the GitHub runner, with deployment secrets supplied as environment.
set -euo pipefail

archive=${1:?Usage: ci-deploy.sh ARCHIVE COMMIT}
release_id=${2:?A commit ID is required}
[[ "$release_id" =~ ^[0-9a-f]{40}$ ]]
: "${DEPLOY_HOST:?Missing DEPLOY_HOST}"
: "${DEPLOY_USER:?Missing DEPLOY_USER}"
: "${DEPLOY_SSH_KEY:?Missing DEPLOY_SSH_KEY}"
: "${DEPLOY_KNOWN_HOSTS:?Missing DEPLOY_KNOWN_HOSTS}"

ssh_directory=$(mktemp -d)
trap 'rm -rf -- "$ssh_directory"' EXIT
chmod 0700 "$ssh_directory"
umask 077
printf '%s\n' "$DEPLOY_SSH_KEY" > "$ssh_directory/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$ssh_directory/known_hosts"
unset DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS

options=(
    -F /dev/null
    -i "$ssh_directory/key"
    -o IdentitiesOnly=yes
    -o BatchMode=yes
    -o StrictHostKeyChecking=yes
    -o "UserKnownHostsFile=$ssh_directory/known_hosts"
    -o ConnectTimeout=15
    -o ServerAliveInterval=15
    -o ServerAliveCountMax=4
)
destination="$DEPLOY_USER@$DEPLOY_HOST"
ssh "${options[@]}" "$destination" 'mkdir -p /my_app/incoming'
scp "${options[@]}" "$archive" "$destination:/my_app/incoming/$release_id.tar.gz"
scp "${options[@]}" deploy/apply-release.sh "$destination:/my_app/incoming/apply-$release_id.sh"
ssh "${options[@]}" "$destination" \
    "bash /my_app/incoming/apply-$release_id.sh $release_id /my_app/incoming/$release_id.tar.gz"
