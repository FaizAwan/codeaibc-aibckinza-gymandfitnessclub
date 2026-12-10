# preview/pyodide_bootstrap.py
# Runs inside Pyodide. Idempotent: running it twice does not duplicate sys.path entries
# or re-run Django setup. Exposes prepare() and render_path(path) to runner.js.

import os
import sys

PROJECT_ROOT = "/home/pyodide/project"
SETTINGS_MODULE = "preview.preview_settings"

_prepared = False


def _ensure_path():
    """Adds the project root to sys.path once."""
    if PROJECT_ROOT not in sys.path:
        sys.path.insert(0, PROJECT_ROOT)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", SETTINGS_MODULE)


def check_django():
    """Confirms Django imports before any project code runs."""
    try:
        import django  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            "Django is not installed in the preview runtime. "
            "Check the install step for Django in requirements.txt. "
            f"Technical detail: {exc}"
        ) from exc
    return django.get_version()


def prepare():
    """Configures Django and runs migrations on the in-memory database. Safe to call twice."""
    global _prepared
    _ensure_path()
    check_django()
    if _prepared:
        return "already prepared"

    import django
    django.setup()

    from django.core.management import call_command
    call_command("migrate", interactive=False, verbosity=0)

    _prepared = True
    return "prepared"


def render_path(path):
    """Returns the HTML for a GET request to the given path, or an error page."""
    from django.test import Client
    from django.test.utils import setup_test_environment

    try:
        setup_test_environment()
    except RuntimeError:
        # Already set up on an earlier render; safe to ignore.
        pass

    client = Client()
    response = client.get(path, HTTP_HOST="localhost")
    if response.status_code >= 400:
        return (
            f"<!doctype html><meta charset='utf-8'>"
            f"<main style='font-family:system-ui;padding:2rem'>"
            f"<h1>Page unavailable</h1><p>{path} returned HTTP {response.status_code}.</p>"
            f"</main>"
        )
    return response.content.decode("utf-8")