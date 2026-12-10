"""Middleware: attaches the current tenant and blocks unpaid tenants from management pages."""
from django.shortcuts import redirect
from django.urls import reverse

# Paths a tenant user may still reach when the subscription is not active.
ALLOWED_WHEN_BLOCKED = ("/billing/", "/accounts/", "/static/", "/media/", "/logout")


class TenantMiddleware:
    """Sets request.tenant to the logged-in user's tenant (or None)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        request.tenant = user.tenant if (user and user.is_authenticated and user.tenant_id) else None
        return self.get_response(request)


class SubscriptionGateMiddleware:
    """Unpaid or expired tenants may only use the billing page."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        tenant = getattr(request, "tenant", None)
        user = getattr(request, "user", None)
        if tenant and user and user.is_authenticated and not user.is_super_admin:
            tenant.apply_expiry()
            if not tenant.is_subscription_active and not request.path.startswith(ALLOWED_WHEN_BLOCKED):
                return redirect(reverse("tenants:billing"))
        return self.get_response(request)