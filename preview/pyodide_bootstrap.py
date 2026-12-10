"""Prepares Django inside Pyodide. Idempotent: safe to run more than once.

Called from runner.js after micropip has installed the packages listed in
requirements.txt. This module only prepares sys.path, the settings module
and the database; package installation happens in JavaScript so each
failure can be reported to the user with its package name.
"""
import os
import sys

PROJECT_ROOT = "/home/pyodide/project"
PACKAGES_MISSING_OK = {"python-dotenv"}  # optional: project loads without it


def _ensure_path(path):
    if path not in sys.path:
        sys.path.insert(0, path)


def check_django():
    """Return the Django version, or raise ImportError with a plain message."""
    try:
        import django  # noqa: F401
    except ImportError as exc:
        raise ImportError(
            "Django is not installed in the preview. "
            "The install step did not finish. Details: " + str(exc)
        ) from exc
    import django as _d
    return _d.get_version()


def prepare():
    """Configure sys.path and settings, then migrate the in-memory database.

    Returns a short status string for the UI. Raises on real failures so
    runner.js can show the failing step.
    """
    _ensure_path(PROJECT_ROOT)
    os.environ["DJANGO_SETTINGS_MODULE"] = "preview.preview_settings"
    os.environ.setdefault("DJANGO_PREVIEW", "1")

    version = check_django()

    import django
    if not getattr(django.conf.settings, "configured", False):
        django.setup()

    from django.core.management import call_command
    call_command("migrate", interactive=False, verbosity=0)
    return "Django " + version + " ready"


def render_path(path):
    """Render a path through Django's test client and return HTML text."""
    from django.test import Client
    from django.test.utils import setup_test_environment

    try:
        setup_test_environment()
    except Exception:
        pass
    client = Client()
    response = client.get(path, HTTP_HOST="localhost")
    return response.status_code, response.content.decode("utf-8", "replace")