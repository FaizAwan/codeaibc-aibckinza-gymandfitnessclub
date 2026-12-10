from django.contrib import admin

from .models import SubscriptionPayment, Tenant


@admin.register(Tenant)
class TenantAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "subscription_status", "subscription_expires_on")
    list_filter = ("subscription_status",)
    search_fields = ("name", "slug")


@admin.register(SubscriptionPayment)
class SubscriptionPaymentAdmin(admin.ModelAdmin):
    list_display = ("tenant", "amount", "method", "status", "created_at")
    list_filter = ("status", "method")