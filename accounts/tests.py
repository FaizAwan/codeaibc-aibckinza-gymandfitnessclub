from django.contrib.auth.hashers import make_password
from django.test import TestCase
from django.urls import reverse

from tenants.models import Tenant

from .models import User


class LoginTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Iron Gym", slug="iron-gym", subscription_status=Tenant.Status.ACTIVE)
        self.user = User.objects.create(username="owner1", role=User.Role.OWNER, tenant=self.tenant,
                                        password=make_password("StrongPass!123"))

    def test_valid_login_redirects_owner_to_dashboard(self):
        response = self.client.post(reverse("accounts:login"), {"username": "owner1", "password": "StrongPass!123"})
        self.assertRedirects(response, reverse("gym:dashboard"), fetch_redirect_response=False)

    def test_wrong_password_is_rejected(self):
        response = self.client.post(reverse("accounts:login"), {"username": "owner1", "password": "wrong"})
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("_auth_user_id", self.client.session)