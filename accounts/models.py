"""Custom user model with a role and an optional tenant link."""
from django.contrib.auth.models import AbstractUser
from django.db import models


class User(AbstractUser):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        TRAINER = "trainer", "Trainer"
        MEMBER = "member", "Member"
        SUPER_ADMIN = "super_admin", "Super Admin"

    role = models.CharField(max_length=20, choices=Role.choices, default=Role.OWNER)
    # Super admins have no tenant. Everyone else belongs to exactly one tenant.
    tenant = models.ForeignKey(
        "tenants.Tenant", null=True, blank=True, on_delete=models.CASCADE,
        related_name="users", db_index=True,
    )
    phone = models.CharField(max_length=20, blank=True)

    @property
    def is_super_admin(self):
        return self.role == self.Role.SUPER_ADMIN

    class Meta:
        indexes = [models.Index(fields=["tenant", "role"])]