#!/usr/bin/env python3
"""Package source, problem data, and the built frontend without local secrets."""

from pathlib import Path
import tarfile


ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "archive-deploy.tar.gz"
EXCLUDED = {
    ".git", ".venv", "node_modules", "__pycache__", ".pytest_cache",
    ".angular", ".aws", ".codex", ".agents", ".kilo",
    "regression_suite-1", "regression_suite-2",
}


def include(member: tarfile.TarInfo) -> tarfile.TarInfo | None:
    path = Path(member.name)
    if any(part in EXCLUDED for part in path.parts):
        return None
    if path.name == ".env" or (
        path.name.startswith(".env.") and path.name != ".env.example"
    ):
        return None
    if path.name.endswith((".tar.gz", ".pyc", ".log", ":Zone.Identifier")):
        return None
    return member


if __name__ == "__main__":
    required = [
        "backend/requirements.txt",
        "backend/.env.example",
        "frontend/dist/frontend/browser/index.html",
        "engine/Dockerfile.sandbox",
    ]
    required.extend(str(path.relative_to(ROOT)) for path in ROOT.glob("engine/problems/*/statement.md"))
    for name in required:
        if not (ROOT / name).is_file():
            raise SystemExit(f"Required file missing: {name}. Build the frontend before packaging.")
    with tarfile.open(OUTPUT, "w:gz") as archive:
        for path in sorted(ROOT.iterdir()):
            archive.add(path, arcname=path.name, filter=include)
    with tarfile.open(OUTPUT, "r:gz") as archive:
        names = set(archive.getnames())
        if not set(required).issubset(names):
            raise SystemExit("Deployment archive is missing required files")
        if any(Path(name).name == ".env" for name in names):
            raise SystemExit("Deployment archive unexpectedly contains a local .env")
    print(f"Created {OUTPUT} ({OUTPUT.stat().st_size / 1024**2:.1f} MiB)")
    print("Verified required files and problem statements; local .env files excluded.")
