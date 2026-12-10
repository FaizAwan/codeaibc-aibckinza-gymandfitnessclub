def tenant_context(request):
    tenant = getattr(request, "tenant", None)
    return {
        "current_tenant": tenant,
        "subscription_expiring": bool(tenant and tenant.is_expiring_soon),
        "subscription_blocked": bool(tenant and not tenant.is_subscription_active),
    }