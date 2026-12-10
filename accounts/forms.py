from django import forms
from django.contrib.auth import authenticate

from .security import clear_failures, is_locked, register_failure


class LoginForm(forms.Form):
    username = forms.CharField(
        max_length=150, label="Username or email",
        widget=forms.TextInput(attrs={"autocomplete": "username", "autofocus": True}),
    )
    password = forms.CharField(
        label="Password", strip=False,
        widget=forms.PasswordInput(attrs={"autocomplete": "current-password"}),
    )

    def __init__(self, *args, request=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.request = request
        self.user = None

    def clean(self):
        cleaned = super().clean()
        username = cleaned.get("username", "")
        password = cleaned.get("password", "")
        ip = self.request.META.get("REMOTE_ADDR", "unknown") if self.request else "unknown"
        if username and is_locked(username):
            raise forms.ValidationError("Too many failed attempts. Please wait 15 minutes and try again.")
        if not username or not password:
            return cleaned
        user = authenticate(self.request, username=username, password=password)
        if user is None:
            register_failure(username, ip)
            raise forms.ValidationError("Invalid username or password.")
        clear_failures(username)
        self.user = user
        return cleaned