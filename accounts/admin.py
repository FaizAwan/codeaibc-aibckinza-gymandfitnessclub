from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import User


@admin.register(User)
class CustomUserAdmin(UserAdmin):
    fieldsets = UserAdmin.fieldsets + (("Gym", {"fields": ("role", "tenant", "phone")}),)
    list_display = ("username", "email", "role", "tenant", "is_active")
    list_filter = ("role", "is_active")