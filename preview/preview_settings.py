"""Settings used only inside the in-browser preview.

Production settings in config/settings.py are not modified. The preview
imports this module by setting DJANGO_SETTINGS_MODULE to
'preview.preview_settings'. It re-exports every production setting and then
overrides the parts that cannot work in WebAssembly.
"""
from config.settings import *  # noqa: F401,F403

DEBUG = True
ALLOWED_HOSTS = ["*"]

# In-memory SQLite: no files, no native drivers, resets on every preview load.
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": ":memory:",
    }
}

# Secure cookies cannot be set over the preview's http origin.
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False
SECURE_SSL_REDIRECT = False

# Plain local cache; avoids any external cache backend.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "preview",
    }
}

# Serve static files directly from the project; no external storage.
STATICFILES_STORAGE = "django.contrib.staticfiles.storage.StaticFilesStorage"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}