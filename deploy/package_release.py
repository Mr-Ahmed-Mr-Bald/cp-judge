#!/usr/bin/env python3
"""Run from the repository root after building the frontend."""

import sys
import tarfile
from pathlib import Path


def include(member):
    path = Path(member.name)
    if any(part in ("venv", ".venv", "__pycache__", ".pytest_cache") for part in path.parts):
        return None
    if member.name == "backend/run" or member.name.startswith("backend/run/"):
        return None
    if path.name.startswith(".env") and path.name != ".env.example":
        return None
    if path.name.endswith((".pyc", ".pyo", ".log")):
        return None
    return member


with tarfile.open(sys.argv[1], "w:gz") as archive:
    for directory in ("backend", "engine", "deploy"):
        archive.add(directory, filter=include)
    archive.add("frontend/dist/frontend/browser", arcname="frontend", filter=include)

print(f"Created {sys.argv[1]}")
