#!/usr/bin/env python3
"""Back up PostgreSQL using server-local credentials, without logging them."""

import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy.engine import make_url


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("Usage: backup_database.py OUTPUT.dump")
    destination = Path(sys.argv[1])
    load_dotenv("/my_app/shared/backend.env", override=True)
    url = make_url(os.environ["DATABASE_URL"])
    if url.get_backend_name() != "postgresql":
        raise SystemExit("The production database must be PostgreSQL")
    if not url.host or not url.database or not url.username:
        raise SystemExit("DATABASE_URL must specify a host, database and user")

    environment = os.environ.copy()
    for name in ("PGSERVICE", "PGSERVICEFILE", "PGHOSTADDR"):
        environment.pop(name, None)
    environment.update(
        PGHOST=url.host,
        PGPORT=str(url.port or 5432),
        PGDATABASE=url.database,
        PGUSER=url.username,
        PGPASSWORD=url.password or "",
    )
    for name in ("sslmode", "sslrootcert", "sslcert", "sslkey"):
        if name in url.query:
            environment["PG" + name.upper()] = str(url.query[name])

    # The password is supplied through the child process's environment, not a
    # command-line URL that could be printed in logs or process arguments.
    created = False
    try:
        with destination.open("xb") as stream:
            created = True
            destination.chmod(0o600)
            subprocess.run(
                ["pg_dump", "--format=custom", "--no-owner", "--no-acl"],
                stdout=stream,
                env=environment,
                check=True,
            )
        subprocess.run(
            ["pg_restore", "--list", str(destination)],
            stdout=subprocess.DEVNULL,
            check=True,
        )
    except BaseException:
        if created:
            destination.unlink(missing_ok=True)
        raise

    print(f"Database backup saved: {destination}")


if __name__ == "__main__":
    main()
