"""Login rate limiting and failed-login logging (cache-based)."""
import logging

from django.conf import settings
from django.core.cache import cache

security_log = logging.getLogger("security")


def _key(username):
    return f"login-fail:{username.lower()}"


def is_locked(username):
    return cache.get(_key(username), 0) >= settings.LOGIN_MAX_ATTEMPTS


def register_failure(username, ip):
    key = _key(username)
    count = cache.get(key, 0) + 1
    cache.set(key, count, settings.LOGIN_LOCKOUT_SECONDS)
    security_log.warning("Failed login for %s from %s (attempt %s)", username, ip, count)


def clear_failures(username):
    cache.delete(_key(username))