"""
Preview bootstrap for the in-browser Django project.

Loaded by preview/runner.js with py.runPython, so the names `prepare` and
`render_path` are defined in the Pyodide globals before they are called.
Idempotent: running it twice does not duplicate sys.path entries or re-setup Django.
"""

import os
import sys

PROJECT_DIR = "/home/pyodide/project"
SETTINGS_MODULE = "preview.preview_settings"

_configured = False


def _ensure_path(path):
    """Add the project root to sys.path once."""
    if path not in sys.path:
        sys.path.insert(0, path)


def check_django():
    """Confirm Django imports. Raises a clear error if it does not."""
    try:
        import django  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            "Django is not installed in the browser runtime. "
            "Check the install step for Django in requirements.txt. "
            f"Details: {exc}"
        )
    return django.get_version()


def prepare(project_dir=PROJECT_DIR):
    """Set up sys.path, the settings module and Django. Returns "ok"."""
    global _configured
    if _configured:
        return "ok"

    _ensure_path(project_dir)
    os.environ["DJANGO_SETTINGS_MODULE"] = SETTINGS_MODULE
    os.environ.setdefault("DJANGO_PREVIEW", "1")

    check_django()

    import django
    # django.setup() imports DJANGO_SETTINGS_MODULE (preview.preview_settings),
    # which in turn imports config.settings. Explicit, not implicit.
    django.setup()

    from django.core.management import call_command
    call_command("migrate", interactive=False, verbosity=0)

    _configured = True
    return "ok"


def render_path(path):
    """Render a URL path through Django's test client and return the HTML."""
    from django.test import Client

    client = Client(HTTP_HOST="localhost")
    response = client.get(path, follow=True)
    if response.status_code >= 400:
        raise RuntimeError(f"{path} returned HTTP {response.status_code}")
    return response.content.decode("utf-8")