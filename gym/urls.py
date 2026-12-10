from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.urls import path

from accounts.permissions import owner_required

app_name = "gym"


@owner_required
def dashboard(request):
    # Owner dashboard JSON; the full screen is built in the next stage.
    tenant = getattr(request, "tenant", None)
    if tenant is None:
        return JsonResponse({"ok": False, "data": None, "message": "No gym is linked to this account."}, status=404)
    return JsonResponse({"ok": True, "data": {"tenant": tenant.name}, "message": ""})


@login_required
def member_home(request):
    return JsonResponse({"ok": True, "data": {"member": request.user.username}, "message": ""})


urlpatterns = [
    path("dashboard/", dashboard, name="dashboard"),
    path("me/", member_home, name="member_home"),
]