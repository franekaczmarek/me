"""Apps stay separate: one app may import another only through its `public.py` contract."""

import ast
from pathlib import Path

APP_ROOT = Path(__file__).resolve().parents[2] / "app"
APPS = sorted(p.name for p in (APP_ROOT / "apps").iterdir() if (p / "__init__.py").exists())


def imported_modules(path: Path) -> list[str]:
    modules = []
    for node in ast.walk(ast.parse(path.read_text(), filename=str(path))):
        if isinstance(node, ast.Import):
            modules += [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            modules += [node.module] + [f"{node.module}.{alias.name}" for alias in node.names]
    return modules


def owner_app(path: Path) -> str | None:
    parts = path.relative_to(APP_ROOT).parts
    return parts[1] if parts[0] == "apps" and len(parts) > 2 else None


def violations(path: Path) -> list[str]:
    here = owner_app(path)
    found = []
    for module in imported_modules(path):
        parts = module.split(".")
        if parts[:2] != ["app", "apps"] or len(parts) < 3 or parts[2] == here:
            continue
        if here is None and path.relative_to(APP_ROOT).parts[0] in ("core", "ecosystem"):
            found.append(f"{path.name} imports {module}: shared code must not depend on an app")
        elif here is not None and parts[3:4] not in (["public"], []):
            found.append(f"{path.relative_to(APP_ROOT)} imports {module}: use app.apps.{parts[2]}.public")
    return found


def test_the_ecosystem_has_the_expected_apps() -> None:
    assert {"tasks", "life"} <= set(APPS)


def test_apps_only_use_each_others_public_contract() -> None:
    problems = [v for path in APP_ROOT.rglob("*.py") for v in violations(path)]
    assert problems == []


def test_the_checker_catches_a_private_import(tmp_path: Path, monkeypatch) -> None:
    fake_root = tmp_path / "app"
    module = fake_root / "apps" / "life" / "timeline" / "x.py"
    module.parent.mkdir(parents=True)
    module.write_text("from app.apps.tasks.todo.router import router\nfrom app.apps.tasks.public import thing\n")
    shared = fake_root / "core" / "y.py"
    shared.parent.mkdir(parents=True)
    shared.write_text("import app.apps.life.public\n")
    monkeypatch.setattr(__import__(__name__, fromlist=["APP_ROOT"]), "APP_ROOT", fake_root)
    assert len(violations(module)) == 2  # the module and the name imported from it; public is fine
    assert violations(shared) == ["y.py imports app.apps.life.public: shared code must not depend on an app"]
