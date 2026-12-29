#!/usr/bin/env python3
"""Package committed source and a freshly built frontend for the Droplet."""

import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath


ROOT = Path(__file__).resolve().parent.parent


def include(member: tarfile.TarInfo) -> bool:
    path = PurePosixPath(member.name)
    if "__pycache__" in path.parts:
        return False
    if path.parts[:2] in {
        ("backend", ".venv"), ("backend", "venv"), ("backend", "run")
    }:
        return False
    if path.name == ".env" or (
        path.name.startswith(".env.") and path.name != ".env.example"
    ):
        return False
    return not path.name.endswith((".pyc", ".pyo", ".log"))


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 deploy/package_release.py COMMIT OUTPUT.tar.gz")
    commit, output_arg = sys.argv[1:]
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise SystemExit("COMMIT must be a full 40-character Git commit ID")
    output = Path(output_arg).resolve()
    frontend = ROOT / "frontend/dist/frontend/browser"
    if not (frontend / "index.html").is_file():
        raise SystemExit("Build the production frontend before packaging")

    with tempfile.TemporaryDirectory(prefix="cp-judge-release-") as temporary:
        temporary = Path(temporary)
        source_tar = temporary / "source.tar"
        stage = temporary / "release"
        stage.mkdir()

        # git archive includes committed files, rather than local .env files,
        # virtual environments or other untracked working-directory contents.
        with source_tar.open("wb") as stream:
            subprocess.run(
                ["git", "archive", commit, "backend", "engine", "deploy"],
                cwd=ROOT,
                stdout=stream,
                check=True,
            )
        with tarfile.open(source_tar) as archive:
            archive.extractall(
                stage,
                members=(member for member in archive if include(member)),
                filter="data",
            )

        shutil.copytree(frontend, stage / "frontend")
        (stage / "REVISION").write_text(commit + "\n")
        for name in (
            "backend/constraints-production.txt",
            "backend/start-api.sh",
            "engine/Dockerfile.sandbox",
            "deploy/backup_database.py",
            "frontend/index.html",
        ):
            if not (stage / name).is_file():
                raise SystemExit(f"Required committed/build file missing: {name}")

        output.parent.mkdir(parents=True, exist_ok=True)
        with tarfile.open(output, "w:gz") as archive:
            for path in sorted(stage.iterdir()):
                archive.add(path, arcname=path.name)
    print(f"Created {output} ({output.stat().st_size / 1024**2:.1f} MiB)")


if __name__ == "__main__":
    main()
