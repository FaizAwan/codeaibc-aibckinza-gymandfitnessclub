"""Preview-only helper. Forces SQLite by clearing DATABASE_URL.

config/settings.py already falls back to SQLite when DATABASE_URL is absent,
so this helper only makes that choice explicit for the browser preview.
"""

import os


def prepare():
    os.environ.pop("DATABASE_URL", None)