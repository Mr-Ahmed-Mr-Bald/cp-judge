#!/usr/bin/env python3
"""Back up PostgreSQL using the Droplet's existing configuration."""

import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy.engine import make_url


load_dotenv("/my_app/shared/backend.env", override=True)
url = make_url(os.environ["DATABASE_URL"])

# Pass connection details to pg_dump without putting the password in its command.
environment = os.environ.copy()
environment.update(
    PGHOST=url.host or "localhost",
    PGPORT=str(url.port or 5432),
    PGDATABASE=url.database or "",
    PGUSER=url.username or "",
    PGPASSWORD=url.password or "",
)
for name in ("sslmode", "sslrootcert", "sslcert", "sslkey"):
    if name in url.query:
        environment["PG" + name.upper()] = str(url.query[name])

os.umask(0o077)
destination = Path(sys.argv[1])
partial = destination.with_suffix(".partial")
subprocess.run(
    ["pg_dump", "--format=custom", "--no-owner", "--no-acl", "--file", str(partial)],
    env=environment,
    check=True,
)
# Only a completed backup gets the .dump extension used by backup rotation.
partial.rename(destination)
print(f"Database backup saved: {destination}")
