"""Role checks enforced on the server for every protected view.

Wrong role -> 404 for tenant data (not 403), so resources are not revealed.
"""
from functools import wraps

from django.contrib.auth.decorators import login_required
from django.http import Http404
from django.shortcuts import redirect

from .models import User


def role_required(*roles):
    """Allow only the listed roles. Other logged-in users get a 404."""
    def decorator(view):
        @wraps(view)
        @login_required
        def wrapper(request, *args, **kwargs):
            if request.user.role not in roles:
                raise Http404()
            return view(request, *args, **kwargs)
        return wrapper
    return decorator


owner_required = role_required(User.Role.OWNER)
trainer_or_owner_required = role_required(User.Role.OWNER, User.Role.TRAINER)
member_required = role_required(User.Role.MEMBER)
super_admin_required = role_required(User.Role.SUPER_ADMIN)


def redirect_for_role(user):
    """Send each role to its own home page after login."""
    if user.role == User.Role.SUPER_ADMIN:
        return redirect("superadmin:dashboard")
    if user.role == User.Role.MEMBER:
        return redirect("gym:member_home")
    return redirect("gym:dashboard")