"""Publication targets one package without publishing unrelated Git packages."""

import json

import pytest

import init_db as publication
from database import Problem, Tag


def metadata_folder(root, slug, *, tests=2):
    folder = root / slug
    folder.mkdir()
    (folder / "config.json").write_text(json.dumps({
        "title": slug,
        "time_limit": 1000,
        "memory_limit": 256,
        "tags": [slug + "-tag"],
    }))
    test_directory = folder / "tests"
    test_directory.mkdir()
    for index in range(tests):
        (test_directory / f"{index:02d}.in").write_text("1 2\n")


def test_publish_only_requested_problem(tmp_path, monkeypatch, test_db):
    metadata_folder(tmp_path, "selected")
    metadata_folder(tmp_path, "unpublished")
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        assert publication.seed_problems(db, slug="selected") == 1
        db.commit()
        problems = {problem.slug: problem for problem in db.query(Problem).all()}
        assert set(problems) == {"test-problem", "selected"}
        assert problems["selected"].test_count == 2
        assert {tag.name for tag in db.query(Tag).all()} == {"selected-tag"}


def test_repeated_publication_preserves_existing_metadata(tmp_path, monkeypatch, test_db):
    metadata_folder(tmp_path, "selected")
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        assert publication.seed_problems(db, slug="selected") == 1
        db.commit()
        metadata = tmp_path / "selected/config.json"
        config = json.loads(metadata.read_text())
        config.update(title="Changed title", tags=["changed-tag"])
        metadata.write_text(json.dumps(config))
        assert publication.seed_problems(db, slug="selected") == 0
        db.commit()
        assert db.query(Problem).filter_by(slug="selected").one().title == "selected"
        assert {tag.name for tag in db.query(Tag).all()} == {"selected-tag"}


def test_missing_slug_does_not_publish_other_packages(tmp_path, monkeypatch, test_db):
    metadata_folder(tmp_path, "unpublished")
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        with pytest.raises(RuntimeError, match="Problem directory does not exist"):
            publication.seed_problems(db, slug="missing")
        assert {problem.slug for problem in db.query(Problem).all()} == {"test-problem"}


def test_slug_cannot_address_parent_directories(tmp_path, monkeypatch, test_db):
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        with pytest.raises(RuntimeError, match="Invalid problem slug"):
            publication.seed_problems(db, slug="../outside")


def test_selected_package_requires_an_input_test(tmp_path, monkeypatch, test_db):
    metadata_folder(tmp_path, "empty", tests=0)
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        with pytest.raises(RuntimeError, match="at least one input test"):
            publication.seed_problems(db, slug="empty")
        assert {problem.slug for problem in db.query(Problem).all()} == {"test-problem"}


def test_bootstrap_can_still_register_all_packages(tmp_path, monkeypatch, test_db):
    metadata_folder(tmp_path, "first")
    metadata_folder(tmp_path, "second")
    monkeypatch.setattr(publication, "PROBLEMS_DIR", tmp_path)
    with test_db() as db:
        assert publication.seed_problems(db) == 2
        db.commit()
        assert {problem.slug for problem in db.query(Problem).all()} == {
            "test-problem", "first", "second"
        }
