import argparse
import json
import re

from dotenv import load_dotenv
from sqlalchemy.orm import Session
load_dotenv()

from database import (
  Base,
  Problem,
  Tag,
  SessionLocal,
  engine
)

from paths import problems_dir

PROBLEMS_DIR = problems_dir()

def get_or_create_tag(db: Session, name: str) -> Tag:
  tag = db.query(Tag).filter(Tag.name == name).first()
  if tag is None:
    tag = Tag(name=name)
    db.add(tag)
    db.flush()
  return tag

def seed_problems(db: Session, slug: str | None = None) -> int:
  if not PROBLEMS_DIR.exists():
    raise RuntimeError(f"Problems directory does not exist: {PROBLEMS_DIR}")

  if slug is None:
    problem_folders = sorted(PROBLEMS_DIR.iterdir())
  else:
    if re.fullmatch(r"[A-Za-z0-9_-]+", slug) is None:
      raise RuntimeError("Invalid problem slug: use letters, digits, hyphens, and underscores")
    problem_folder = PROBLEMS_DIR / slug
    if not problem_folder.is_dir():
      raise RuntimeError(f"Problem directory does not exist: {problem_folder}")
    problem_folders = [problem_folder]

  added = 0
  for problem_folder in problem_folders:
    if not problem_folder.is_dir():
      continue
    
    problem_slug = problem_folder.name
    config_file = problem_folder / "config.json"

    if not config_file.exists():
      raise RuntimeError(f"config.json file does not exist: {problem_folder}")
    
    with open(config_file, "r", encoding="utf-8") as f:
      config = json.load(f)

    tests_dir = problem_folder / "tests"
    test_count = sum(
      1 for p in tests_dir.glob(r"*.in")
    )
    if slug is not None and test_count == 0:
      raise RuntimeError(f"Problem '{problem_slug}' must contain at least one input test")

    # Publication is idempotent and does not overwrite existing metadata.
    if db.query(Problem).filter(Problem.slug == problem_slug).first() is not None:
      continue

    tag_names = config.get("tags", [])
    tags = [get_or_create_tag(db, name) for name in tag_names]
    db.add(Problem(
      slug=problem_slug,
      title=config["title"],
      time_limit_ms=config["time_limit"],
      memory_limit_mb=config["memory_limit"],
      test_count=test_count,
      tags=tags
    ))
    added += 1

  return added


def init_db(slug: str | None = None):
  if slug is None:
    # Preserve the original bootstrap command. Selected publication uses the
    # existing database schema, which is managed through Alembic.
    print("Creating database tables...")
    Base.metadata.create_all(bind=engine)
  else:
    print(f"Publishing problem '{slug}'...")

  db = SessionLocal()
  try:
    added = seed_problems(db, slug=slug)
    db.commit()
    print(f"Registered {added} new problem(s). Existing problem metadata is unchanged.")
  except Exception:
    db.rollback()
    raise
  finally:
    db.close()

if __name__ == "__main__":
  parser = argparse.ArgumentParser(
    description="Bootstrap the database, or publish one validated problem package."
  )
  parser.add_argument(
    "--slug",
    help="Register only this problem folder, using the existing database schema",
  )
  arguments = parser.parse_args()
  init_db(slug=arguments.slug)
