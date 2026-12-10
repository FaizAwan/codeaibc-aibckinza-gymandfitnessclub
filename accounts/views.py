"""Login and logout views. Logins are rate limited and failures are logged."""
from django.contrib.auth import login, logout
from django.shortcuts import redirect, render
from django.views.decorators.http import require_http_methods

from .forms import LoginForm
from .permissions import redirect_for_role


@require_http_methods(["GET", "POST"])
def login_view(request):
    if request.user.is_authenticated:
        return redirect_for_role(request.user)
    form = LoginForm(request.POST or None, request=request)
    if request.method == "POST" and form.is_valid():
        login(request, form.user)
        return redirect_for_role(form.user)
    return render(request, "accounts/login.html", {"form": form, "page_title": "Login"})


def redirect_view(request):
    if not request.user.is_authenticated:
        return redirect("accounts:login")
    return redirect_for_role(request.user)


@require_http_methods(["POST"])
def logout_view(request):
    logout(request)
    return redirect("website:home")