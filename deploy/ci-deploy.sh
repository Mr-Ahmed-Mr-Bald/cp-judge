#!/usr/bin/env bash
# Runs on the GitHub runner.
set -eu

archive=$1
release_id=$2
destination="$DEPLOY_USER@$DEPLOY_HOST"

# SSH uses these standard filenames automatically.
mkdir -p "$HOME/.ssh"
chmod 700 "$HOME/.ssh"
printf '%s\n' "$DEPLOY_SSH_KEY" > "$HOME/.ssh/id_ed25519"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$HOME/.ssh/known_hosts"
chmod 600 "$HOME/.ssh/id_ed25519" "$HOME/.ssh/known_hosts"

ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$destination" \
    'mkdir -p /my_app/incoming'

scp -o BatchMode=yes -o StrictHostKeyChecking=yes \
    "$archive" "$destination:/my_app/incoming/$release_id.tar.gz"

scp -o BatchMode=yes -o StrictHostKeyChecking=yes \
    deploy/apply-release.sh "$destination:/my_app/incoming/apply-$release_id.sh"

ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$destination" \
    "bash /my_app/incoming/apply-$release_id.sh $release_id /my_app/incoming/$release_id.tar.gz"
