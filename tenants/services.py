"""Business logic: sign-up, renewal and approval. Kept out of views so it is testable."""
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from accounts.models import User

from .models import SubscriptionPayment, Tenant


def extend_subscription(tenant: Tenant, today=None):
    """Extend by one month from the later of today or the current expiry date."""
    today = today or timezone.localdate()
    base = tenant.subscription_expires_on if (
        tenant.subscription_expires_on and tenant.subscription_expires_on > today
    ) else today
    tenant.subscription_expires_on = base + timedelta(days=30)
    tenant.subscription_status = Tenant.Status.ACTIVE
    tenant.save(update_fields=["subscription_expires_on", "subscription_status"])
    return tenant


@transaction.atomic
def register_tenant(*, gym_name, owner_username, owner_email, owner_password, phone):
    """Create the tenant, its owner and a pending subscription in one transaction."""
    from django.utils.text import slugify
    base_slug = slugify(gym_name) or "gym"
    slug, n = base_slug, 2
    while Tenant.objects.filter(slug=slug).exists():
        slug = f"{base_slug}-{n}"
        n += 1
    tenant = Tenant.objects.create(name=gym_name, slug=slug, phone=phone, email=owner_email)
    owner = User(username=owner_username, email=owner_email, role=User.Role.OWNER,
                 tenant=tenant, phone=phone)
    owner.set_password(owner_password)
    owner.save()
    return tenant, owner


@transaction.atomic
def approve_bank_transfer(payment: SubscriptionPayment, reviewer):
    if payment.status != SubscriptionPayment.Status.PENDING:
        raise ValueError("Only pending payments can be approved.")
    payment.status = SubscriptionPayment.Status.APPROVED
    payment.reviewed_by = reviewer
    payment.save(update_fields=["status", "reviewed_by"])
    extend_subscription(payment.tenant)
    return payment


@transaction.atomic
def reject_bank_transfer(payment: SubscriptionPayment, reviewer):
    if payment.status != SubscriptionPayment.Status.PENDING:
        raise ValueError("Only pending payments can be rejected.")
    payment.status = SubscriptionPayment.Status.REJECTED
    payment.reviewed_by = reviewer
    payment.save(update_fields=["status", "reviewed_by"])
    return payment