"""Tenant (gym), subscriptions and payments."""
from django.conf import settings
from django.db import models
from django.utils import timezone

from .scoping import TenantScopedModel


class Tenant(models.Model):
    class Status(models.TextChoices):
        PENDING_PAYMENT = "pending_payment", "Pending payment"
        ACTIVE = "active", "Active"
        EXPIRED = "expired", "Expired"
        SUSPENDED = "suspended", "Suspended"

    name = models.CharField(max_length=150)
    slug = models.SlugField(max_length=160, unique=True)
    phone = models.CharField(max_length=20, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=255, blank=True)
    subscription_status = models.CharField(max_length=20, choices=Status.choices,
                                           default=Status.PENDING_PAYMENT, db_index=True)
    subscription_expires_on = models.DateField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

    @property
    def is_subscription_active(self):
        return (
            self.subscription_status == self.Status.ACTIVE
            and self.subscription_expires_on is not None
            and self.subscription_expires_on >= timezone.localdate()
        )

    @property
    def is_expiring_soon(self):
        if not self.subscription_expires_on:
            return False
        days = (self.subscription_expires_on - timezone.localdate()).days
        return 0 <= days <= 7

    def apply_expiry(self, today=None):
        """Mark expired on the exact expiry date. Safe to call repeatedly."""
        today = today or timezone.localdate()
        if (self.subscription_status == self.Status.ACTIVE
                and self.subscription_expires_on and self.subscription_expires_on < today):
            self.subscription_status = self.Status.EXPIRED
            self.save(update_fields=["subscription_status"])
            return True
        return False


class SubscriptionPayment(TenantScopedModel):
    class Method(models.TextChoices):
        JAZZCASH = "jazzcash", "JazzCash"
        EASYPAISA = "easypaisa", "EasyPaisa"
        CARD = "card", "Card"
        BANK_TRANSFER = "bank_transfer", "Bank transfer"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        PAID = "paid", "Paid"
        FAILED = "failed", "Failed"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    amount = models.DecimalField(max_digits=10, decimal_places=2)
    method = models.CharField(max_length=20, choices=Method.choices)
    reference = models.CharField(max_length=100, db_index=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING, db_index=True)
    paid_on = models.DateField(default=timezone.localdate)
    receipt_path = models.CharField(max_length=255, blank=True)  # stored under PRIVATE_MEDIA_ROOT
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True,
                                    on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["tenant", "created_at"])]