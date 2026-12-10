"""Reusable tenant scoping.

Usage in any view or service:
    Member.objects.for_tenant(request.tenant)            # scoped read
    get_object_or_404(Member.objects.for_tenant(t), pk=pk)  # other tenant -> 404

Use `Model.objects.all_tenants()` ONLY in super admin code (clearly marked).
"""
from django.db import models


class TenantQuerySet(models.QuerySet):
    def for_tenant(self, tenant):
        if tenant is None:
            return self.none()
        return self.filter(tenant=tenant)


class TenantScopedManager(models.Manager.from_queryset(TenantQuerySet)):
    """Default manager for tenant data. `all_tenants()` is the explicit super admin escape hatch."""

    def all_tenants(self):
        # SUPER ADMIN ONLY: returns records across every tenant. Never call from tenant views.
        return super().get_queryset()


class TenantScopedModel(models.Model):
    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, db_index=True, related_name="+")
    objects = TenantScopedManager()

    class Meta:
        abstract = True